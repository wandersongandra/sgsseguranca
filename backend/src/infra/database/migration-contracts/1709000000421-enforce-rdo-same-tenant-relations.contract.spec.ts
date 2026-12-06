import { EnforceRdoSameTenantRelations1709000000421 } from '../migrations/1709000000421-enforce-rdo-same-tenant-relations';

describe('EnforceRdoSameTenantRelations1709000000421', () => {
  it('aborts before schema changes when RDO references are cross-tenant', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([
          { relation_name: 'responsavel_id', invalid_count: '1' },
        ]),
    };
    const migration = new EnforceRdoSameTenantRelations1709000000421();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0421 found orphaned or cross-tenant RDO references (responsavel_id=1)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
  });

  it('adds nullable same-tenant relations without changing delete behavior', async () => {
    const queryRunner = {
      query: jest.fn().mockImplementation((statement: string) => {
        if (statement.includes('FROM pg_roles'))
          return Promise.resolve([{ can_bypass_rls: true }]);
        if (statement.includes('FROM pg_index'))
          return Promise.resolve([{ columns: ['id', 'company_id'] }]);
        if (statement.includes('FROM pg_constraint'))
          return Promise.resolve([]);
        return Promise.resolve([]);
      }),
    };
    const migration = new EnforceRdoSameTenantRelations1709000000421();

    await migration.up(queryRunner as never);

    const statements = queryRunner.query.mock.calls.map(([statement]) =>
      String(statement),
    );
    const constraints = statements.filter((statement) =>
      statement.includes('ADD CONSTRAINT'),
    );
    expect(constraints).toHaveLength(2);
    expect(constraints[0]).toContain('FOREIGN KEY ("site_id", "company_id")');
    expect(constraints[0]).toContain(
      'REFERENCES public."sites" ("id", "company_id")',
    );
    expect(constraints[1]).toContain(
      'FOREIGN KEY ("responsavel_id", "company_id")',
    );
    expect(
      constraints.every((statement) =>
        statement.includes('ON DELETE NO ACTION'),
      ),
    ).toBe(true);
    expect(
      statements.filter((statement) =>
        statement.includes('VALIDATE CONSTRAINT'),
      ),
    ).toHaveLength(2);
  });

  it('requires an RLS-bypassing role and the expected target indexes', async () => {
    const noBypassRunner = {
      query: jest.fn().mockResolvedValue([{ can_bypass_rls: false }]),
    };
    const migration = new EnforceRdoSameTenantRelations1709000000421();
    await expect(migration.up(noBypassRunner as never)).rejects.toThrow(
      '0421 requires a migration role with BYPASSRLS or superuser access',
    );

    const missingIndexRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]),
    };
    await expect(migration.up(missingIndexRunner as never)).rejects.toThrow(
      '0421 requires a valid unique index on sites(id, company_id)',
    );
  });
});
