import { QueryRunner } from 'typeorm';
import { RevokeRuntimeMaterializedViewAccess1709000000407 } from '../migrations/1709000000407-revoke-runtime-materialized-view-access';
import { EncryptCatAndAiNarratives1709000000408 } from '../migrations/1709000000408-encrypt-cat-and-ai-narratives';
import { EnforceCatSameTenantRelations1709000000409 } from '../migrations/1709000000409-enforce-cat-same-tenant-relations';

describe('0407 materialized view privilege hardening', () => {
  it('revokes PUBLIC access even when the admin role is absent', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ current_user: 'migration_owner' }])
      .mockResolvedValueOnce([
        {
          name: 'company_dashboard_metrics',
          relkind: 'm',
          owner: 'migration_owner',
        },
        {
          name: 'apr_risk_rankings',
          relkind: 'm',
          owner: 'migration_owner',
        },
      ]);
    const queryRunner = { query } as unknown as QueryRunner;

    await new RevokeRuntimeMaterializedViewAccess1709000000407().up(
      queryRunner,
    );

    expect(query).toHaveBeenCalledWith(
      'REVOKE ALL PRIVILEGES ON TABLE public."company_dashboard_metrics" FROM PUBLIC',
    );
    expect(query).toHaveBeenCalledWith(
      'REVOKE ALL PRIVILEGES ON TABLE public."apr_risk_rankings" FROM PUBLIC',
    );
    expect(
      query.mock.calls.some(([statement]) =>
        String(statement).includes(
          'REVOKE ALL PRIVILEGES ON TABLE public."company_dashboard_metrics" FROM sgs_app',
        ),
      ),
    ).toBe(true);
  });
});

describe('0408 narrative encryption rollout gate', () => {
  it('does not touch database rows until encrypted-column writers are enabled', async () => {
    const prior = process.env.FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED;
    delete process.env.FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED;
    const query = jest.fn();

    try {
      await expect(
        new EncryptCatAndAiNarratives1709000000408().up({
          query,
        } as unknown as QueryRunner),
      ).rejects.toThrow('FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED=true');
      expect(query).not.toHaveBeenCalled();
    } finally {
      if (prior === undefined) {
        delete process.env.FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED;
      } else {
        process.env.FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED = prior;
      }
    }
  });

  it('excludes JSONB null values from the encryption backfill', async () => {
    const previousEnvironment = { ...process.env };
    process.env = {
      ...previousEnvironment,
      FIELD_ENCRYPTION_ENABLED: 'true',
      FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED: 'true',
      FIELD_ENCRYPTION_KEY:
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      FIELD_ENCRYPTION_HASH_KEY: '0408-contract-test-hash-key',
      NODE_ENV: 'test',
    };
    const query = jest
      .fn()
      .mockImplementation((statement: unknown) =>
        Promise.resolve(
          typeof statement === 'string' && statement.includes('AS remaining')
            ? [{ remaining: '0' }]
            : [],
        ),
      );

    try {
      await new EncryptCatAndAiNarratives1709000000408().up({
        query,
      } as unknown as QueryRunner);

      const selectionSql = query.mock.calls
        .map(([statement]) => String(statement))
        .find((statement) => statement.includes('SELECT id, "question"'));
      expect(selectionSql).toContain('jsonb_typeof("response") <> \'null\'');
    } finally {
      process.env = previousEnvironment;
    }
  });
});

describe('0409 same-tenant CAT relation constraints', () => {
  it('blocks index and constraint changes when legacy cross-tenant references exist', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ invalid_count: '2' }]);

    await expect(
      new EnforceCatSameTenantRelations1709000000409().up({
        query,
      } as unknown as QueryRunner),
    ).rejects.toThrow('cross-tenant site_id');
    expect(query).toHaveBeenCalledTimes(1);
  });
});
