import { EnforcePtSameTenantRelations1709000000417 } from '../migrations/1709000000417-enforce-pt-same-tenant-relations';

describe('EnforcePtSameTenantRelations1709000000417', () => {
  it('aborts before schema changes when a PT reference is orphaned or cross-tenant', async () => {
    let preflightSql = '';
    const queryRunner = {
      query: jest.fn((statement: string) => {
        if (statement.includes('FROM pg_roles')) {
          return Promise.resolve([{ can_bypass_rls: true }]);
        }
        preflightSql = statement;
        return Promise.resolve([
          { relation_name: 'apr_id/site_id', invalid_count: '1' },
        ]);
      }),
    };
    const migration = new EnforcePtSameTenantRelations1709000000417();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0417 found orphaned or cross-tenant PT references (apr_id/site_id=1)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
    expect(preflightSql).toContain('related.site_id = pt.site_id');
  });

  it('adds tenant constraints and preserves nullable-reference delete actions', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ columns: ['id', 'company_id'] }])
        .mockResolvedValueOnce([{ columns: ['id', 'company_id'] }])
        .mockResolvedValueOnce([{ columns: ['id', 'company_id', 'site_id'] }])
        .mockImplementation((statement: string) => {
          if (statement.includes('FROM pg_constraint'))
            return Promise.resolve([]);
          return Promise.resolve(undefined);
        }),
    };
    const migration = new EnforcePtSameTenantRelations1709000000417();

    await migration.up(queryRunner as never);

    const statements = queryRunner.query.mock.calls.map(([statement]) =>
      String(statement),
    );
    const constraints = statements.filter((statement) =>
      statement.includes('ADD CONSTRAINT'),
    );
    expect(constraints).toHaveLength(8);
    expect(constraints[0]).toContain('FOREIGN KEY ("site_id", "company_id")');
    expect(constraints[1]).toContain(
      'FOREIGN KEY ("apr_id", "company_id", "site_id")',
    );
    expect(constraints[1]).toContain(
      'REFERENCES public."aprs" ("id", "company_id", "site_id")',
    );
    expect(constraints[2]).toContain('ON DELETE NO ACTION');
    expect(constraints[3]).toContain('ON DELETE SET NULL ("auditado_por_id")');
    expect(constraints[4]).toContain('ON DELETE SET NULL ("aprovado_por_id")');
    expect(constraints[5]).toContain('ON DELETE SET NULL ("reprovado_por_id")');
    expect(constraints[6]).toContain('ON DELETE SET NULL ("vigia_user_id")');
    expect(constraints[7]).toContain('ON DELETE SET NULL ("encerrado_por_id")');
    expect(
      statements.filter((statement) =>
        statement.includes('VALIDATE CONSTRAINT'),
      ),
    ).toHaveLength(8);
  });

  it('requires an RLS-bypassing migration role for the preflight', async () => {
    const queryRunner = {
      query: jest.fn().mockResolvedValue([{ can_bypass_rls: false }]),
    };
    const migration = new EnforcePtSameTenantRelations1709000000417();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0417 requires a migration role with BYPASSRLS or superuser access',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });

  it('fails closed when an APR triple-key index is missing or invalid', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ columns: ['id', 'company_id'] }])
        .mockResolvedValueOnce([{ columns: ['id', 'company_id'] }])
        .mockResolvedValueOnce([]),
    };
    const migration = new EnforcePtSameTenantRelations1709000000417();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0417 requires a valid unique index on aprs(id, company_id, site_id)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(6);
  });
});
