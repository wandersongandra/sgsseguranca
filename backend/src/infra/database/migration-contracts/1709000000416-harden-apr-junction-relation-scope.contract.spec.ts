import { HardenAprJunctionRelationScope1709000000416 } from '../migrations/1709000000416-harden-apr-junction-relation-scope';

const APR_JUNCTIONS = [
  ['apr_activities', 'activities'],
  ['apr_participants', 'users'],
  ['apr_risks', 'risks'],
  ['apr_epis', 'epis'],
  ['apr_tools', 'tools'],
  ['apr_machines', 'machines'],
] as const;

describe('HardenAprJunctionRelationScope1709000000416', () => {
  it('stops before policy changes when junction rows are orphaned or cross-tenant', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValue([
          { relation_name: 'apr_participants', invalid_count: '1' },
        ]),
    };
    const migration = new HardenAprJunctionRelationScope1709000000416();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0416 found orphaned or cross-tenant APR junction references (apr_participants=1)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
  });

  it('requires existing forced RLS and adds restrictive target-tenant checks to every APR junction', async () => {
    const rlsStates = APR_JUNCTIONS.map(([table]) => ({
      table_name: table,
      rls_enabled: true,
      rls_forced: true,
      has_permissive_policy: true,
    }));
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(rlsStates)
        .mockResolvedValue(undefined),
    };
    const migration = new HardenAprJunctionRelationScope1709000000416();

    await migration.up(queryRunner as never);

    const statements = queryRunner.query.mock.calls.map(([statement]) =>
      String(statement),
    );
    const policies = statements.filter((statement) =>
      statement.includes('CREATE POLICY'),
    );
    expect(policies).toHaveLength(APR_JUNCTIONS.length);
    for (const [table, target] of APR_JUNCTIONS) {
      const policy = policies.find((statement) =>
        statement.includes(`ON public."${table}"`),
      );
      expect(policy).toContain(`FROM public."${target}" related`);
      expect(policy).toContain('related.company_id = current_company()');
      expect(policy).toContain('AS RESTRICTIVE FOR ALL');
      expect(policy).toContain('USING (');
      expect(policy).toContain('WITH CHECK (');
    }
  });

  it('fails closed if any junction lacks enabled and forced RLS or its permissive base policy', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            table_name: 'apr_activities',
            rls_enabled: true,
            rls_forced: false,
            has_permissive_policy: true,
          },
        ]),
    };
    const migration = new HardenAprJunctionRelationScope1709000000416();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0416 requires enabled and forced RLS plus an existing permissive policy on apr_activities',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(3);
  });

  it('does not run the row preflight under an RLS-limited migration role', async () => {
    const queryRunner = {
      query: jest.fn().mockResolvedValue([{ can_bypass_rls: false }]),
    };
    const migration = new HardenAprJunctionRelationScope1709000000416();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0416 requires a migration role with BYPASSRLS or superuser access',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });
});
