import type { QueryRunner } from 'typeorm';
import { AddInspectionsTenantPermissivePolicy1709000000429 } from '../migrations/1709000000429-add-inspections-tenant-permissive-policy';

const validPreflight = {
  table_exists: true,
  company_id_type: 'uuid',
  current_company_type: 'uuid',
  rls_forced: true,
  site_policy_admits_super_admin: true,
  runtime_has_bypass: false,
};

function createQueryRunner(
  preflight: Record<string, unknown> = validPreflight,
  driver = 'postgres',
) {
  const query = jest.fn((sql: string) =>
    Promise.resolve(
      sql.includes('/* 0429:preflight */') ? [preflight] : undefined,
    ),
  );
  return {
    query,
    connection: { options: { type: driver } },
    sql: () => query.mock.calls.map(([sql]) => sql.replace(/\s+/g, ' ')),
  };
}

const migration = () => new AddInspectionsTenantPermissivePolicy1709000000429();

describe('0429 inspections tenant permissive policy migration contract', () => {
  it('adds a permissive tenant policy without touching the restrictive site policy', async () => {
    const runner = createQueryRunner();
    await migration().up(runner as unknown as QueryRunner);
    const statements = runner.sql();

    const preflight = statements[0];
    expect(preflight).toContain("policyname = 'site_scope_isolation_policy'");
    expect(preflight).toContain("permissive = 'RESTRICTIVE'");
    expect(preflight).toContain("qual LIKE '%is_super_admin()%'");

    const create = statements.find((sql) => sql.includes('CREATE POLICY'));
    expect(create).toContain(
      '"tenant_isolation_policy" ON public.inspections AS PERMISSIVE FOR ALL',
    );
    expect(
      create?.match(/company_id = public\.current_company\(\)/g),
    ).toHaveLength(2);
    expect(create?.match(/public\.is_super_admin\(\) = true/g)).toHaveLength(2);
    expect(create).not.toMatch(/IS NULL|::text|current_setting/i);
    expect(statements.join('\n')).not.toContain(
      'site_scope_isolation_policy" ON',
    );
  });

  it.each([
    ['the table is missing', { table_exists: false }, 'inspections missing'],
    [
      'company_id is not uuid',
      { company_id_type: 'text' },
      'company_id is not uuid',
    ],
    [
      'RLS is not forced',
      { rls_forced: false },
      'RLS is not enabled and forced',
    ],
    [
      'the site policy would block super admins',
      { site_policy_admits_super_admin: false },
      'does not admit is_super_admin()',
    ],
    [
      'sgs_app still has bypass',
      { runtime_has_bypass: true },
      'without sgs_rls_bypass',
    ],
  ])('fails closed when %s', async (_label, override, message) => {
    const runner = createQueryRunner({ ...validPreflight, ...override });

    await expect(
      migration().up(runner as unknown as QueryRunner),
    ).rejects.toThrow(message);
    expect(runner.query).toHaveBeenCalledTimes(1);
  });

  it('rollback only drops the new policy, returning to deny-all', async () => {
    const runner = createQueryRunner();
    await migration().down(runner as unknown as QueryRunner);

    expect(runner.sql()).toEqual([
      'DROP POLICY IF EXISTS "tenant_isolation_policy" ON public.inspections',
    ]);
  });

  it('is a no-op on SQLite', async () => {
    const runner = createQueryRunner(validPreflight, 'better-sqlite3');
    await migration().up(runner as unknown as QueryRunner);
    expect(runner.query).not.toHaveBeenCalled();
  });
});
