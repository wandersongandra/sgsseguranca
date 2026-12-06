import {
  RUNTIME_UPDATEABLE_SEQUENCES_QUERY,
  SECURITY_DEFINER_FUNCTIONS_QUERY,
  findRestrictiveOnlyTables,
  findUnscopedNullTenantPolicies,
  shouldFailStrictPostureGate,
  isSafeLocalCiAuditUrl,
  isTrustedGithubCiAuditContext,
  assertAdminAuditConnectionContext,
  findUnsafeSecurityDefinerFunctions,
  resolveTenantIsolationPolicyCoverage,
  resolveSecurityPostureAuditOptions,
} from '../../../scripts/database-security-posture-check.js';

describe('database security posture strict result', () => {
  it('treats incomplete coverage as warning-only and fails when findings exist', () => {
    expect(
      shouldFailStrictPostureGate({
        status: 'incomplete',
        findings: [],
      }),
    ).toBe(false);
    expect(
      shouldFailStrictPostureGate({
        status: 'fail',
        findings: ['unsafe grant'],
      }),
    ).toBe(true);
  });
});

describe('database security posture sequence privilege query', () => {
  it('guards the privilege check for TOAST and other non-sequence catalog rows', () => {
    const toastCatalogRow = {
      schema_name: 'pg_toast',
      relation_name: 'pg_toast_test',
      relkind: 't',
    };

    expect(toastCatalogRow.relkind).not.toBe('S');
    expect(RUNTIME_UPDATEABLE_SEQUENCES_QUERY).toMatch(/FROM pg_class c/i);
    expect(RUNTIME_UPDATEABLE_SEQUENCES_QUERY).toMatch(
      /CASE\s+WHEN c\.relkind = 'S'\s+THEN has_sequence_privilege\([\s\S]*?\)\s+ELSE false\s+END/i,
    );
    expect(RUNTIME_UPDATEABLE_SEQUENCES_QUERY).toMatch(
      /COALESCE\(\$1::name, current_user\), c\.oid, 'UPDATE'/i,
    );
  });
});

describe('database security posture SECURITY DEFINER privilege query', () => {
  it('aggregates ACL grants laterally without grouping role-view columns', () => {
    expect(SECURITY_DEFINER_FUNCTIONS_QUERY).toMatch(
      /LEFT JOIN LATERAL \(\s+SELECT[\s\S]*?FROM aclexplode\(/i,
    );
    expect(SECURITY_DEFINER_FUNCTIONS_QUERY).toMatch(
      /acl\.public_execute[\s\S]*acl\.admin_execute[\s\S]*acl\.other_execute_grants/i,
    );
    expect(SECURITY_DEFINER_FUNCTIONS_QUERY).not.toMatch(/\bGROUP BY\b/i);
  });
});

describe('database security posture CI audit boundary', () => {
  it('allows only the local neondb_owner migration endpoint for admin audit', () => {
    expect(
      isSafeLocalCiAuditUrl(
        'postgresql://neondb_owner@127.0.0.1:5433/sst_test',
      ),
    ).toBe(true);
    expect(
      isSafeLocalCiAuditUrl('postgresql://fake-user@db.invalid:5433/sst_test'),
    ).toBe(false);
    expect(
      isSafeLocalCiAuditUrl('postgresql://sgs_app@127.0.0.1:5433/sst_test'),
    ).toBe(false);
    expect(
      isSafeLocalCiAuditUrl(
        'postgresql://neondb_owner@127.0.0.1:5434/sst_test',
      ),
    ).toBe(false);
    expect(
      isSafeLocalCiAuditUrl(
        'postgresql://neondb_owner@127.0.0.1:5433/other_db',
      ),
    ).toBe(false);
    expect(isSafeLocalCiAuditUrl('not-a-database-url')).toBe(false);
    expect(
      isSafeLocalCiAuditUrl('https://neondb_owner@127.0.0.1:5433/sst_test'),
    ).toBe(false);
  });

  it('uses the admin audit only for the strict sgs_app GitHub CI gate', () => {
    expect(
      resolveSecurityPostureAuditOptions({
        strict: true,
        ci: 'true',
        githubActions: 'true',
        repository: 'wandersongandra/sgsseguranca',
        databaseUser: 'sgs_app',
      }),
    ).toEqual({ runtimeRole: 'sgs_app', auditAsAdmin: true });
    expect(
      resolveSecurityPostureAuditOptions({
        strict: false,
        ci: 'true',
        githubActions: 'true',
        repository: 'wandersongandra/sgsseguranca',
        databaseUser: 'sgs_app',
      }),
    ).toEqual({ runtimeRole: null, auditAsAdmin: false });
    expect(
      resolveSecurityPostureAuditOptions({
        strict: true,
        ci: 'false',
        githubActions: 'true',
        repository: 'wandersongandra/sgsseguranca',
        databaseUser: 'sgs_app',
      }),
    ).toEqual({ runtimeRole: null, auditAsAdmin: false });
    expect(() =>
      resolveSecurityPostureAuditOptions({
        strict: true,
        ci: 'true',
        githubActions: 'true',
        repository: 'wandersongandra/sgsseguranca',
        databaseUser: 'postgres',
      }),
    ).toThrow('must evaluate DATABASE_USER=sgs_app');
    expect(() =>
      resolveSecurityPostureAuditOptions({
        strict: true,
        ci: 'true',
        githubActions: 'true',
        repository: 'wandersongandra/sgsseguranca',
        databaseUser: 'sgs_app',
        requestedRuntimeRole: 'postgres',
      }),
    ).toThrow('must evaluate DATABASE_USER=sgs_app');
  });

  it('does not enable the admin audit outside this repository GitHub runner', () => {
    expect(
      isTrustedGithubCiAuditContext({
        ci: 'true',
        githubActions: 'false',
        repository: 'wandersongandra/sgsseguranca',
      }),
    ).toBe(false);
    expect(
      isTrustedGithubCiAuditContext({
        ci: 'true',
        githubActions: 'true',
        repository: 'other/repo',
      }),
    ).toBe(false);
  });

  it('rejects an admin connection outside the database identity contract', () => {
    expect(() =>
      assertAdminAuditConnectionContext({
        databaseConfig: { source: 'DATABASE_URL' },
        identity: {
          database: 'sst_test',
          current_user: 'neondb_owner',
          session_user: 'neondb_owner',
        },
        auditRole: { rolname: 'neondb_owner', rolsuper: true },
      }),
    ).toThrow('does not match the isolated CI database contract');
  });
});

describe('database security posture: SECURITY DEFINER contract', () => {
  const safeFunction = {
    identity: 'public.lookup_user(text)',
    owner: 'sgs_function_owner',
    owner_can_login: false,
    owner_superuser: false,
    owner_createdb: false,
    owner_createrole: false,
    owner_replication: false,
    owner_bypassrls: true,
    owner_schema_create: false,
    runtime_can_set_owner: false,
    config: 'search_path=pg_catalog, public, pg_temp',
    public_execute: false,
    admin_execute: false,
    other_execute_grants: false,
  };

  it('accepts only the hardened owner, search path, and executor contract', () => {
    expect(findUnsafeSecurityDefinerFunctions([safeFunction])).toEqual([]);
  });

  it('rejects unsafe ownership, role assumption, path, and execute grants', () => {
    expect(
      findUnsafeSecurityDefinerFunctions([
        {
          ...safeFunction,
          identity: 'public.login_bad(text)',
          owner: 'postgres',
        },
        {
          ...safeFunction,
          identity: 'public.login_role(text)',
          runtime_can_set_owner: true,
        },
        {
          ...safeFunction,
          identity: 'public.login_path(text)',
          config: 'search_path=public',
        },
        {
          ...safeFunction,
          identity: 'public.login_public(text)',
          public_execute: true,
        },
        {
          ...safeFunction,
          identity: 'public.login_admin(text)',
          admin_execute: true,
        },
        {
          ...safeFunction,
          identity: 'public.login_inherited(text)',
          other_execute_grants: true,
        },
      ]),
    ).toEqual([
      'public.login_admin(text)',
      'public.login_bad(text)',
      'public.login_inherited(text)',
      'public.login_path(text)',
      'public.login_public(text)',
      'public.login_role(text)',
    ]);
  });
});

const tenantPolicy = {
  cmd: 'ALL',
  permissive: 'PERMISSIVE',
  qual: '(company_id = current_company() OR is_super_admin())',
  with_check: '(company_id = current_company() OR is_super_admin())',
};

describe('database security posture policy coverage', () => {
  it('requires tenant scoped permissive policies for all CRUD commands', () => {
    expect(resolveTenantIsolationPolicyCoverage([tenantPolicy])).toEqual({
      select: true,
      insert: true,
      update: true,
      delete: true,
      complete: true,
    });
  });

  it('rejects incomplete command coverage and an unscoped permissive policy', () => {
    expect(
      resolveTenantIsolationPolicyCoverage([
        { ...tenantPolicy, cmd: 'SELECT', with_check: null },
      ]).complete,
    ).toBe(false);
    expect(
      resolveTenantIsolationPolicyCoverage([
        tenantPolicy,
        {
          cmd: 'ALL',
          permissive: 'PERMISSIVE',
          qual: 'true',
          with_check: 'true',
        },
      ]).complete,
    ).toBe(false);
  });

  it('rejects a directly user controlled super-admin GUC', () => {
    const unsafePolicy = {
      ...tenantPolicy,
      qual: "(company_id = current_company() OR current_setting('app.is_super_admin', true) = 'true')",
      with_check:
        "(company_id = current_company() OR current_setting('app.is_super_admin', true) = 'true')",
    };

    expect(resolveTenantIsolationPolicyCoverage([unsafePolicy]).complete).toBe(
      false,
    );
  });

  it('does not count policies unavailable to the connected runtime role', () => {
    expect(
      resolveTenantIsolationPolicyCoverage([
        { ...tenantPolicy, applies_to_current_user: false },
      ]).complete,
    ).toBe(false);
  });
});

describe('database security posture: restrictive-only tables', () => {
  it('flags a table whose only policies are RESTRICTIVE (inspections before 0429)', () => {
    expect(
      findRestrictiveOnlyTables([
        {
          table_name: 'inspections',
          policyname: 'site',
          cmd: 'ALL',
          permissive: 'RESTRICTIVE',
          qual: null,
          with_check: null,
        },
        {
          table_name: 'users',
          policyname: 'site',
          cmd: 'ALL',
          permissive: 'RESTRICTIVE',
          qual: null,
          with_check: null,
        },
        {
          table_name: 'users',
          policyname: 'tenant',
          cmd: 'ALL',
          permissive: 'PERMISSIVE',
          qual: null,
          with_check: null,
        },
      ]),
    ).toEqual(['inspections']);
  });

  it('accepts inspections after 0429 (restrictive site policy plus permissive tenant policy)', () => {
    expect(
      findRestrictiveOnlyTables([
        {
          table_name: 'inspections',
          policyname: 'site',
          cmd: 'ALL',
          permissive: 'RESTRICTIVE',
          qual: null,
          with_check: null,
        },
        {
          table_name: 'inspections',
          policyname: 'tenant',
          cmd: 'ALL',
          permissive: 'PERMISSIVE',
          qual: null,
          with_check: null,
        },
      ]),
    ).toEqual([]);
  });

  it('does not let admin-only permissive policies satisfy runtime policy coverage', () => {
    expect(
      findRestrictiveOnlyTables([
        {
          table_name: 'inspections',
          policyname: 'site',
          cmd: 'ALL',
          permissive: 'RESTRICTIVE',
          qual: "(is_super_admin() = true OR (company_id = current_company() AND (current_site_scope() = 'all' OR site_id = current_site_id())))",
          with_check:
            "(is_super_admin() = true OR (company_id = current_company() AND (current_site_scope() = 'all' OR site_id = current_site_id())))",
          applies_to_current_user: true,
        },
        {
          table_name: 'inspections',
          policyname: 'admin_only',
          cmd: 'ALL',
          permissive: 'PERMISSIVE',
          qual: null,
          with_check: null,
          applies_to_current_user: false,
        },
      ]),
    ).toEqual(['inspections']);
  });
});

describe('database security posture: global rows without super-admin gate', () => {
  // Texto como o pg_policies devolve as policies da 0176/0179.
  const leaking =
    "(((company_id)::text = (current_company())::text) OR (is_super_admin() = true) OR ((company_id IS NULL) AND ((module)::text = 'security'::text)))";
  const policy = (name: string, qual: string, extra: object = {}) => ({
    table_name: 'forensic_trail_events',
    policyname: name,
    cmd: 'ALL',
    permissive: 'PERMISSIVE',
    qual,
    with_check: qual,
    ...extra,
  });

  it('flags the forensic policies that exposed global security events', () => {
    expect(findUnscopedNullTenantPolicies([policy('old', leaking)])).toEqual([
      'forensic_trail_events.old',
    ]);
  });

  it('accepts the 0428 policy and a NULL branch gated by is_super_admin()', () => {
    expect(
      findUnscopedNullTenantPolicies([
        policy(
          'new',
          '((company_id = current_company()) OR (is_super_admin() = true))',
        ),
        policy(
          'admin_only',
          '((company_id = current_company()) OR ((company_id IS NULL) AND (is_super_admin() = true)))',
        ),
      ]),
    ).toEqual([]);
  });

  it('flags a NULL branch that only appears in WITH CHECK', () => {
    expect(
      findUnscopedNullTenantPolicies([
        policy('insert', '(company_id = current_company())', {
          with_check:
            '((company_id = current_company()) OR (company_id IS NULL))',
        }),
      ]),
    ).toEqual(['forensic_trail_events.insert']);
  });

  it('ignores policies that do not apply to the connected role', () => {
    expect(
      findUnscopedNullTenantPolicies([
        policy('owner_only', leaking, { applies_to_current_user: false }),
      ]),
    ).toEqual([]);
  });

  it('does not count admin-only permissive policies for the runtime role', () => {
    expect(
      findRestrictiveOnlyTables([
        {
          table_name: 'inspections',
          policyname: 'site',
          cmd: 'ALL',
          permissive: 'RESTRICTIVE',
          qual: "(is_super_admin() = true OR (company_id = current_company() AND (current_site_scope() = 'all' OR site_id = current_site_id())))",
          with_check:
            "(is_super_admin() = true OR (company_id = current_company() AND (current_site_scope() = 'all' OR site_id = current_site_id())))",
          applies_to_current_user: true,
        },
        {
          table_name: 'inspections',
          policyname: 'admin_only',
          cmd: 'ALL',
          permissive: 'PERMISSIVE',
          qual: null,
          with_check: null,
          applies_to_current_user: false,
        },
      ]),
    ).toEqual(['inspections']);
  });
});
