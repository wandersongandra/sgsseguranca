import {
  getPolicyCommandCoverage,
  hasCompletePolicyCoverage,
  getUnprotectedRuntimeObjectIssues,
  isRoleGatedSuperAdminSource,
  verifyTenantRls,
} from '../../../scripts/verify-tenant-rls.js';
import type { TenantRlsQueryClient } from '../../../scripts/verify-tenant-rls.js';

const tenantPolicy = {
  cmd: 'ALL',
  permissive: 'PERMISSIVE',
  qual: '(company_id = current_company() OR is_super_admin())',
  with_check: '(company_id = current_company() OR is_super_admin())',
};

function createTenantVerifierClient(input: {
  canSelect: boolean;
  policies: Array<Record<string, unknown>>;
}) {
  const query: jest.MockedFunction<TenantRlsQueryClient['query']> = jest.fn(
    (sql: string): Promise<{ rows: Record<string, unknown>[] }> => {
      if (sql.includes("to_regprocedure('public.is_super_admin()')")) {
        return Promise.resolve({
          rows: [
            {
              source: `IF NOT pg_has_role(current_user, 'sgs_rls_bypass', 'MEMBER') THEN RETURN false; END IF; RETURN current_setting('app.is_super_admin', true);`,
            },
          ],
        });
      }
      if (sql.includes('information_schema.columns')) {
        return Promise.resolve({
          rows: [{ table_name: 'aprs', tenant_columns: ['company_id'] }],
        });
      }
      if (sql.includes('relrowsecurity')) {
        return Promise.resolve({
          rows: [
            {
              relrowsecurity: true,
              relforcerowsecurity: true,
              runtime_can_select: input.canSelect,
              runtime_can_insert: false,
              runtime_can_update: false,
              runtime_can_delete: false,
            },
          ],
        });
      }
      if (sql.includes('FROM pg_policies p')) {
        return Promise.resolve({ rows: input.policies });
      }
      if (sql.includes('pg_extension')) {
        return Promise.resolve({ rows: [{ enabled: false }] });
      }
      if (sql.includes("c.relkind IN ('m', 'v')")) {
        return Promise.resolve({ rows: [] });
      }
      return Promise.reject(new Error(`Unexpected verification query: ${sql}`));
    },
  );

  return { client: { query }, query };
}

describe('verify-tenant-rls policy coverage', () => {
  it('requires scoped permissive coverage for every CRUD command', () => {
    const coverage = getPolicyCommandCoverage([tenantPolicy], ['company_id']);

    expect(
      coverage.map(({ command, hasCoverage }) => [command, hasCoverage]),
    ).toEqual([
      ['SELECT', true],
      ['INSERT', true],
      ['UPDATE', true],
      ['DELETE', true],
    ]);
  });

  it('does not approve a table with only a SELECT policy', () => {
    const coverage = getPolicyCommandCoverage(
      [{ ...tenantPolicy, cmd: 'SELECT', with_check: null }],
      ['company_id'],
    );

    expect(coverage.some(({ hasCoverage }) => !hasCoverage)).toBe(true);
    expect(hasCompletePolicyCoverage(coverage)).toBe(false);
  });

  it('ignores policies unavailable to the current runtime role', () => {
    const coverage = getPolicyCommandCoverage(
      [
        { ...tenantPolicy, applies_to_current_user: false },
        { ...tenantPolicy, cmd: 'SELECT' },
      ],
      ['company_id'],
    );

    expect(coverage[0].hasCoverage).toBe(true);
    expect(coverage.slice(1).every(({ hasCoverage }) => !hasCoverage)).toBe(
      true,
    );
    expect(hasCompletePolicyCoverage(coverage)).toBe(false);
  });

  it('requires SELECT, INSERT, UPDATE and DELETE coverage to pass', () => {
    expect(
      hasCompletePolicyCoverage([
        { hasCoverage: true },
        { hasCoverage: true },
        { hasCoverage: true },
        { hasCoverage: true },
      ]),
    ).toBe(true);
    expect(hasCompletePolicyCoverage([])).toBe(false);
  });

  it('checks only commands the runtime role can execute', () => {
    const coverage = getPolicyCommandCoverage(
      [{ ...tenantPolicy, cmd: 'SELECT' }],
      ['company_id'],
      ['SELECT'],
    );

    expect(coverage).toHaveLength(1);
    expect(hasCompletePolicyCoverage(coverage)).toBe(true);
  });

  it('rejects an additional permissive policy that widens access', () => {
    const coverage = getPolicyCommandCoverage(
      [
        tenantPolicy,
        {
          cmd: 'ALL',
          permissive: 'PERMISSIVE',
          qual: 'true',
          with_check: 'true',
        },
      ],
      ['company_id'],
    );

    expect(coverage.every(({ hasCoverage }) => !hasCoverage)).toBe(true);
  });

  it('rejects a user-controlled super-admin GUC in a tenant policy', () => {
    const coverage = getPolicyCommandCoverage(
      [
        {
          ...tenantPolicy,
          qual: "(company_id = current_company() OR current_setting('app.is_super_admin', true) = 'true')",
          with_check:
            "(company_id = current_company() OR current_setting('app.is_super_admin', true) = 'true')",
        },
      ],
      ['company_id'],
    );

    expect(coverage.every(({ hasCoverage }) => !hasCoverage)).toBe(true);
  });

  it('flags tenant-scoped views unless they run with caller privileges', () => {
    const view = {
      object_name: 'public_aprs',
      object_kind: 'view',
      tenant_columns: ['company_id'],
      runtime_can_select: true,
      security_invoker: false,
    };

    expect(getUnprotectedRuntimeObjectIssues(view)).toContain(
      'Role runtime pode consultar view tenant-scoped com privilégios do owner',
    );
    expect(
      getUnprotectedRuntimeObjectIssues({ ...view, security_invoker: true }),
    ).toEqual([]);
  });

  it('requires role denial before the function reads the administrative GUC', () => {
    expect(
      isRoleGatedSuperAdminSource(`
        IF NOT pg_has_role(current_user, 'sgs_rls_bypass', 'MEMBER') THEN
          RETURN false;
        END IF;
        RETURN current_setting('app.is_super_admin', true)::boolean;
      `),
    ).toBe(true);
    expect(
      isRoleGatedSuperAdminSource(`
        RETURN current_setting('app.is_super_admin', true)::boolean;
        IF NOT pg_has_role(current_user, 'sgs_rls_bypass', 'MEMBER') THEN
          RETURN false;
        END IF;
      `),
    ).toBe(false);
  });

  it('does not pass with empty coverage and fails a requested missing table', async () => {
    const queryClient = {
      query: jest.fn(
        (sql: string): Promise<{ rows: Record<string, unknown>[] }> => {
          if (sql.includes("to_regprocedure('public.is_super_admin()')")) {
            return Promise.resolve({
              rows: [
                {
                  source: `IF NOT pg_has_role(current_user, 'sgs_rls_bypass', 'MEMBER') THEN RETURN false; END IF; RETURN current_setting('app.is_super_admin', true);`,
                },
              ],
            });
          }
          if (sql.includes('pg_extension')) {
            return Promise.resolve({ rows: [{ enabled: false }] });
          }
          if (
            sql.includes('information_schema.tables') ||
            sql.includes('information_schema.columns') ||
            sql.includes("c.relkind IN ('m', 'v')")
          ) {
            return Promise.resolve({ rows: [] });
          }
          throw new Error(`Unexpected verification query: ${sql}`);
        },
      ),
    };

    const emptyReport = await verifyTenantRls({ client: queryClient });
    expect(emptyReport.status).toBe('incomplete');
    expect(emptyReport.checkedTablesCount).toBe(0);

    const missingTableReport = await verifyTenantRls({
      client: queryClient,
      tables: ['missing_table'],
    });
    expect(missingTableReport.status).toBe('fail');
    expect(missingTableReport.failures).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tableName: 'missing_table',
          issues: ['Tabela solicitada não existe'],
        }),
      ]),
    );
  });

  it('evaluates only applicable policies for operations granted to runtime', async () => {
    const client = createTenantVerifierClient({
      canSelect: true,
      policies: [
        {
          ...tenantPolicy,
          cmd: 'SELECT',
          with_check: null,
          applies_to_current_user: true,
        },
        {
          cmd: 'ALL',
          permissive: 'PERMISSIVE',
          qual: 'true',
          with_check: 'true',
          applies_to_current_user: false,
        },
      ],
    });

    const report = await verifyTenantRls({
      client: client.client,
    });

    expect(report.status).toBe('pass');
    expect(report.checkedTablesCount).toBe(1);
    expect(String(client.query.mock.calls[2][0])).toContain(
      'has_any_column_privilege',
    );
    expect(String(client.query.mock.calls[3][0])).toContain('pg_has_role');
  });

  it('fails when the only tenant policy does not apply to the runtime role', async () => {
    const client = createTenantVerifierClient({
      canSelect: true,
      policies: [{ ...tenantPolicy, applies_to_current_user: false }],
    });

    const report = await verifyTenantRls({
      client: client.client,
    });

    expect(report.status).toBe('fail');
    expect(report.failures[0].issues).toContain(
      'Cobertura RLS tenant-aware incompleta para SELECT, INSERT, UPDATE e DELETE',
    );
  });

  it('accepts default deny when the runtime role has no table privileges', async () => {
    const client = createTenantVerifierClient({
      canSelect: false,
      policies: [],
    });

    const report = await verifyTenantRls({
      client: client.client,
    });

    expect(report.status).toBe('pass');
    expect(report.failures).toEqual([]);
  });
});
