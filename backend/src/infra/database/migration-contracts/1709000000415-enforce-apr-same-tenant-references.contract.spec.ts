import { EnforceAprSameTenantReferences1709000000415 } from '../migrations/1709000000415-enforce-apr-same-tenant-references';

describe('EnforceAprSameTenantReferences1709000000415', () => {
  it('stops before schema changes when any user or parent APR reference crosses tenants', async () => {
    let preflightSql = '';
    const queryRunner = {
      query: jest.fn((statement: string) => {
        if (statement.includes('FROM pg_roles')) {
          return Promise.resolve([{ can_bypass_rls: true }]);
        }
        preflightSql = statement;
        return Promise.resolve([
          { relation_name: 'aprovado_por_id', invalid_count: '2' },
        ]);
      }),
    };
    const migration = new EnforceAprSameTenantReferences1709000000415();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0415 found orphaned or cross-tenant APR references (aprovado_por_id=2)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
    expect(preflightSql).toContain('parent.company_id = apr.company_id');
  });

  it('adds same-tenant constraints while preserving each reference delete action', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ columns: ['id', 'company_id'] }])
        .mockResolvedValueOnce([{ columns: ['id', 'company_id'] }])
        .mockImplementation((statement: string) => {
          if (String(statement).includes('FROM pg_constraint')) {
            return Promise.resolve([]);
          }
          return Promise.resolve(undefined);
        }),
    };
    const migration = new EnforceAprSameTenantReferences1709000000415();

    await migration.up(queryRunner as never);

    const statements = queryRunner.query.mock.calls.map(([statement]) =>
      String(statement),
    );
    const foreignKeys = statements.filter((statement) =>
      statement.includes('ADD CONSTRAINT'),
    );
    expect(foreignKeys).toHaveLength(5);
    expect(foreignKeys[0]).toContain('ON DELETE NO ACTION');
    expect(foreignKeys[1]).toContain('ON DELETE SET NULL ("auditado_por_id")');
    expect(foreignKeys[2]).toContain('ON DELETE SET NULL ("aprovado_por_id")');
    expect(foreignKeys[3]).toContain('ON DELETE SET NULL ("reprovado_por_id")');
    expect(foreignKeys[4]).toContain('ON DELETE SET NULL ("parent_apr_id")');
    expect(
      foreignKeys.every((statement) => statement.includes('NOT VALID')),
    ).toBe(true);
    expect(
      statements.filter((statement) =>
        statement.includes('VALIDATE CONSTRAINT'),
      ),
    ).toHaveLength(5);
  });

  it('fails closed if a required composite user index is missing or invalid', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([]),
    };
    const migration = new EnforceAprSameTenantReferences1709000000415();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0415 requires a valid unique index on users(id, company_id)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(4);
  });

  it('does not run the row preflight under an RLS-limited migration role', async () => {
    const queryRunner = {
      query: jest.fn().mockResolvedValue([{ can_bypass_rls: false }]),
    };
    const migration = new EnforceAprSameTenantReferences1709000000415();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0415 requires a migration role with BYPASSRLS or superuser access',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });
});
