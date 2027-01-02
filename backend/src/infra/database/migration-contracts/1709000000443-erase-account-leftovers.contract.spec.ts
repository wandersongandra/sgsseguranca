import type { QueryRunner } from 'typeorm';
import { EraseAccountLeftovers1709000000443 } from '../migrations/1709000000443-erase-account-leftovers';

const CURRENT = `CREATE OR REPLACE FUNCTION public.gdpr_delete_user_data(p_user_id uuid)
        DELETE FROM outra_tabela_de_outra_migration;

        -- users: anonimização dos identificadores diretos do titular.
        UPDATE users SET nome = 'x';`;

async function run(direction: 'up' | 'down', definition: string) {
  const query = jest
    .fn()
    .mockResolvedValueOnce([{ definition }])
    .mockResolvedValue(undefined);
  await new EraseAccountLeftovers1709000000443()[direction]({
    connection: { options: { type: 'postgres' } },
    query,
  } as unknown as QueryRunner);
  return (query.mock.calls as [string][])[1][0];
}

describe('0443 sobras da conta no apagamento', () => {
  it('acrescenta as tabelas da conta e mantém o resto da função', async () => {
    const definition = await run('up', CURRENT);

    for (const statement of [
      'DELETE FROM push_subscriptions WHERE "userId" = p_user_id;',
      'DELETE FROM notifications WHERE "userId" = p_user_id;',
      'DELETE FROM user_mfa_recovery_codes WHERE user_id = p_user_id;',
      'DELETE FROM user_mfa_credentials WHERE user_id = p_user_id;',
      'SET responsible_name = NULL',
      'DELETE FROM outra_tabela_de_outra_migration;',
      "UPDATE users SET nome = 'x';",
    ]) {
      expect(definition).toContain(statement);
    }
  });

  it('o down devolve a função como estava', async () => {
    expect(await run('down', await run('up', CURRENT))).toBe(CURRENT);
  });

  it('para, sem gravar nada, se a função não for a esperada', async () => {
    await expect(run('up', 'outra função')).rejects.toThrow(
      'não tem o trecho esperado',
    );
  });
});
