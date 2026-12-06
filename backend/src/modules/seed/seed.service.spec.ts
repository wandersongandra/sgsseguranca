import { SeedService } from './seed.service';

type SeedServiceDeps = ConstructorParameters<typeof SeedService>;

function buildService(): SeedService {
  const deps: SeedServiceDeps = [
    {} as SeedServiceDeps[0],
    {} as SeedServiceDeps[1],
    {} as SeedServiceDeps[2],
    {} as SeedServiceDeps[3],
    {} as SeedServiceDeps[4],
    {} as SeedServiceDeps[5],
    {} as SeedServiceDeps[6],
  ];

  return new SeedService(...deps);
}

describe('SeedService', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalSeedOnBootstrap = process.env.SEED_ON_BOOTSTRAP;
  const originalDevAdminCpf = process.env.DEV_ADMIN_CPF;
  const originalDevAdminPassword = process.env.DEV_ADMIN_PASSWORD;
  const originalEncryptionEnabled = process.env.FIELD_ENCRYPTION_ENABLED;
  const originalEncryptionKey = process.env.FIELD_ENCRYPTION_KEY;
  const originalHashKey = process.env.FIELD_ENCRYPTION_HASH_KEY;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    process.env.SEED_ON_BOOTSTRAP = originalSeedOnBootstrap;
    process.env.DEV_ADMIN_CPF = originalDevAdminCpf;
    process.env.DEV_ADMIN_PASSWORD = originalDevAdminPassword;
    process.env.FIELD_ENCRYPTION_ENABLED = originalEncryptionEnabled;
    process.env.FIELD_ENCRYPTION_KEY = originalEncryptionKey;
    process.env.FIELD_ENCRYPTION_HASH_KEY = originalHashKey;
    jest.restoreAllMocks();
  });

  it('não agenda runSeed em NODE_ENV=test mesmo com SEED_ON_BOOTSTRAP=true', () => {
    process.env.NODE_ENV = 'test';
    process.env.SEED_ON_BOOTSTRAP = 'true';

    const service = buildService();
    const setImmediateSpy = jest.spyOn(global, 'setImmediate');

    service.onApplicationBootstrap();

    expect(setImmediateSpy).not.toHaveBeenCalled();
  });

  it('agenda runSeed fora de teste quando SEED_ON_BOOTSTRAP=true', () => {
    process.env.NODE_ENV = 'development';
    process.env.SEED_ON_BOOTSTRAP = 'true';

    const service = buildService();
    const setImmediateSpy = jest
      .spyOn(global, 'setImmediate')
      .mockImplementation(((callback: (...args: unknown[]) => void) => {
        callback();
        return {} as NodeJS.Immediate;
      }) as typeof setImmediate);
    const runSeedSpy = jest
      .spyOn(service as unknown as { runSeed: () => Promise<void> }, 'runSeed')
      .mockResolvedValue(undefined);

    service.onApplicationBootstrap();

    expect(setImmediateSpy).toHaveBeenCalledTimes(1);
    expect(runSeedSpy).toHaveBeenCalledTimes(1);
  });

  it('não redefine nem reconcilia conta administrativa existente em produção', async () => {
    process.env.NODE_ENV = 'production';
    process.env.DEV_ADMIN_CPF = '00000000000';
    process.env.DEV_ADMIN_PASSWORD = 'seed-password-test-only';
    process.env.FIELD_ENCRYPTION_ENABLED = 'true';
    process.env.FIELD_ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.FIELD_ENCRYPTION_HASH_KEY = 'seed-test-hash-key';

    const dataSource = { transaction: jest.fn() };
    const profilesService = {
      findByName: jest.fn().mockResolvedValue({ id: 'profile-admin' }),
    };
    const companiesService = {
      findAll: jest.fn().mockResolvedValue([{ id: 'company-1' }]),
    };
    const sitesService = {
      findAll: jest.fn().mockResolvedValue([{ id: 'site-1' }]),
    };
    const usersService = {
      findOneByCpf: jest
        .fn()
        .mockResolvedValueOnce({
          id: 'existing-admin',
          company_id: 'company-1',
        })
        .mockResolvedValue(null),
      create: jest.fn(),
    };
    const tenantService = {
      run: jest.fn((_: unknown, callback: () => Promise<unknown>) =>
        callback(),
      ),
    };
    const passwordService = {
      hash: jest.fn().mockResolvedValue('hashed-password'),
    };
    const service = new SeedService(
      dataSource as never,
      profilesService as never,
      companiesService as never,
      sitesService as never,
      usersService as never,
      tenantService as never,
      passwordService as never,
    );
    const seedAdmin = (service as unknown as { seedAdmin: () => Promise<void> })
      .seedAdmin;

    await seedAdmin.call(service);

    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(usersService.create).not.toHaveBeenCalled();
  });
});
