import { UnauthorizedException } from '@nestjs/common';
import { TenantValidationService } from './tenant-validation.service';

function getQuerySql(queryMock: jest.Mock, callIndex: number): string {
  const calls = queryMock.mock.calls as Array<[unknown, ...unknown[]]>;
  const sql = calls[callIndex]?.[0];
  return typeof sql === 'string' ? sql : '';
}

describe('TenantValidationService', () => {
  let client: { query: jest.Mock };
  let cacheStore: Map<string, unknown>;
  let cacheManager: { get: jest.Mock; set: jest.Mock };
  let privilegedDb: { withRequiredPrivilegedClient: jest.Mock };
  let service: TenantValidationService;

  beforeEach(() => {
    cacheStore = new Map<string, unknown>();
    cacheManager = {
      get: jest.fn((key: string) => Promise.resolve(cacheStore.get(key))),
      set: jest.fn((key: string, value: unknown) => {
        cacheStore.set(key, value);
        return Promise.resolve(undefined);
      }),
    };
    client = { query: jest.fn() };
    privilegedDb = {
      withRequiredPrivilegedClient: jest.fn(
        (_operation: string, callback: (value: typeof client) => unknown) =>
          callback(client),
      ),
    };

    service = new TenantValidationService(
      cacheManager as never,
      privilegedDb as never,
    );
  });

  it('deduplica validações concorrentes do mesmo tenant', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve({
                  rows: [{ id: '22532924-055c-41a0-b0b2-20ca91a71b31' }],
                }),
              10,
            ),
          ),
      );

    await Promise.all([
      service.assertTenantIsValid('22532924-055c-41a0-b0b2-20ca91a71b31'),
      service.assertTenantIsValid('22532924-055c-41a0-b0b2-20ca91a71b31'),
      service.assertTenantIsValid('22532924-055c-41a0-b0b2-20ca91a71b31'),
    ]);

    expect(privilegedDb.withRequiredPrivilegedClient).toHaveBeenCalledTimes(1);
    expect(cacheManager.set).toHaveBeenCalledTimes(1);
  });

  it('reutiliza cache local quente sem consultar o banco', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: '22532924-055c-41a0-b0b2-20ca91a71b31' }],
      });

    await service.assertTenantIsValid('22532924-055c-41a0-b0b2-20ca91a71b31');
    await service.assertTenantIsValid('22532924-055c-41a0-b0b2-20ca91a71b31');

    expect(privilegedDb.withRequiredPrivilegedClient).toHaveBeenCalledTimes(1);
  });

  it('valida somente tenants ativos ou trialing ainda vigente', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: '22532924-055c-41a0-b0b2-20ca91a71b31' }],
      });

    await service.assertTenantIsValid('22532924-055c-41a0-b0b2-20ca91a71b31');

    const tenantQuery = getQuerySql(client.query, 2);
    expect(tenantQuery).toContain("account_status = 'active'");
    expect(tenantQuery).toContain("account_status = 'trialing'");
    expect(tenantQuery).toContain('trial_ends_at > now()');
  });

  it('faz warmup dos tenants ativos recentes', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          { id: '22532924-055c-41a0-b0b2-20ca91a71b31' },
          { id: 'afdf7dd1-38b0-445f-9745-b5f6341143a9' },
        ],
      });

    process.env.TENANT_VALIDATION_WARMUP_DELAY_MS = '10';
    service.onApplicationBootstrap();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    delete process.env.TENANT_VALIDATION_WARMUP_DELAY_MS;

    expect(privilegedDb.withRequiredPrivilegedClient).toHaveBeenCalledTimes(1);
    expect(cacheManager.set).toHaveBeenCalledTimes(2);

    const warmupQuery = getQuerySql(client.query, 2);
    expect(warmupQuery).toContain("account_status = 'active'");
    expect(warmupQuery).toContain("account_status = 'trialing'");
    expect(warmupQuery).toContain('trial_ends_at > now()');
  });

  it('falha fechado para tenant inválido', async () => {
    await expect(
      service.assertTenantIsValid('tenant-invalido'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(privilegedDb.withRequiredPrivilegedClient).not.toHaveBeenCalled();
  });
});
