import { EnforceDdsSameTenantRelations1709000000419 } from '../migrations/1709000000419-enforce-dds-same-tenant-relations';

describe('EnforceDdsSameTenantRelations1709000000419', () => {
  it('aborts before schema changes when DDS references are orphaned or cross-tenant', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([
          { relation_name: 'FK_dds_tenant_site', invalid_count: '1' },
        ]),
    };
    const migration = new EnforceDdsSameTenantRelations1709000000419();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0419 found orphaned or cross-tenant DDS references (FK_dds_tenant_site=1)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
  });

  it('adds same-tenant constraints and preserves nullable delete actions', async () => {
    const queryRunner = {
      query: jest.fn().mockImplementation((statement: string) => {
        if (statement.includes('FROM pg_roles'))
          return Promise.resolve([{ can_bypass_rls: true }]);
        if (statement.includes('FROM pg_constraint'))
          return Promise.resolve([]);
        if (statement.includes('FROM pg_index'))
          return Promise.resolve([{ columns: ['id', 'company_id'] }]);
        return Promise.resolve([]);
      }),
    };
    const migration = new EnforceDdsSameTenantRelations1709000000419();

    await migration.up(queryRunner as never);

    const statements = queryRunner.query.mock.calls.map(([statement]) =>
      String(statement),
    );
    const constraints = statements.filter((statement) =>
      statement.includes('ADD CONSTRAINT'),
    );
    expect(constraints).toHaveLength(11);
    expect(constraints[0]).toContain('FOREIGN KEY ("site_id", "company_id")');
    expect(constraints[0]).toContain(
      'REFERENCES public."sites" ("id", "company_id")',
    );
    expect(constraints[2]).toContain('ON DELETE SET NULL ("auditado_por_id")');
    expect(constraints[4]).toContain('ON DELETE CASCADE');
    expect(constraints[8]).toContain('ON DELETE RESTRICT');
    expect(constraints[10]).toContain(
      'ON DELETE SET NULL ("signed_signature_id")',
    );
    expect(
      statements.filter((statement) =>
        statement.includes('VALIDATE CONSTRAINT'),
      ),
    ).toHaveLength(11);
  });

  it('treats existing CASCADE and RESTRICT constraints as matching definitions', async () => {
    const queryRunner = {
      query: jest.fn().mockImplementation((statement: string) => {
        if (statement.includes('FROM pg_roles'))
          return Promise.resolve([{ can_bypass_rls: true }]);
        if (statement.includes('FROM pg_index'))
          return Promise.resolve([{ columns: ['id', 'company_id'] }]);
        if (statement.includes('FROM pg_constraint'))
          return Promise.resolve([
            { definition_matches: true, is_validated: true },
          ]);
        return Promise.resolve([]);
      }),
    };
    const migration = new EnforceDdsSameTenantRelations1709000000419();

    await migration.up(queryRunner as never);

    const constraintChecks = queryRunner.query.mock.calls.filter(
      ([statement]) => String(statement).includes('FROM pg_constraint'),
    );
    const matcherSql = String((constraintChecks[0] as unknown[])[0]);
    expect(matcherSql).toContain("$5 IN ('a', 'c', 'r')");
    expect(matcherSql).toContain('c.confdelsetcols IS NULL');
    const deleteActionCodes = constraintChecks.map(
      ([, parameters]) => (parameters as unknown[])[4],
    );
    expect(deleteActionCodes).toContain('c');
    expect(deleteActionCodes).toContain('r');
    expect(
      queryRunner.query.mock.calls.some(([statement]) =>
        String(statement).includes('ADD CONSTRAINT'),
      ),
    ).toBe(false);
  });

  it('keeps the composite target indexes when rolling back constraints', async () => {
    const queryRunner = { query: jest.fn().mockResolvedValue(undefined) };
    const migration = new EnforceDdsSameTenantRelations1709000000419();

    await migration.down(queryRunner as never);

    expect(
      queryRunner.query.mock.calls.some(([statement]) =>
        String(statement).includes('DROP INDEX'),
      ),
    ).toBe(false);
  });

  it('requires an RLS-bypassing migration role for its preflight', async () => {
    const queryRunner = {
      query: jest.fn().mockResolvedValue([{ can_bypass_rls: false }]),
    };
    const migration = new EnforceDdsSameTenantRelations1709000000419();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0419 requires a migration role with BYPASSRLS or superuser access',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });
});
