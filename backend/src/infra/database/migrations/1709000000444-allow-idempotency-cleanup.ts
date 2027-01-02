import type { MigrationInterface, QueryRunner } from 'typeorm';

const TABLE = '"idempotency_durable_records"';
const POLICY = 'idempotency_expired_cleanup';

/**
 * Deixa a limpeza diária apagar os registros vencidos de idempotência.
 *
 * A política da 0399 mostra a cada pessoa só os próprios registros, e ninguém
 * mais via os outros: nada apagava a tabela, que passa a crescer com o
 * aplicativo enviando a chave em toda criação. O papel administrativo ganha
 * acesso ao que já venceu, e só a isso.
 */
export class AllowIdempotencyCleanup1709000000444 implements MigrationInterface {
  name = 'AllowIdempotencyCleanup1709000000444';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP POLICY IF EXISTS "${POLICY}" ON ${TABLE}`);
    await queryRunner.query(`
      CREATE POLICY "${POLICY}"
      ON ${TABLE}
      FOR ALL
      TO sgs_admin
      USING (expires_at <= now())
      WITH CHECK (false)
    `);
    await queryRunner.query(
      `GRANT SELECT, DELETE ON TABLE ${TABLE} TO sgs_admin`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP POLICY IF EXISTS "${POLICY}" ON ${TABLE}`);
  }
}
