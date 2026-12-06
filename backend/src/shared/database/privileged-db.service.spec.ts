import { Pool } from 'pg';
import { ConfigService } from '@nestjs/config';
import { PrivilegedDbService } from './privileged-db.service';

jest.mock('pg');

const mockClient = { query: jest.fn(), release: jest.fn() };
const mockPool = { connect: jest.fn(), on: jest.fn(), end: jest.fn() };

function makeConfig(values: Record<string, unknown>): ConfigService {
  return { get: (k: string) => values[k] } as unknown as ConfigService;
}

describe('PrivilegedDbService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (Pool as unknown as jest.Mock).mockImplementation(() => mockPool);
    mockPool.connect.mockResolvedValue(mockClient);
    mockPool.end.mockResolvedValue(undefined);
  });

  it('fica dormente e nao cria pool sem DATABASE_ADMIN_URL', async () => {
    const svc = new PrivilegedDbService(makeConfig({}));
    expect(svc.isEnabled()).toBe(false);
    await expect(
      svc.withPrivilegedClient(() => Promise.resolve(1)),
    ).rejects.toThrow(/DATABASE_ADMIN_URL/);
    expect(Pool as unknown as jest.Mock).not.toHaveBeenCalled();
  });

  it('habilita, aplica statement_timeout e executa com client', async () => {
    const svc = new PrivilegedDbService(
      makeConfig({
        DATABASE_ADMIN_URL: 'postgresql://sgs_admin:x@host/db?sslmode=require',
      }),
    );
    expect(svc.isEnabled()).toBe(true);

    const result = await svc.withPrivilegedClient(async (client) => {
      await client.query('SELECT 1');
      return 'ok';
    });

    expect(result).toBe('ok');
    expect(mockPool.connect).toHaveBeenCalledTimes(1);
    expect(mockClient.query).toHaveBeenCalledWith(
      "SET statement_timeout = '30000'",
    );
    expect(mockClient.query).toHaveBeenCalledWith('SELECT 1');
    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
    expect(mockClient.query).toHaveBeenCalledWith('RESET ROLE');
    expect(mockClient.query).toHaveBeenCalledWith('RESET ALL');
    expect(mockClient.release).toHaveBeenCalledTimes(1);
    const poolConstructor = Pool as unknown as {
      mock: { calls: Array<[Record<string, unknown>]> };
    };
    const poolOptions = poolConstructor.mock.calls[0]?.[0];
    expect(poolOptions.connectionString).not.toContain('sslmode=');
    expect(poolOptions.ssl).toEqual({ rejectUnauthorized: true });

    await svc.onModuleDestroy();
    expect(mockPool.end).toHaveBeenCalledTimes(1);
  });

  it('libera o client mesmo quando a operacao falha', async () => {
    const svc = new PrivilegedDbService(
      makeConfig({ DATABASE_ADMIN_URL: 'postgresql://sgs_admin:x@host/db' }),
    );
    await expect(
      svc.withPrivilegedClient(() => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('descarta a conexão quando não consegue limpar o estado de sessão', async () => {
    const svc = new PrivilegedDbService(
      makeConfig({ DATABASE_ADMIN_URL: 'postgresql://sgs_admin:x@host/db' }),
    );
    mockClient.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('connection state could not be reset'));

    await expect(
      svc.withPrivilegedClient(() => Promise.resolve('ok')),
    ).resolves.toBe('ok');

    expect(mockClient.release).toHaveBeenCalledWith(expect.any(Error));
  });

  it('valida o privilégio efetivo antes de executar operação administrativa', async () => {
    const svc = new PrivilegedDbService(
      makeConfig({ DATABASE_ADMIN_URL: 'postgresql://sgs_admin:x@host/db' }),
    );
    mockClient.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ has_privileged_access: true }] });
    const operation = jest.fn(() => Promise.resolve('ok'));

    await expect(
      svc.withRequiredPrivilegedClient('tenant_backup_restore', operation),
    ).resolves.toBe('ok');

    expect(mockClient.query).toHaveBeenCalledWith(
      expect.stringContaining("pg_has_role(current_user, 'sgs_rls_bypass'"),
    );
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('bloqueia a operação quando DATABASE_ADMIN_URL usa role sem autoridade', async () => {
    const svc = new PrivilegedDbService(
      makeConfig({ DATABASE_ADMIN_URL: 'postgresql://sgs_admin:x@host/db' }),
    );
    mockClient.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ has_privileged_access: false }] });
    const operation = jest.fn(() => Promise.resolve('must not run'));

    await expect(
      svc.withRequiredPrivilegedClient('tenant_backup_export', operation),
    ).rejects.toThrow('sem privilégio de acesso global validado');

    expect(operation).not.toHaveBeenCalled();
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('exige SSL validado antes de criar pool privilegiado em produção', async () => {
    const svc = new PrivilegedDbService(
      makeConfig({
        NODE_ENV: 'production',
        DATABASE_ADMIN_URL: 'postgresql://sgs_admin:x@host/db',
      }),
    );

    await expect(
      svc.withPrivilegedClient(() => Promise.resolve('unreachable')),
    ).rejects.toThrow('DATABASE_SSL=true');
    expect(Pool as unknown as jest.Mock).not.toHaveBeenCalled();
  });

  it('reutiliza o mesmo pool entre chamadas', async () => {
    const svc = new PrivilegedDbService(
      makeConfig({ DATABASE_ADMIN_URL: 'postgresql://sgs_admin:x@host/db' }),
    );
    await svc.withPrivilegedClient(() => Promise.resolve(1));
    await svc.withPrivilegedClient(() => Promise.resolve(2));
    expect(Pool as unknown as jest.Mock).toHaveBeenCalledTimes(1);
  });
});
