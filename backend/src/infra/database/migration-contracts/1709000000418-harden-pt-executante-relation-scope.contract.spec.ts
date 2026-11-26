import { HardenPtExecutanteRelationScope1709000000418 } from '../migrations/1709000000418-harden-pt-executante-relation-scope';

describe('HardenPtExecutanteRelationScope1709000000418', () => {
  it('aborts before policy changes when executante links are orphaned or cross-tenant', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '2' }]),
    };
    const migration = new HardenPtExecutanteRelationScope1709000000418();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0418 found 2 orphaned or cross-tenant PT executante links',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
  });

  it('requires complete RLS and adds a restrictive tenant check for PT and user', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '0' }])
        .mockResolvedValueOnce([
          {
            rls_enabled: true,
            rls_forced: true,
            has_permissive_policy: true,
          },
        ])
        .mockResolvedValue(undefined),
    };
    const migration = new HardenPtExecutanteRelationScope1709000000418();

    await migration.up(queryRunner as never);

    const statements = queryRunner.query.mock.calls.map(([statement]) =>
      String(statement),
    );
    const policy = statements.find((statement) =>
      statement.includes('CREATE POLICY'),
    );
    expect(policy).toContain('AS RESTRICTIVE FOR ALL');
    expect(policy).toContain('parent.company_id = current_company()');
    expect(policy).toContain('related.company_id = current_company()');
    expect(policy).toContain('USING (');
    expect(policy).toContain('WITH CHECK (');
  });

  it('requires an RLS-bypassing migration role for the preflight', async () => {
    const queryRunner = {
      query: jest.fn().mockResolvedValue([{ can_bypass_rls: false }]),
    };
    const migration = new HardenPtExecutanteRelationScope1709000000418();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0418 requires a migration role with BYPASSRLS or superuser access',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });

  it('fails closed if forced RLS or a permissive base policy is missing', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '0' }])
        .mockResolvedValueOnce([
          {
            rls_enabled: true,
            rls_forced: false,
            has_permissive_policy: true,
          },
        ]),
    };
    const migration = new HardenPtExecutanteRelationScope1709000000418();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0418 requires enabled and forced RLS plus an existing permissive policy',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(3);
  });
});
