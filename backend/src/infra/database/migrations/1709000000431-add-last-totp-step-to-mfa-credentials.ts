import { MigrationInterface, QueryRunner } from 'typeorm';

export const MFA_CREDENTIALS_TABLE = 'user_mfa_credentials';

const isSqlite = (queryRunner: QueryRunner): boolean =>
  queryRunner.connection.options.type === 'sqlite' ||
  queryRunner.connection.options.type === 'better-sqlite3';

/**
 * Adiciona `last_totp_step integer NULL` a `user_mfa_credentials`: o último
 * passo de tempo TOTP aceito para a credencial.
 *
 * Sem ele, o mesmo código TOTP era aceito de novo enquanto estivesse dentro da
 * janela de ±3 passos (até ~3,5 minutos): um código capturado podia abrir
 * outra sessão ou outro step-up. Agora o `MfaService` só aceita um código cujo
 * passo seja mais novo que o último registrado, gravando o passo com um UPDATE
 * condicional (RFC 6238, seção 5.2).
 *
 * Seguro para o rollout:
 * - Coluna anulável sem default: o `ADD COLUMN` não reescreve a tabela.
 * - Compatível nos dois sentidos: o código ANTIGO ignora a coluna; o código
 *   NOVO exige que ela exista. A migration roda ANTES do deploy da aplicação
 *   (a guarda de migrations pendentes impede a subida sem ela).
 * - O `sgs_app` tem UPDATE no nível da tabela, que já cobre a coluna nova.
 * - `lock_timeout` curto: a migration falha rápido (e pode ser repetida) em vez
 *   de travar o tráfego da tabela atrás de uma transação longa.
 */
export class AddLastTotpStepToMfaCredentials1709000000431 implements MigrationInterface {
  name = 'AddLastTotpStepToMfaCredentials1709000000431';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    // Falha fechado: tabela ausente significa schema diferente do auditado.
    if (!(await queryRunner.hasTable(MFA_CREDENTIALS_TABLE))) {
      throw new Error(`0431 requires table ${MFA_CREDENTIALS_TABLE}`);
    }

    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    await queryRunner.query(
      `ALTER TABLE "${MFA_CREDENTIALS_TABLE}"
         ADD COLUMN IF NOT EXISTS "last_totp_step" integer`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    await queryRunner.query(
      `ALTER TABLE "${MFA_CREDENTIALS_TABLE}" DROP COLUMN IF EXISTS "last_totp_step"`,
    );
  }
}
