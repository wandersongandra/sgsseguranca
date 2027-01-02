import type { MigrationInterface, QueryRunner } from 'typeorm';

const TABLE = '"pdf_integrity_records"';
const GLOBAL_KEY = '"pdf_integrity_records_hash_key"';
const COMPANY_KEY = '"UQ_pdf_integrity_records_hash_company"';

/**
 * O mesmo arquivo pode pertencer a duas empresas: o certificado do fornecedor
 * de treinamento, por exemplo. A chave era só o hash, e a segunda empresa a
 * anexar recebia erro, porque o registro da primeira não é visível para ela.
 */
export class ScopePdfIntegrityByCompany1709000000445 implements MigrationInterface {
  name = 'ScopePdfIntegrityByCompany1709000000445';
  public readonly transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ${COMPANY_KEY}
       ON ${TABLE} ("hash", "company_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE ${TABLE} DROP CONSTRAINT IF EXISTS ${GLOBAL_KEY}`,
    );
  }

  /** Falha se duas empresas já guardaram o mesmo arquivo: nada é apagado. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE ${TABLE} ADD CONSTRAINT ${GLOBAL_KEY} UNIQUE ("hash")`,
    );
    // O TypeORM abre transação ao reverter, e ali não cabe CONCURRENTLY.
    await queryRunner.query(`DROP INDEX IF EXISTS ${COMPANY_KEY}`);
  }
}
