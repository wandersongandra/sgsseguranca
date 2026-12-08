import appDataSource from '../../data-source';
import {
  assertNoPendingMigrationsInProd,
  shouldRequireNoPendingMigrations,
} from './migration-startup.guard';
import { createRequire } from 'node:module';

const migrationPolicyRequire = createRequire(__filename);
const { resolveDeferredMigrationIds } = migrationPolicyRequire(
  '../../../scripts/migration-deferral-policy.cjs',
) as {
  resolveDeferredMigrationIds: (env?: NodeJS.ProcessEnv) => string[];
};

jest.mock('../../data-source', () => ({
  __esModule: true,
  default: {
    isInitialized: false,
    initialize: jest.fn(),
    migrations: [],
    query: jest.fn(),
    showMigrations: jest.fn(),
    destroy: jest.fn(),
  },
}));

describe('assertNoPendingMigrationsInProd', () => {
  const originalEnv = process.env;
  const mockedDataSource = appDataSource as unknown as {
    isInitialized: boolean;
    initialize: jest.Mock;
    migrations: Array<{
      name?: string;
      timestamp?: number | string;
      constructor?: { name?: string };
    }>;
    query: jest.Mock;
    showMigrations: jest.Mock;
    destroy: jest.Mock;
  };

  beforeEach(() => {
    process.env = { ...originalEnv };
    mockedDataSource.isInitialized = false;
    mockedDataSource.initialize.mockImplementation(() => {
      mockedDataSource.isInitialized = true;
    });
    mockedDataSource.migrations = [];
    mockedDataSource.query.mockResolvedValue([]);
    mockedDataSource.showMigrations.mockResolvedValue(false);
    mockedDataSource.destroy.mockImplementation(() => {
      mockedDataSource.isInitialized = false;
    });
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.clearAllMocks();
  });

  it('ignora a verificação fora de produção', async () => {
    process.env.NODE_ENV = 'development';

    await expect(assertNoPendingMigrationsInProd()).resolves.toBeUndefined();

    expect(mockedDataSource.initialize).not.toHaveBeenCalled();
  });

  it('falha por padrão em produção quando há migrations pendentes', async () => {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/app';
    mockedDataSource.migrations = [{ name: 'RequiredMigration1709000000100' }];
    mockedDataSource.query.mockResolvedValue([]);

    await expect(assertNoPendingMigrationsInProd()).rejects.toThrow(
      'Pending database migrations detected.',
    );

    expect(mockedDataSource.initialize).toHaveBeenCalledTimes(1);
    expect(mockedDataSource.destroy).toHaveBeenCalledTimes(1);
  });

  it('permite bootstrap quando apenas migrations deferidas permanecem pendentes', async () => {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/app';
    mockedDataSource.migrations = [
      {
        name: 'EnterpriseRlsSecurityHardening1709000000086',
        timestamp: 1709000000086,
      },
    ];
    mockedDataSource.query.mockResolvedValue([]);

    await expect(assertNoPendingMigrationsInProd()).resolves.toBeUndefined();

    expect(mockedDataSource.initialize).toHaveBeenCalledTimes(1);
    expect(mockedDataSource.destroy).toHaveBeenCalledTimes(1);
  });

  it('mantém 0406-0409 deferidas em produção mesmo com override parcial', async () => {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/app';
    process.env.MIGRATION_DEFERRED_IDS = '1709000000086';
    const deferredIds = [
      '1709000000406',
      '1709000000407',
      '1709000000408',
      '1709000000409',
      '1709000000410',
    ];
    mockedDataSource.migrations = deferredIds.map((id) => ({
      name: `SecurityMigration${id}`,
      timestamp: Number(id),
    }));
    mockedDataSource.query.mockResolvedValue([]);

    expect(resolveDeferredMigrationIds(process.env)).toEqual(
      expect.arrayContaining(['1709000000086', ...deferredIds]),
    );
    await expect(assertNoPendingMigrationsInProd()).resolves.toBeUndefined();
  });

  it('usa constructor.name como fallback para migrations compiladas sem propriedade name', async () => {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/app';
    mockedDataSource.migrations = [
      {
        constructor: { name: 'CreateUsersIndexes1700000000001' },
      },
    ];
    mockedDataSource.query.mockResolvedValue([
      { name: 'CreateUsersIndexes1700000000001' },
    ]);

    await expect(assertNoPendingMigrationsInProd()).resolves.toBeUndefined();
  });

  it('permite opt-out explícito em produção', async () => {
    process.env.NODE_ENV = 'production';
    process.env.REQUIRE_NO_PENDING_MIGRATIONS = 'false';

    await expect(assertNoPendingMigrationsInProd()).resolves.toBeUndefined();

    expect(mockedDataSource.initialize).not.toHaveBeenCalled();
  });

  it('exige migrations por padrão em produção mesmo sem flag explícita', () => {
    expect(
      shouldRequireNoPendingMigrations({
        NODE_ENV: 'production',
      }),
    ).toBe(true);
  });

  it('não exige migrations fora de produção', () => {
    expect(
      shouldRequireNoPendingMigrations({
        NODE_ENV: 'development',
      }),
    ).toBe(false);
  });
});
