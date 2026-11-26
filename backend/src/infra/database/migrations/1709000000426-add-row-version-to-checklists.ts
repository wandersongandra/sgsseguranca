import { MigrationInterface, QueryRunner } from 'typeorm';

export const CHECKLISTS_TABLE = 'checklists';

const isSqlite = (queryRunner: QueryRunner): boolean =>
  queryRunner.connection.options.type === 'sqlite' ||
  queryRunner.connection.options.type === 'better-sqlite3';

/**
 * Adiciona `row_version integer NOT NULL DEFAULT 1` a `checklists` (a coluna
 * do `@VersionColumn` da entidade `Checklist`).
 *
 * `ChecklistsService.update` lia o checklist, aplicava o DTO e gravava a linha
 * inteira sem nenhum controle de concorrência: um `attachPdf` ou um anexo de
 * foto confirmado entre a leitura e a gravação era revertido. Mesma classe do
 * achado F20 (backend/docs/database-audit-2026-11.md); a `0425` não cobriu
 * `checklists`, que ainda não tinha a coluna.
 *
 * Seguro para o rollout, igual à `0425`:
 * - Default constante: no PostgreSQL 11+ o `ADD COLUMN` não reescreve a tabela.
 * - Compatível nos dois sentidos: o código ANTIGO ignora a coluna (e os INSERTs
 *   dele recebem o default 1); o código NOVO exige que ela exista. Por isso a
 *   migration deve rodar ANTES do deploy da aplicação. A guarda de migrations
 *   pendentes em produção (`assertNoPendingMigrationsInProd`) impede a subida
 *   do código novo sem ela.
 * - O `ALTER TABLE` pede lock exclusivo por um instante; `lock_timeout` curto
 *   faz a migration FALHAR rápido (e poder ser repetida) em vez de travar o
 *   tráfego da tabela atrás de uma transação longa.
 */
export class AddRowVersionToChecklists1709000000426 implements MigrationInterface {
  name = 'AddRowVersionToChecklists1709000000426';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    // Falha fechado: tabela ausente significa schema diferente do auditado.
    if (!(await queryRunner.hasTable(CHECKLISTS_TABLE))) {
      throw new Error(`0426 requires table ${CHECKLISTS_TABLE}`);
    }

    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    await queryRunner.query(
      `ALTER TABLE "${CHECKLISTS_TABLE}"
         ADD COLUMN IF NOT EXISTS "row_version" integer NOT NULL DEFAULT 1`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    await queryRunner.query(
      `ALTER TABLE "${CHECKLISTS_TABLE}" DROP COLUMN IF EXISTS "row_version"`,
    );
  }
}
