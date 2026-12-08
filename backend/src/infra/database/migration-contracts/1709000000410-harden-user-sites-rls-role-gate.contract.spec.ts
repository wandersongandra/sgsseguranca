import type { QueryRunner } from 'typeorm';
import { HardenUserSitesRlsRoleGate1709000000410 } from '../migrations/1709000000410-harden-user-sites-rls-role-gate';

type QueryRunnerDouble = Pick<QueryRunner, 'query'> & {
  query: jest.MockedFunction<QueryRunner['query']>;
};

function createQueryRunner(
  preflight: Record<string, unknown>,
): QueryRunnerDouble {
  const query = jest.fn() as jest.MockedFunction<QueryRunner['query']>;
  query.mockResolvedValueOnce([preflight]);
  query.mockResolvedValue(undefined);
  return { query };
}

const validPreflight = {
  runtime_role_exists: true,
  bypass_role_exists: true,
  runtime_has_bypass: false,
  is_super_admin_role_gated: true,
};

describe('0410 user_sites RLS role-gate migration contract', () => {
  it('requires revoked runtime bypass membership and installs a role-gated policy', async () => {
    const queryRunner = createQueryRunner(validPreflight);
    const migration = new HardenUserSitesRlsRoleGate1709000000410();

    await migration.up(queryRunner as unknown as QueryRunner);

    expect(queryRunner.query).toHaveBeenCalledTimes(2);
    const preflightSql = String(queryRunner.query.mock.calls[0]?.[0]);
    expect(preflightSql).toContain("'if not pg_has_role(current_user");
    expect(preflightSql).toContain("strpos(definition, 'return false;')");
    expect(preflightSql).toContain("strpos(definition, 'end if;')");
    expect(preflightSql).toContain("strpos(definition, 'current_setting(')");
    const sql = String(queryRunner.query.mock.calls[1]?.[0]).replace(
      /\s+/g,
      ' ',
    );

    expect(sql).toContain(
      'ALTER POLICY "tenant_isolation_policy" ON public."user_sites"',
    );
    expect(sql.match(/public\.is_super_admin\(\)/g)).toHaveLength(2);
    expect(sql).toContain('public.current_company()');
    expect(sql).toContain('WITH CHECK');
    expect(sql).not.toMatch(/current_setting\s*\(/i);
  });

  it('aborts before policy changes while sgs_app still has bypass membership', async () => {
    const queryRunner = createQueryRunner({
      ...validPreflight,
      runtime_has_bypass: true,
    });
    const migration = new HardenUserSitesRlsRoleGate1709000000410();

    await expect(
      migration.up(queryRunner as unknown as QueryRunner),
    ).rejects.toThrow(
      '0410 requires sgs_app without sgs_rls_bypass membership',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });

  it('aborts when is_super_admin lacks the ordered role gate', async () => {
    const queryRunner = createQueryRunner({
      ...validPreflight,
      is_super_admin_role_gated: false,
    });
    const migration = new HardenUserSitesRlsRoleGate1709000000410();

    await expect(
      migration.up(queryRunner as unknown as QueryRunner),
    ).rejects.toThrow(
      '0410 requires sgs_app without sgs_rls_bypass membership',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });

  it('does not relax the policy during rollback', async () => {
    const migration = new HardenUserSitesRlsRoleGate1709000000410();

    await migration.down();
  });
});
