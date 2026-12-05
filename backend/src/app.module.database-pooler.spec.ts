import { ConfigService } from '@nestjs/config';

type TestableAppModule = {
  validateProductionSecurity: () => void;
  logger: { error: (msg: string) => void; log: (msg: string) => void };
};

describe('AppModule — pooler da Neon em produção', () => {
  const scheme = 'postgresql://';
  const direct = `${scheme}sgs_app:x@ep-example.sa-east-1.aws.neon.tech/db`;
  const pooled = `${scheme}sgs_app:x@ep-example-pooler.sa-east-1.aws.neon.tech/db`;
  let AppModule: new (configService: ConfigService) => unknown;
  const originalEnv = process.env;

  beforeAll(async () => {
    // O import do módulo valida o ambiente; valores só de teste.
    process.env = {
      ...originalEnv,
      NODE_ENV: 'development',
      DATABASE_URL: direct,
      JWT_SECRET: 'a'.repeat(64),
      JWT_REFRESH_SECRET: 'b'.repeat(64),
      REDIS_DISABLED: 'true',
    };
    ({ AppModule } = (await import('./app.module')) as unknown as {
      AppModule: new (configService: ConfigService) => unknown;
    });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  /** Mensagem da checagem do pooler, ou `undefined` se ela passou. */
  function poolerFailure(env: Record<string, unknown>): string | undefined {
    const configService = {
      get: jest.fn((key: string, fallback?: unknown) => env[key] ?? fallback),
    } as unknown as ConfigService;
    const appModule = new AppModule(configService) as TestableAppModule;
    const errors: string[] = [];
    jest
      .spyOn(appModule.logger, 'error')
      .mockImplementation((message) => void errors.push(message));
    jest.spyOn(appModule.logger, 'log').mockImplementation(() => undefined);

    // O restante do ambiente está vazio de propósito: outras checagens falham.
    expect(() => appModule.validateProductionSecurity()).toThrow(
      'Configuração de segurança inválida',
    );
    return errors.find((line) => line.includes('DATABASE_POOLER_SESSION_RLS'));
  }

  it.each([
    ['DATABASE_URL', { DATABASE_URL: pooled }],
    ['um nome alternativo da URL', { DATABASE_PRIVATE_URL: pooled }],
    [
      'o host individual',
      { DATABASE_HOST: 'ep-example-pooler.sa-east-1.aws.neon.tech' },
    ],
    ['a réplica', { DATABASE_URL: direct, DATABASE_REPLICA_URL: pooled }],
    [
      'a conexão administrativa',
      { DATABASE_URL: direct, DATABASE_ADMIN_URL: pooled },
    ],
  ])('recusa pooler em %s', (_label, env) => {
    expect(poolerFailure(env)).toBeDefined();
  });

  it('a flag antiga não libera mais o pooler', () => {
    expect(
      poolerFailure({
        DATABASE_URL: pooled,
        DATABASE_POOLER_ALLOW_SESSION_RLS: true,
      }),
    ).toBeDefined();
  });

  it('aceita o endpoint direto', () => {
    expect(
      poolerFailure({ DATABASE_URL: direct, DATABASE_ADMIN_URL: direct }),
    ).toBeUndefined();
  });
});
