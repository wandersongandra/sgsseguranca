import { createRequire } from 'node:module';

const migrationPolicyRequire = createRequire(__filename);
const {
  PRODUCTION_DEFERRED_MIGRATION_IDS,
  hasDeferredProductionLineage,
  resolveDeferredMigrationIds,
} = migrationPolicyRequire(
  '../../../scripts/migration-deferral-policy.cjs',
) as {
  PRODUCTION_DEFERRED_MIGRATION_IDS: readonly string[];
  hasDeferredProductionLineage: (timestamps: unknown[]) => boolean;
  resolveDeferredMigrationIds: (
    env: NodeJS.ProcessEnv,
    options?: { mandatoryDeferral?: boolean },
  ) => string[];
};

describe('migration deferral policy', () => {
  it('adia o lote obrigatório em produção por padrão', () => {
    expect(resolveDeferredMigrationIds({ NODE_ENV: 'production' })).toEqual([
      ...PRODUCTION_DEFERRED_MIGRATION_IDS,
    ]);
    expect(resolveDeferredMigrationIds({ NODE_ENV: 'test' })).toEqual([]);
  });

  it('desliga só o lote obrigatório e mantém os IDs configurados', () => {
    expect(
      resolveDeferredMigrationIds(
        { NODE_ENV: 'production', MIGRATION_DEFERRED_IDS: '1709000000500' },
        { mandatoryDeferral: false },
      ),
    ).toEqual(['1709000000500']);
  });

  it('reconhece a linhagem legada de produção, sem a 0086 e com migrations depois de 0094', () => {
    expect(
      hasDeferredProductionLineage(['1709000000085', '1709000000095']),
    ).toBe(true);
  });

  it('trata banco novo e linhagem completa como cadeia inteira', () => {
    expect(hasDeferredProductionLineage([])).toBe(false);
    expect(
      hasDeferredProductionLineage(['1709000000001', '1709000000050']),
    ).toBe(false);
    expect(
      hasDeferredProductionLineage([
        '1709000000085',
        '1709000000086',
        '1709000000095',
      ]),
    ).toBe(false);
    expect(hasDeferredProductionLineage([1709000000086, 1709000000432])).toBe(
      false,
    );
  });
});
