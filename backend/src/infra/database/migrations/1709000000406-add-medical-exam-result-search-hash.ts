import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  decryptSensitiveValue,
  hasValidFieldEncryptionKey,
} from '../../../shared/security/field-encryption.util';
import { hashMedicalExamResult } from '../../../modules/medical-exams/medical-exam-security.util';

type ExamRow = { id: string; company_id: string; resultado: string };

const BATCH_SIZE = 250;

/**
 * Operational gate: pause medical exam creates/updates from migration start
 * until the application version that writes resultado_hash is serving traffic.
 * Otherwise a legacy write after the backfill can leave an unsearchable row.
 */
export class AddMedicalExamResultSearchHash1709000000406 implements MigrationInterface {
  name = 'AddMedicalExamResultSearchHash1709000000406';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!hasValidFieldEncryptionKey(process.env.FIELD_ENCRYPTION_KEY)) {
      throw new Error(
        '0406 requires a valid FIELD_ENCRYPTION_KEY to backfill medical exam result hashes',
      );
    }

    await queryRunner.query(`
      ALTER TABLE public.medical_exams
        ADD COLUMN IF NOT EXISTS resultado_hash varchar(64)
    `);

    let lastId = '';
    for (;;) {
      const rows = (await queryRunner.query(
        `SELECT id, company_id, resultado
         FROM public.medical_exams
         WHERE id::text > $1
           AND resultado IS NOT NULL
           AND resultado_hash IS NULL
         ORDER BY id::text
         LIMIT $2`,
        [lastId, BATCH_SIZE],
      )) as ExamRow[];
      if (rows.length === 0) break;

      const ids: string[] = [];
      const hashes: string[] = [];
      const ciphertexts: string[] = [];
      for (const row of rows) {
        const plaintext = decryptSensitiveValue(row.resultado);
        if (plaintext === null) {
          throw new Error(
            `0406 could not decrypt medical exam result for row ${row.id}`,
          );
        }
        ids.push(row.id);
        hashes.push(hashMedicalExamResult(row.company_id, plaintext));
        ciphertexts.push(row.resultado);
      }
      await queryRunner.query(
        `UPDATE public.medical_exams AS exam
         SET resultado_hash = batch.resultado_hash
         FROM unnest($1::uuid[], $2::varchar[], $3::text[])
           AS batch(id, resultado_hash, resultado)
         WHERE exam.id = batch.id
           AND exam.resultado_hash IS NULL
           AND exam.resultado IS NOT DISTINCT FROM batch.resultado`,
        [ids, hashes, ciphertexts],
      );
      lastId = rows[rows.length - 1].id;
    }

    const [incompleteBackfill] = (await queryRunner.query(`
      SELECT COUNT(*)::text AS total
      FROM public.medical_exams
      WHERE resultado IS NOT NULL AND resultado_hash IS NULL
    `)) as Array<{ total: string }>;
    if (Number(incompleteBackfill?.total ?? 0) > 0) {
      throw new Error(
        '0406 medical exam result hash backfill is incomplete; retry after stopping concurrent legacy writes',
      );
    }

    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS
        "IDX_medical_exams_company_result_hash"
      ON public.medical_exams (company_id, resultado_hash)
      WHERE deleted_at IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX CONCURRENTLY IF EXISTS
        public."IDX_medical_exams_company_result_hash"
    `);
    await queryRunner.query(`
      ALTER TABLE public.medical_exams DROP COLUMN IF EXISTS resultado_hash
    `);
  }
}
