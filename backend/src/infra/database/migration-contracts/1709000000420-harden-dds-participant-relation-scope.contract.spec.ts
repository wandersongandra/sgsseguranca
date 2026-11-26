import { HardenDdsParticipantRelationScope1709000000420 } from '../migrations/1709000000420-harden-dds-participant-relation-scope';

describe('HardenDdsParticipantRelationScope1709000000420', () => {
  it('aborts before policy changes when participant links are orphaned or cross-tenant', async () => {
    const queryRunner = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ can_bypass_rls: true }])
        .mockResolvedValueOnce([{ invalid_count: '3' }]),
    };
    const migration = new HardenDdsParticipantRelationScope1709000000420();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0420 found 3 orphaned or cross-tenant DDS participant links',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
  });

  it('requires a privileged preflight and adds checks for DDS and participant tenant', async () => {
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
    const migration = new HardenDdsParticipantRelationScope1709000000420();

    await migration.up(queryRunner as never);

    const policy = queryRunner.query.mock.calls
      .map(([statement]) => String(statement))
      .find((statement) => statement.includes('CREATE POLICY'));
    expect(policy).toContain('AS RESTRICTIVE FOR ALL');
    expect(policy).toContain('parent.company_id = current_company()');
    expect(policy).toContain('related.company_id = current_company()');
    expect(policy).toContain('USING (');
    expect(policy).toContain('WITH CHECK (');
  });

  it('fails closed when forced RLS or the permissive base policy is missing', async () => {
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
    const migration = new HardenDdsParticipantRelationScope1709000000420();

    await expect(migration.up(queryRunner as never)).rejects.toThrow(
      '0420 requires enabled and forced RLS plus an existing permissive policy',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(3);
  });
});
