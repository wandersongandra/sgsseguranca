import { EnforceAprSiteSameTenant1709000000414 } from '../migrations/1709000000414-enforce-apr-site-same-tenant';

describe('EnforceAprSiteSameTenant1709000000414', () => {
  it('aborts before schema changes when APR site references are orphaned or cross-tenant', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '1' }]),
    };
    const migration = new EnforceAprSiteSameTenant1709000000414();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0414 found 1 APR rows with orphaned or cross-tenant site_id',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
  });

  it('requires the 0409 composite site key and adds a validated same-tenant FK', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '0' }])
        .mockResolvedValueOnce([{ columns: ['id', 'company_id'] }])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ columns: ['site_id', 'company_id'] }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined),
    };
    const migration = new EnforceAprSiteSameTenant1709000000414();

    await migration.up(queryRunner as never);

    const statements = queryRunner.query.mock.calls.map(([statement]) =>
      String(statement),
    );
    expect(statements[1]).toContain('site.company_id = apr.company_id');
    expect(statements[3]).toContain('CREATE INDEX CONCURRENTLY');
    expect(statements[4]).toContain('IDX_aprs_site_company_tenant');
    expect(statements[6]).toContain('FOREIGN KEY (site_id, company_id)');
    expect(statements[6]).toContain('NOT VALID');
    expect(statements[7]).toContain('VALIDATE CONSTRAINT');
  });

  it('fails closed when the composite site target key is absent or wrong', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '0' }])
        .mockResolvedValueOnce([{ columns: ['id'] }]),
    };
    const migration = new EnforceAprSiteSameTenant1709000000414();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0414 requires a valid unique index on sites(id, company_id)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(3);
  });

  it('fails closed when the APR supporting index is invalid or has different columns', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '0' }])
        .mockResolvedValueOnce([{ columns: ['id', 'company_id'] }])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ columns: ['site_id'] }]),
    };
    const migration = new EnforceAprSiteSameTenant1709000000414();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0414 requires a valid non-partial index on aprs(site_id, company_id)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(5);
  });

  it('rejects a preexisting same-name constraint with a different definition', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '0' }])
        .mockResolvedValueOnce([{ columns: ['id', 'company_id'] }])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ columns: ['site_id', 'company_id'] }])
        .mockResolvedValueOnce([
          { definition: 'FOREIGN KEY (site_id) REFERENCES sites(id)' },
        ]),
    };
    const migration = new EnforceAprSiteSameTenant1709000000414();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0414 found FK_aprs_tenant_site with an unexpected definition',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(6);
  });

  it('does not run the row preflight under an RLS-limited migration role', async () => {
    const queryRunner = {
      query: jest.fn().mockResolvedValue([{ can_bypass_rls: false }]),
    };
    const migration = new EnforceAprSiteSameTenant1709000000414();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0414 requires a migration role with BYPASSRLS or superuser access',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });
});
