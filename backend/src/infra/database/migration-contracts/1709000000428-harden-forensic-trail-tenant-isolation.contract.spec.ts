import type { QueryRunner } from 'typeorm';
import { HardenForensicTrailTenantIsolation1709000000428 } from '../migrations/1709000000428-harden-forensic-trail-tenant-isolation';

const validPreflight = {
  executor: 'neondb_owner',
  executor_is_app: false,
  executor_is_superuser: false,
  executor_can_createrole: true,
  table_exists: true,
  company_id_type: 'uuid',
  current_company_type: 'uuid',
  rls_forced: true,
  append_only_trigger: true,
  runtime_role_exists: true,
  bypass_role_exists: true,
  runtime_has_bypass: false,
  is_super_admin_role_gated: true,
  function_owner_ok: true,
  runtime_is_function_owner_member: false,
  function_owner_has_schema_create: false,
  executor_has_owner_membership: false,
};

const validPostcheck = {
  hardened_functions: 2,
  owner_has_schema_create: false,
  runtime_can_mutate: false,
  public_can_append: false,
  policy_count: 2,
};

function createQueryRunner(
  preflight: Record<string, unknown> = validPreflight,
  postcheck: Record<string, unknown> = validPostcheck,
  driver = 'postgres',
) {
  const query = jest.fn((sql: string) => {
    if (sql.includes('/* 0428:preflight */'))
      return Promise.resolve([preflight]);
    if (sql.includes('/* 0428:postcheck */'))
      return Promise.resolve([postcheck]);
    return Promise.resolve(undefined);
  });
  return {
    query,
    connection: { options: { type: driver } },
    sql: () => query.mock.calls.map(([sql]) => sql.replace(/\s+/g, ' ')),
  };
}

async function runUp(runner: ReturnType<typeof createQueryRunner>) {
  await new HardenForensicTrailTenantIsolation1709000000428().up(
    runner as unknown as QueryRunner,
  );
}

describe('0428 forensic trail tenant isolation migration contract', () => {
  it('replaces the global-event policies with tenant-only policies', async () => {
    const runner = createQueryRunner();
    await runUp(runner);
    const statements = runner.sql();

    for (const policy of [
      'tenant_isolation_policy',
      'rls_forensic_company_isolation',
      'forensic_trail_events_insert',
      'forensic_trail_events_select',
    ]) {
      expect(statements).toContain(
        `DROP POLICY IF EXISTS "${policy}" ON public.forensic_trail_events`,
      );
    }

    const creates = statements.filter((sql) => sql.includes('CREATE POLICY'));
    expect(creates).toHaveLength(2);
    expect(creates[0]).toContain('AS PERMISSIVE FOR ALL');
    expect(creates[1]).toContain('AS RESTRICTIVE FOR ALL');
    for (const sql of creates) {
      // Sem exceção para linhas globais e sem cast em company_id.
      expect(sql).not.toMatch(/IS NULL/i);
      expect(sql).not.toMatch(/::text/);
      expect(sql).not.toMatch(/current_setting/i);
      expect(
        sql.match(/company_id = public\.current_company\(\)/g),
      ).toHaveLength(2);
      expect(sql.match(/public\.is_super_admin\(\) = true/g)).toHaveLength(2);
    }
  });

  it('removes UPDATE, DELETE and TRUNCATE from the runtime role', async () => {
    const runner = createQueryRunner();
    await runUp(runner);

    expect(runner.sql()).toContain(
      ' REVOKE UPDATE, DELETE, TRUNCATE ON public.forensic_trail_events FROM sgs_app ',
    );
  });

  it('creates minimal SECURITY DEFINER functions owned by sgs_function_owner', async () => {
    const runner = createQueryRunner();
    await runUp(runner);
    const statements = runner.sql();

    const functions = statements.filter((sql) =>
      sql.includes('CREATE OR REPLACE FUNCTION'),
    );
    expect(functions).toHaveLength(2);
    for (const sql of functions) {
      expect(sql).toContain('SECURITY DEFINER');
      expect(sql).toContain('SET search_path = pg_catalog, public, pg_temp');
    }
    const append = functions[1];
    expect(append).toContain("NOT IN ('AUTH_BRUTE_FORCE_ACCOUNT_BLOCKED')");
    expect(append).toContain("'security', p_entity_id, NULL, NULL");
    expect(append).toContain('pg_advisory_xact_lock');

    const execGrants = statements.filter((sql) => /GRANT EXECUTE/.test(sql));
    expect(execGrants.every((sql) => sql.includes('TO sgs_app'))).toBe(true);
    expect(statements.filter((sql) => /FROM PUBLIC/.test(sql))).toHaveLength(2);
    expect(
      statements.filter((sql) => /OWNER TO sgs_function_owner/.test(sql)),
    ).toHaveLength(2);
  });

  it('grants and later removes the temporary owner privileges', async () => {
    const runner = createQueryRunner();
    await runUp(runner);
    const statements = runner.sql();

    const grantSchema = statements.indexOf(
      'GRANT CREATE ON SCHEMA public TO sgs_function_owner',
    );
    const revokeSchema = statements.indexOf(
      'REVOKE CREATE ON SCHEMA public FROM sgs_function_owner',
    );
    expect(grantSchema).toBeGreaterThan(-1);
    expect(revokeSchema).toBeGreaterThan(grantSchema);
    expect(statements).toContain('REVOKE sgs_function_owner FROM CURRENT_USER');
  });

  it('skips the temporary membership when the executor is a superuser', async () => {
    const runner = createQueryRunner({
      ...validPreflight,
      executor_is_superuser: true,
      executor_can_createrole: false,
    });
    await runUp(runner);

    expect(runner.sql().join('\n')).not.toMatch(
      /sgs_function_owner (TO|FROM) CURRENT_USER/,
    );
  });

  it.each([
    [
      'sgs_app still has bypass',
      { runtime_has_bypass: true },
      'sgs_app must exist',
    ],
    [
      'company_id is not uuid',
      { company_id_type: 'character varying' },
      'company_id is not uuid',
    ],
    [
      'the append-only trigger is missing',
      { append_only_trigger: false },
      'append-only trigger',
    ],
    [
      'RLS is not forced',
      { rls_forced: false },
      'RLS is not enabled and forced',
    ],
    [
      'the function owner is missing',
      { function_owner_ok: false },
      'sgs_function_owner contract',
    ],
    [
      'the executor is sgs_app',
      { executor_is_app: true },
      'executor must not be sgs_app',
    ],
  ])(
    'fails closed before any change when %s',
    async (_label, override, message) => {
      const runner = createQueryRunner({ ...validPreflight, ...override });

      await expect(runUp(runner)).rejects.toThrow(message);
      expect(runner.query).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['functions are not hardened', { hardened_functions: 1 }],
    ['the runtime can still mutate', { runtime_can_mutate: true }],
    ['PUBLIC can still append', { public_can_append: true }],
    ['other policies remain', { policy_count: 3 }],
  ])('rejects the final state when %s', async (_label, override) => {
    const runner = createQueryRunner(validPreflight, {
      ...validPostcheck,
      ...override,
    });

    await expect(runUp(runner)).rejects.toThrow('0428 final contract failed');
  });

  it('is a no-op on SQLite and does not relax the policies on rollback', async () => {
    const runner = createQueryRunner(
      validPreflight,
      validPostcheck,
      'better-sqlite3',
    );
    await runUp(runner);
    expect(runner.query).not.toHaveBeenCalled();

    await expect(
      new HardenForensicTrailTenantIsolation1709000000428().down(),
    ).resolves.toBeUndefined();
  });
});
