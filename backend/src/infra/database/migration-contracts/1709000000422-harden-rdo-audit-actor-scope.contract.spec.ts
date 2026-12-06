import { HardenRdoAuditActorScope1709000000422 } from '../migrations/1709000000422-harden-rdo-audit-actor-scope';

describe('HardenRdoAuditActorScope1709000000422', () => {
  it('aborts before policy changes when audit references are orphaned', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '2' }]),
    };
    const migration = new HardenRdoAuditActorScope1709000000422();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0422 found 2 orphaned RDO audit references',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
  });

  it('checks parent tenant for reads and actor tenant for writes, with superadmin support', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '0' }])
        .mockResolvedValueOnce([
          {
            rls_enabled: true,
            rls_forced: true,
            has_select_policy: true,
            has_insert_policy: true,
          },
        ])
        .mockResolvedValue(undefined),
    };
    const migration = new HardenRdoAuditActorScope1709000000422();

    await migration.up(queryRunner as never);

    const policy = queryRunner.query.mock.calls
      .map(([statement]) => String(statement))
      .find((statement) => statement.includes('CREATE POLICY'));
    expect(policy).toContain('AS RESTRICTIVE FOR ALL');
    expect(policy).toContain('parent.company_id = current_company()');
    expect(policy).toContain('actor.company_id = parent.company_id');
    expect(policy).toContain('OR is_super_admin() = true');
    expect(policy).toContain('USING (');
    expect(policy).toContain('WITH CHECK (');
  });

  it('fails closed if RLS is not forced or base read/write policies are missing', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '0' }])
        .mockResolvedValueOnce([
          {
            rls_enabled: true,
            rls_forced: true,
            has_select_policy: true,
            has_insert_policy: false,
          },
        ]),
    };
    const migration = new HardenRdoAuditActorScope1709000000422();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0422 requires enabled and forced RLS plus permissive SELECT and INSERT policies',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(3);
  });
});
