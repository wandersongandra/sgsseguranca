import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tabelas cujas entidades têm ponteiro de documento final e eram atualizadas
 * por `findOne` → `Object.assign` → `save` sem nenhum controle de concorrência
 * (achado F20 de backend/docs/database-audit-2026-11.md). As demais tabelas de
 * documento final já serializam por `FOR UPDATE`.
 */
export const ROW_VERSIONED_TABLES = [
  'aprs',
  'rdos',
  'audits',
  'dids',
  'trainings',
  'cats',
  'service_orders',
] as const;

const isSqlite = (queryRunner: QueryRunner): boolean =>
  queryRunner.connection.options.type === 'sqlite' ||
  queryRunner.connection.options.type === 'better-sqlite3';

/**
 * Adiciona `row_version integer NOT NULL DEFAULT 1` (a coluna do
 * `@VersionColumn` das entidades).
 *
 * Seguro para o rollout:
 * - Default constante: no PostgreSQL 11+ o `ADD COLUMN` não reescreve a tabela.
 * - Compatível nos dois sentidos: o código ANTIGO ignora a coluna (e os INSERTs
 *   dele recebem o default 1); o código NOVO exige que ela exista. Por isso a
 *   migration deve rodar ANTES do deploy da aplicação. A guarda de migrations
 *   pendentes em produção (`assertNoPendingMigrationsInProd`) impede a subida
 *   do código novo sem ela.
 * - O `ALTER TABLE` pede lock exclusivo por um instante; com uma transação
 *   longa aberta ele ficaria na fila e bloquearia todas as consultas da
 *   tabela. `lock_timeout` curto faz a migration FALHAR rápido (e poder ser
 *   repetida) em vez de travar o tráfego.
 */
export class AddRowVersionToFinalDocumentTables1709000000425 implements MigrationInterface {
  name = 'AddRowVersionToFinalDocumentTables1709000000425';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    // Falha fechado: tabela ausente significa schema diferente do auditado.
    for (const table of ROW_VERSIONED_TABLES) {
      if (!(await queryRunner.hasTable(table))) {
        throw new Error(`0425 requires table ${table}`);
      }
    }

    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);

    for (const table of ROW_VERSIONED_TABLES) {
      await queryRunner.query(
        `ALTER TABLE "${table}"
           ADD COLUMN IF NOT EXISTS "row_version" integer NOT NULL DEFAULT 1`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);

    for (const table of [...ROW_VERSIONED_TABLES].reverse()) {
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP COLUMN IF EXISTS "row_version"`,
      );
    }
  }
}
