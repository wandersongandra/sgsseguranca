import { MigrationInterface, QueryRunner } from 'typeorm';

export const TOKEN_HASH_INDEX_NAME = 'UQ_public_validation_grants_token_hash';

const isSqlite = (queryRunner: QueryRunner): boolean =>
  queryRunner.connection.options.type === 'sqlite' ||
  queryRunner.connection.options.type === 'better-sqlite3';

/**
 * Adiciona a coluna nullable `token_hash` (SHA-256 hex) e seu índice único
 * parcial em `public_validation_grants` para os tokens curtos de validação
 * pública (43 caracteres), mantendo os grants legados (JWT) com `token_hash`
 * nulo.
 *
 * Roda fora de transação (`transaction = false`) para criar e descartar o
 * índice com `CONCURRENTLY`, limpando eventual índice inválido deixado por
 * uma tentativa interrompida.
 */
export class AddTokenHashToPublicValidationGrants1709000000438 implements MigrationInterface {
  name = 'AddTokenHashToPublicValidationGrants1709000000438';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    if (!(await queryRunner.hasTable('public_validation_grants'))) {
      throw new Error('0438 requires table public_validation_grants');
    }

    await queryRunner.query(`SET lock_timeout = '5s'`);
    try {
      await queryRunner.query(
        `ALTER TABLE public."public_validation_grants" ADD COLUMN IF NOT EXISTS "token_hash" varchar(64)`,
      );
    } finally {
      await queryRunner.query(`RESET lock_timeout`);
    }

    const invalid = (await queryRunner.query(
      `SELECT 1
         FROM pg_index i
         JOIN pg_class c ON c.oid = i.indexrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = $1
          AND NOT i.indisvalid`,
      [TOKEN_HASH_INDEX_NAME],
    )) as unknown[];

    if (Array.isArray(invalid) && invalid.length > 0) {
      await queryRunner.query(
        `DROP INDEX CONCURRENTLY IF EXISTS public."${TOKEN_HASH_INDEX_NAME}"`,
      );
    }

    await queryRunner.query(
      `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "${TOKEN_HASH_INDEX_NAME}" ON public."public_validation_grants" ("token_hash") WHERE "token_hash" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    await queryRunner.query(
      `DROP INDEX CONCURRENTLY IF EXISTS public."${TOKEN_HASH_INDEX_NAME}"`,
    );

    await queryRunner.query(`SET lock_timeout = '5s'`);
    try {
      await queryRunner.query(
        `ALTER TABLE public."public_validation_grants" DROP COLUMN IF EXISTS "token_hash"`,
      );
    } finally {
      await queryRunner.query(`RESET lock_timeout`);
    }
  }
}
