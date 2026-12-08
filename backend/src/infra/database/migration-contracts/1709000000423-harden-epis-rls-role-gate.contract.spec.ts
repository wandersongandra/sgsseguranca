import type { QueryRunner } from 'typeorm';
import { HardenEpisRlsRoleGate1709000000423 } from '../migrations/1709000000423-harden-epis-rls-role-gate';

type QueryRunnerDouble = Pick<QueryRunner, 'query'> & {
  query: jest.MockedFunction<QueryRunner['query']>;
  connection: { options: { type: string } };
};

function createQueryRunner(
  preflight: Record<string, unknown>,
  driver = 'postgres',
): QueryRunnerDouble {
  const query = jest.fn() as jest.MockedFunction<QueryRunner['query']>;
  query.mockResolvedValueOnce([preflight]);
  query.mockResolvedValue(undefined);
  return { query, connection: { options: { type: driver } } };
}

const validPreflight = {
  runtime_role_exists: true,
  bypass_role_exists: true,
  runtime_has_bypass: false,
  is_super_admin_role_gated: true,
  epis_table_exists: true,
  epis_policy_exists: true,
};

describe('0423 epis RLS role-gate migration contract', () => {
  it('requires revoked runtime bypass membership and installs a role-gated policy', async () => {
    const queryRunner = createQueryRunner(validPreflight);
    const migration = new HardenEpisRlsRoleGate1709000000423();

    await migration.up(queryRunner as unknown as QueryRunner);

    expect(queryRunner.query).toHaveBeenCalledTimes(2);
    const preflightSql = String(queryRunner.query.mock.calls[0]?.[0]);
    expect(preflightSql).toContain("'if not pg_has_role(current_user");
    expect(preflightSql).toContain("strpos(definition, 'return false;')");
    expect(preflightSql).toContain("strpos(definition, 'end if;')");
    expect(preflightSql).toContain("strpos(definition, 'current_setting(')");
    expect(preflightSql).toContain("to_regclass('public.epis')");
    expect(preflightSql).toContain("policyname = 'tenant_isolation_policy'");

    const sql = String(queryRunner.query.mock.calls[1]?.[0]).replace(
      /\s+/g,
      ' ',
    );
    expect(sql).toContain(
      'ALTER POLICY "tenant_isolation_policy" ON public."epis"',
    );
    expect(sql).toContain('USING');
    expect(sql).toContain('WITH CHECK');
    // USING e WITH CHECK usam a função role-gated, nunca a GUC diretamente.
    expect(sql.match(/public\.is_super_admin\(\)/g)).toHaveLength(2);
    expect(sql.match(/public\.current_company\(\)/g)).toHaveLength(2);
    expect(sql).not.toMatch(/current_setting\s*\(/i);
    expect(sql).not.toMatch(/app\.is_super_admin/i);
  });

  it('does not recreate the policy, so target roles and command are preserved', async () => {
    const queryRunner = createQueryRunner(validPreflight);
    const migration = new HardenEpisRlsRoleGate1709000000423();

    await migration.up(queryRunner as unknown as QueryRunner);

    const sql = String(queryRunner.query.mock.calls[1]?.[0]);
    expect(sql).not.toMatch(/DROP\s+POLICY/i);
    expect(sql).not.toMatch(/CREATE\s+POLICY/i);
  });

  it('aborts before policy changes while sgs_app still has bypass membership', async () => {
    const queryRunner = createQueryRunner({
      ...validPreflight,
      runtime_has_bypass: true,
    });
    const migration = new HardenEpisRlsRoleGate1709000000423();

    await expect(
      migration.up(queryRunner as unknown as QueryRunner),
    ).rejects.toThrow(
      '0423 requires sgs_app without sgs_rls_bypass membership',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });

  it('aborts when is_super_admin lacks the ordered role gate', async () => {
    const queryRunner = createQueryRunner({
      ...validPreflight,
      is_super_admin_role_gated: false,
    });
    const migration = new HardenEpisRlsRoleGate1709000000423();

    await expect(
      migration.up(queryRunner as unknown as QueryRunner),
    ).rejects.toThrow(
      '0423 requires sgs_app without sgs_rls_bypass membership',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the epis table is missing', { epis_table_exists: false }],
    ['the expected policy is missing', { epis_policy_exists: false }],
  ])('fails closed instead of skipping when %s', async (_label, override) => {
    const queryRunner = createQueryRunner({ ...validPreflight, ...override });
    const migration = new HardenEpisRlsRoleGate1709000000423();

    await expect(
      migration.up(queryRunner as unknown as QueryRunner),
    ).rejects.toThrow(
      '0423 requires public.epis with the tenant_isolation_policy policy',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });

  it('accepts Postgres boolean strings returned by some drivers', async () => {
    const queryRunner = createQueryRunner({
      runtime_role_exists: 't',
      bypass_role_exists: 'true',
      runtime_has_bypass: 'f',
      is_super_admin_role_gated: 't',
      epis_table_exists: 't',
      epis_policy_exists: 'true',
    });
    const migration = new HardenEpisRlsRoleGate1709000000423();

    await migration.up(queryRunner as unknown as QueryRunner);

    expect(queryRunner.query).toHaveBeenCalledTimes(2);
  });

  it('is a no-op on SQLite, which has no RLS', async () => {
    const queryRunner = createQueryRunner(validPreflight, 'better-sqlite3');
    const migration = new HardenEpisRlsRoleGate1709000000423();

    await migration.up(queryRunner as unknown as QueryRunner);

    expect(queryRunner.query).not.toHaveBeenCalled();
  });

  it('does not relax the policy during rollback', async () => {
    const migration = new HardenEpisRlsRoleGate1709000000423();

    await expect(migration.down()).resolves.toBeUndefined();
  });
});
