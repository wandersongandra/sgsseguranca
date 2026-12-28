import type { MigrationInterface, QueryRunner } from 'typeorm';
import { ERASED_PERSON_NAME } from '../../../modules/users/document-people';
import { AddTrainingCertificateFieldsAndGdpr1709000000437 } from '../migrations/1709000000437-add-training-certificate-fields-and-gdpr';
import { RetainMedicalExamsNr7OnGdprErasure1709000000439 } from '../migrations/1709000000439-retain-medical-exams-nr7-on-gdpr-erasure';

async function readStatements(
  migration: MigrationInterface,
  driver = 'postgres',
): Promise<string[]> {
  const query = jest.fn().mockResolvedValue(undefined);
  await migration.up({
    connection: { options: { type: driver } },
    query,
  } as unknown as QueryRunner);
  return (query.mock.calls as [string][]).map(([sql]) =>
    sql.replace(/\s+/g, ' ').trim(),
  );
}

describe('0439 NR-7 medical exams retention & Anexo V migration contract', () => {
  const migration: MigrationInterface =
    new RetainMedicalExamsNr7OnGdprErasure1709000000439();

  async function readStatementsNormalized(): Promise<string[]> {
    return readStatements(migration);
  }

  async function readErasureFunction(): Promise<string> {
    const statements = await readStatementsNormalized();
    const fn = statements.find((sql) =>
      sql.includes('CREATE OR REPLACE FUNCTION public.gdpr_delete_user_data'),
    );
    if (!fn) {
      throw new Error('gdpr_delete_user_data statement not found in 0439');
    }
    return fn;
  }

  it('adiciona exposicao_anexo_v em medical_exams com default nenhuma e CHECK válida', async () => {
    const sql = (await readStatementsNormalized()).join('\n');

    expect(sql).toContain('ALTER TABLE public.medical_exams');
    expect(sql).toContain(
      `ADD COLUMN IF NOT EXISTS "exposicao_anexo_v" varchar(40) NOT NULL DEFAULT 'nenhuma'`,
    );
    expect(sql).toContain('CHK_medical_exams_exposicao_anexo_v');
    expect(sql).toContain(
      `CHECK (exposicao_anexo_v IN ('nenhuma', 'substancia_quimica_cancerigena', 'radiacao_ionizante'))`,
    );
  });

  it('atualiza a CHECK de document_retained_names com os módulos de exame médico', async () => {
    const sql = (await readStatementsNormalized()).join('\n');

    expect(sql).toContain('CHK_document_retained_names_module');
    for (const mod of [
      'training',
      'apr',
      'pt',
      'arr',
      'medical_exam',
      'medical_exam_radiation',
      'medical_exam_carcinogen',
    ]) {
      expect(sql).toContain(`'${mod}'`);
    }
  });

  it('mantém search_path public e grants restritos a sgs_admin (sem PUBLIC nem sgs_app)', async () => {
    const statements = await readStatementsNormalized();
    const fn = await readErasureFunction();
    const allSql = statements.join('\n');

    expect(fn).toContain("SET search_path TO 'public'");
    expect(allSql).toContain(
      'REVOKE EXECUTE ON FUNCTION public.gdpr_delete_user_data(uuid) FROM PUBLIC',
    );
    expect(allSql).toContain(
      'REVOKE EXECUTE ON FUNCTION public.gdpr_delete_user_data(uuid) FROM sgs_app',
    );
    expect(allSql).toContain(
      'GRANT EXECUTE ON FUNCTION public.gdpr_delete_user_data(uuid) TO sgs_admin',
    );
  });

  it('copia nomes de medical_exams usando maior exposição da pessoa na empresa e COALESCE(u.deleted_at, NOW())::date', async () => {
    const fn = await readErasureFunction();
    const insert = fn.slice(
      fn.indexOf('INSERT INTO document_retained_names'),
      fn.indexOf('ON CONFLICT (module'),
    );

    expect(insert).toContain('FROM medical_exams m');
    expect(insert).toContain("'medical_exam_carcinogen'");
    expect(insert).toContain("'medical_exam_radiation'");
    expect(insert).toContain("'medical_exam'");
    expect(insert).toContain('COALESCE(u.deleted_at, NOW())::date');
    expect(fn).toContain(`AND u.nome <> '${ERASED_PERSON_NAME}'`);
  });

  it('preserva integralmente o restante da função gdpr_delete_user_data da migration 437', async () => {
    const prevStatements = await readStatements(
      new AddTrainingCertificateFieldsAndGdpr1709000000437(),
    );
    const prevFn = prevStatements[prevStatements.length - 1];
    const currentFn = await readErasureFunction();

    const prevBeforeWhere = prevFn.slice(
      0,
      prevFn.indexOf(') d WHERE u.id = p_user_id'),
    );
    const prevAfterUnion = prevFn.slice(
      prevFn.indexOf(') d WHERE u.id = p_user_id'),
    );

    expect(currentFn.startsWith(prevBeforeWhere)).toBe(true);
    expect(currentFn.endsWith(prevAfterUnion)).toBe(true);

    const addedBranch = currentFn.slice(
      prevBeforeWhere.length,
      currentFn.length - prevAfterUnion.length,
    );
    expect(addedBranch.trim().startsWith('UNION ALL SELECT m.company_id')).toBe(
      true,
    );
    expect(addedBranch).toContain('FROM medical_exams m');
  });

  it('não apaga dados nem nomes retidos ao reverter', async () => {
    const query = jest.fn();

    await migration.down({
      connection: { options: { type: 'postgres' } },
      query,
    } as unknown as QueryRunner);

    expect(query).not.toHaveBeenCalled();
  });

  it.each(['sqlite', 'better-sqlite3'])('é um no-op no %s', async (driver) => {
    await expect(readStatements(migration, driver)).resolves.toEqual([]);
  });
});
