import { resolveTenantIsolationPolicyCoverage } from '../../../scripts/database-security-posture-check.js';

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
