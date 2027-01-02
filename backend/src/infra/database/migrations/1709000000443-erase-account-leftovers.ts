import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * O apagamento a pedido da pessoa deixava para trás a inscrição de push, os
 * avisos, o segredo e os códigos do MFA e o nome dela como responsável por ações
 * corretivas. Nada disso tem prazo de guarda.
 *
 * O corpo atual vem do banco e ganha só este trecho, para não perder o que
 * outra migration tenha acrescentado à função.
 */
const ANCHOR = '        -- users: anonimização dos identificadores diretos';

const LEFTOVERS = `        -- Conta: aparelhos, avisos e MFA não têm prazo de guarda.
        DELETE FROM push_subscriptions WHERE "userId" = p_user_id;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'push_subscriptions'::text, v_count;

        DELETE FROM notifications WHERE "userId" = p_user_id;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'notifications'::text, v_count;

        DELETE FROM user_mfa_recovery_codes WHERE user_id = p_user_id;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'user_mfa_recovery_codes'::text, v_count;

        DELETE FROM user_mfa_credentials WHERE user_id = p_user_id;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'user_mfa_credentials'::text, v_count;

        -- Ação corretiva: a pessoa continua ligada pelo id, sem o nome.
        UPDATE corrective_actions
        SET responsible_name = NULL
        WHERE responsible_user_id = p_user_id AND responsible_name IS NOT NULL;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'corrective_actions'::text, v_count;

`;

export class EraseAccountLeftovers1709000000443 implements MigrationInterface {
  name = 'EraseAccountLeftovers1709000000443';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.rewrite(queryRunner, ANCHOR, LEFTOVERS + ANCHOR);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.rewrite(queryRunner, LEFTOVERS, '');
  }

  private async rewrite(
    queryRunner: QueryRunner,
    from: string,
    to: string,
  ): Promise<void> {
    if (queryRunner.connection.options.type !== 'postgres') {
      return;
    }
    const [{ definition }] = (await queryRunner.query(
      `SELECT pg_get_functiondef('public.gdpr_delete_user_data(uuid)'::regprocedure) AS definition`,
    )) as Array<{ definition: string }>;
    if (definition.split(from).length !== 2) {
      throw new Error(
        'gdpr_delete_user_data não tem o trecho esperado exatamente uma vez',
      );
    }
    await queryRunner.query(definition.replace(from, () => to));
  }
}
