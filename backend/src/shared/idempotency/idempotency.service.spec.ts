import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  DurableIdempotencyPersistenceException,
  IdempotencyService,
} from './idempotency.service';

describe('IdempotencyService', () => {
  const originalEnv = { ...process.env };
  beforeAll(() => {
    process.env.FIELD_ENCRYPTION_ENABLED = 'true';
    process.env.FIELD_ENCRYPTION_KEY = 'f'.repeat(64);
  });
  afterAll(() => {
    process.env = originalEnv;
  });

  /** O que foi gravado na coluna `response_body` ao concluir a operação. */
  function durableResponse(dataSource: { query: jest.Mock }) {
    const [, parameters] = (
      dataSource.query.mock.calls as [string, unknown[]][]
    ).find(([sql]) => sql.includes('UPDATE idempotency_durable_records'))!;
    return {
      body: JSON.parse(parameters[6] as string) as unknown,
      stored: parameters[7],
    };
  }

  function createService(options?: {
    ttlSeconds?: number;
    maxResponseBytes?: number;
    maxKeysPerScope?: number;
  }) {
    const storedValues: string[] = [];
    const redis = {
      set: jest.fn().mockImplementation((_key: string, value: string) => {
        storedValues.push(value);
        return Promise.resolve('OK');
      }),
      get: jest.fn().mockResolvedValue(null),
      exists: jest.fn().mockResolvedValue(1),
      del: jest.fn().mockResolvedValue(1),
      eval: jest.fn().mockResolvedValue(1),
      decr: jest.fn().mockResolvedValue(0),
    };
    const values: Record<string, number | undefined> = {
      IDEMPOTENCY_TTL_SECONDS: options?.ttlSeconds,
      IDEMPOTENCY_MAX_RESPONSE_BYTES: options?.maxResponseBytes,
      IDEMPOTENCY_MAX_KEYS_PER_SCOPE: options?.maxKeysPerScope,
    };
    const configService = {
      get: jest.fn((key: string) => values[key]),
    } as unknown as ConfigService;
    const dataSource = {
      query: jest.fn().mockImplementation((sql: string) => {
        if (sql.includes('SELECT')) {
          return Promise.resolve([]);
        }
        if (sql.includes('RETURNING')) {
          return Promise.resolve([{ id: 'durable-id' }]);
        }
        return Promise.resolve([]);
      }),
    };

    return {
      redis,
      storedValues,
      dataSource,
      service: new IdempotencyService(
        redis as never,
        configService,
        dataSource as never,
      ),
    };
  }

  const quotaKey = (scopeId: string): string =>
    `idempotency:quota:${createHash('sha256').update(scopeId).digest('hex')}`;

  it('limita a quantidade de chaves por escopo e remove a excedente', async () => {
    const { redis, service } = createService({ maxKeysPerScope: 1 });
    redis.eval.mockResolvedValue(2);
    redis.del.mockResolvedValue(1);

    await expect(
      service.markProcessing(
        'tenant:t:user:u',
        'POST',
        '/reports',
        'key-2',
        'a'.repeat(64),
      ),
    ).resolves.toBe('quota_exceeded');
    expect(redis.del).toHaveBeenCalledWith(
      'idempotency:tenant:t:user:u:POST:/reports:key-2',
    );
    expect(redis.decr).toHaveBeenCalledWith(quotaKey('tenant:t:user:u'));
  });

  it('usa uma reserva Redis atômica para incrementar e expirar a quota', async () => {
    const quotaKeyForScope = quotaKey('tenant:t:user:u');
    const redis = {
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
      del: jest.fn().mockResolvedValue(1),
      decr: jest.fn().mockResolvedValue(0),
    };
    const dataSource = {
      query: jest.fn().mockImplementation((sql: string) => {
        if (sql.includes('INSERT'))
          return Promise.resolve([{ id: 'durable-id' }]);
        return Promise.resolve([]);
      }),
    };
    const configService = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    const service = new IdempotencyService(
      redis as never,
      configService,
      dataSource as never,
    );

    await expect(
      service.markProcessing(
        'tenant:t:user:u',
        'POST',
        '/reports',
        'key-atomic',
        'a'.repeat(64),
      ),
    ).resolves.toBe('acquired');

    expect(redis.eval).toHaveBeenCalledWith(
      expect.stringContaining('EXPIRE'),
      1,
      quotaKeyForScope,
      expect.any(String),
    );
  });

  it('devolve a quota quando remove um registro ativo', async () => {
    const { redis, service } = createService();
    redis.del.mockResolvedValue(1);

    await service.deleteRecord('tenant:t:user:u', 'POST', '/reports', 'key-1');

    expect(redis.del).toHaveBeenCalledWith(
      'idempotency:tenant:t:user:u:POST:/reports:key-1',
    );
    expect(redis.decr).toHaveBeenCalledWith(quotaKey('tenant:t:user:u'));
  });

  it('não decrementa quota se o script de quota falhar antes de aplicar contador', async () => {
    const { redis, service } = createService();
    redis.eval.mockRejectedValue(new Error('redis down'));

    await expect(
      service.markProcessing(
        'tenant:t:user:u',
        'POST',
        '/reports',
        'key-3',
        'a'.repeat(64),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(redis.del).toHaveBeenCalledWith(
      'idempotency:tenant:t:user:u:POST:/reports:key-3',
    );
    expect(redis.decr).not.toHaveBeenCalled();
  });

  it('não cria contador negativo ao remover registro quando a quota expirou', async () => {
    const { redis, service } = createService();
    redis.del.mockResolvedValue(1);
    redis.exists.mockResolvedValue(0);

    await service.deleteRecord('tenant:t:user:u', 'POST', '/reports', 'key-4');

    expect(redis.exists).toHaveBeenCalledWith(quotaKey('tenant:t:user:u'));
    expect(redis.decr).not.toHaveBeenCalled();
  });

  it('não armazena corpo de resposta acima do limite configurado', async () => {
    const { redis, dataSource, service } = createService({
      maxResponseBytes: 1024,
    });

    await service.saveResponse(
      'tenant:t:user:u',
      'POST',
      '/reports',
      'key-1',
      'a'.repeat(64),
      201,
      { id: 'relatorio-1', content: 'x'.repeat(2048) },
    );

    expect(durableResponse(dataSource)).toEqual({
      body: { resourceId: 'relatorio-1' },
      stored: false,
    });
    expect(redis.set).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      'EX',
      3600,
    );
  });

  it('não avança nem atualiza o Redis quando a conclusão durável falha', async () => {
    const { dataSource, redis, service } = createService();
    dataSource.query.mockRejectedValueOnce(new Error('postgres down'));

    await expect(
      service.saveResponse(
        'tenant:t:user:u',
        'POST',
        '/reports',
        'key-pg-failure',
        'a'.repeat(64),
        201,
        { id: 'synthetic-1' },
      ),
    ).rejects.toBeInstanceOf(DurableIdempotencyPersistenceException);
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('não persiste campos sensíveis no corpo de replay', async () => {
    const { dataSource, service, storedValues } = createService();

    await service.saveResponse(
      'tenant:t:user:u',
      'POST',
      '/auth/rotate',
      'key-sensitive',
      'a'.repeat(64),
      200,
      { accessToken: 'synthetic-token', result: 'ok' },
    );

    expect(durableResponse(dataSource)).toEqual({ body: {}, stored: false });
    expect(storedValues.join()).not.toContain('synthetic-token');
  });

  it('guarda a resposta cifrada no PostgreSQL, fora do Redis, e a devolve igual', async () => {
    const { dataSource, service, storedValues } = createService();
    const exam = { id: 'exame-1', paciente: 'Ana Souza', resultado: 'apto' };

    await service.saveResponse(
      'tenant:t:user:u',
      'POST',
      '/medical-exams',
      'key-exame',
      'a'.repeat(64),
      201,
      exam,
    );

    const { body, stored } = durableResponse(dataSource);
    expect(stored).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/Ana Souza|apto/);
    expect(storedValues.join()).not.toMatch(/Ana Souza|apto/);

    const readBack = (response_body: unknown) => {
      dataSource.query.mockResolvedValueOnce([
        {
          status: 'completed',
          request_hash: 'a'.repeat(64),
          response_status: 201,
          response_body,
          response_stored: true,
          created_at: new Date(),
        },
      ]);
      return service.getRecord(
        'tenant:t:user:u',
        'POST',
        '/medical-exams',
        'k',
      );
    };
    await expect(readBack(body)).resolves.toMatchObject({
      body: exam,
      responseStored: true,
      resourceId: 'exame-1',
    });
    // Chave trocada ou dado corrompido: diz que já gravou, sem inventar corpo.
    await expect(
      readBack({ ...(body as object), encrypted: 'enc:v1:a:b:c' }),
    ).resolves.toMatchObject({ responseStored: false, resourceId: 'exame-1' });
  });

  it('guarda a resposta em que o mesmo objeto aparece duas vezes', async () => {
    const { dataSource, service } = createService();
    const company = { id: 'empresa-1' };

    await service.saveResponse(
      'tenant:t:user:u',
      'POST',
      '/dds',
      'key-dds',
      'a'.repeat(64),
      201,
      { id: 'dds-1', company, site: { id: 'obra-1', company } },
    );

    expect(durableResponse(dataSource).stored).toBe(true);
  });

  it('não usa registros Redis sem autoridade durável no PostgreSQL', async () => {
    const { redis, service } = createService();
    redis.get.mockResolvedValue(
      JSON.stringify({
        status: 'completed',
        body: { sensitive: true },
        createdAt: Date.now(),
      }),
    );

    await expect(
      service.getRecord('tenant:t:user:u', 'POST', '/reports', 'key-1'),
    ).resolves.toBeNull();
    expect(redis.get).not.toHaveBeenCalled();
  });

  it('não aceita COMPLETED do Redis quando o PostgreSQL não possui registro durável', async () => {
    const { redis, dataSource, service } = createService();
    redis.get.mockResolvedValue(
      JSON.stringify({
        status: 'completed',
        requestHash: 'a'.repeat(64),
        statusCode: 201,
        body: { id: 'redis-only' },
        responseStored: true,
        createdAt: Date.now(),
      }),
    );
    dataSource.query.mockImplementation((sql: string) => {
      if (sql.includes('SELECT')) return Promise.resolve([]);
      return Promise.resolve([]);
    });

    await expect(
      service.getRecord('tenant:t:user:u', 'POST', '/reports', 'poisoned'),
    ).resolves.toBeNull();
  });

  it('reproduz replay durável quando Redis cai após a conclusão', async () => {
    const { redis, dataSource, service } = createService();
    const requestHash = 'a'.repeat(64);

    await expect(
      service.markProcessing(
        'tenant:t:user:u',
        'POST',
        '/reports',
        'key-after-commit',
        requestHash,
      ),
    ).resolves.toBe('acquired');

    redis.set.mockRejectedValueOnce(new Error('redis final indisponível'));
    await expect(
      service.saveResponse(
        'tenant:t:user:u',
        'POST',
        '/reports',
        'key-after-commit',
        requestHash,
        201,
        { id: 'synthetic-1' },
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    dataSource.query.mockImplementation((sql: string) => {
      if (sql.includes('SELECT')) {
        return Promise.resolve([
          {
            status: 'completed',
            request_hash: requestHash,
            response_status: 201,
            response_body: { encrypted: '{"id":"synthetic-1"}' },
            response_stored: true,
            created_at: new Date(),
          },
        ]);
      }
      return Promise.resolve([]);
    });
    redis.get.mockRejectedValueOnce(new Error('redis continua indisponível'));

    await expect(
      service.getRecord(
        'tenant:t:user:u',
        'POST',
        '/reports',
        'key-after-commit',
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        status: 'completed',
        requestHash,
        statusCode: 201,
        body: { id: 'synthetic-1' },
      }),
    );
    expect(redis.get).not.toHaveBeenCalled();
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE idempotency_durable_records'),
      expect.any(Array),
    );
  });

  it('falha fechada antes da operação quando a autoridade PostgreSQL não responde', async () => {
    const { dataSource, service } = createService();
    dataSource.query.mockRejectedValue(new Error('postgres down'));

    await expect(
      service.getRecord('tenant:t:user:u', 'POST', '/reports', 'pre-op'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('não executa sem reserva durável quando o Redis cai após a reserva', async () => {
    const { dataSource, redis, service } = createService();
    redis.set.mockRejectedValueOnce(new Error('redis down'));

    await expect(
      service.markProcessing(
        'tenant:t:user:u',
        'POST',
        '/reports',
        'redis-before-domain',
        'a'.repeat(64),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM idempotency_durable_records'),
      expect.any(Array),
    );
  });

  it.each([2, 5, 10, 20])(
    'permite somente uma reserva durável concorrente para a mesma chave (%i chamadas)',
    async (concurrency) => {
      let durableExists = false;
      const redis = {
        set: jest.fn().mockResolvedValue('OK'),
        get: jest.fn().mockResolvedValue(null),
        exists: jest.fn().mockResolvedValue(1),
        del: jest.fn().mockResolvedValue(1),
        eval: jest.fn().mockResolvedValue(1),
        decr: jest.fn().mockResolvedValue(0),
      };
      const dataSource = {
        query: jest.fn().mockImplementation((sql: string) => {
          if (sql.includes('INSERT')) {
            if (durableExists) return Promise.resolve([]);
            durableExists = true;
            return Promise.resolve([{ id: 'durable-id' }]);
          }
          return Promise.resolve([]);
        }),
      };
      const configService = {
        get: jest.fn().mockReturnValue(undefined),
      } as unknown as ConfigService;
      const serviceA = new IdempotencyService(
        redis as never,
        configService,
        dataSource as never,
      );
      const serviceB = new IdempotencyService(
        redis as never,
        configService,
        dataSource as never,
      );

      const results = await Promise.all(
        Array.from({ length: concurrency }, (_, index) =>
          (index % 2 === 0 ? serviceA : serviceB).markProcessing(
            'tenant:t:user:u',
            'POST',
            '/reports',
            'same',
            'a'.repeat(64),
          ),
        ),
      );
      expect(results.filter((result) => result === 'acquired')).toHaveLength(1);
      expect(results.filter((result) => result === 'exists')).toHaveLength(
        concurrency - 1,
      );
      expect(redis.set).toHaveBeenCalledTimes(1);
    },
  );

  it('mantém método e rota como parte da identidade durável', async () => {
    const identities: Array<{ method: unknown; path: unknown }> = [];
    const dataSource = {
      query: jest.fn().mockImplementation((sql: string, params: unknown[]) => {
        if (sql.includes('INSERT')) {
          identities.push({ method: params[1], path: params[2] });
          return Promise.resolve([{ id: 'durable-id' }]);
        }
        return Promise.resolve([]);
      }),
    };
    const configService = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    const service = new IdempotencyService(
      {
        set: jest.fn().mockResolvedValue('OK'),
        get: jest.fn().mockResolvedValue(null),
        exists: jest.fn().mockResolvedValue(1),
        del: jest.fn().mockResolvedValue(1),
        eval: jest.fn().mockResolvedValue(1),
        decr: jest.fn().mockResolvedValue(0),
      } as never,
      configService,
      dataSource as never,
    );

    await service.markProcessing(
      'tenant:t:user:u',
      'POST',
      '/resource-a',
      'same-key',
      'a'.repeat(64),
    );
    await service.markProcessing(
      'tenant:t:user:u',
      'POST',
      '/resource-b',
      'same-key',
      'a'.repeat(64),
    );
    await service.markProcessing(
      'tenant:t:user:u',
      'PATCH',
      '/resource-a',
      'same-key',
      'a'.repeat(64),
    );

    expect(identities).toEqual([
      { method: 'POST', path: '/resource-a' },
      { method: 'POST', path: '/resource-b' },
      { method: 'PATCH', path: '/resource-a' },
    ]);
  });

  it('isola a mesma chave por hash de tenant e usuário', async () => {
    const insertScopeHashes: string[] = [];
    const dataSource = {
      query: jest.fn().mockImplementation((sql: string, params: unknown[]) => {
        if (sql.includes('INSERT')) {
          insertScopeHashes.push(String(params[0]));
          return Promise.resolve([{ id: 'durable-id' }]);
        }
        return Promise.resolve([]);
      }),
    };
    const configService = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    const isolatedService = new IdempotencyService(
      {
        set: jest.fn().mockResolvedValue('OK'),
        get: jest.fn().mockResolvedValue(null),
        exists: jest.fn().mockResolvedValue(1),
        del: jest.fn().mockResolvedValue(1),
        eval: jest.fn().mockResolvedValue(1),
        decr: jest.fn().mockResolvedValue(0),
      } as never,
      configService,
      dataSource as never,
    );
    const requestHash = 'b'.repeat(64);

    await isolatedService.markProcessing(
      'tenant:a:user:u',
      'POST',
      '/reports',
      'same-key',
      requestHash,
    );
    await isolatedService.markProcessing(
      'tenant:b:user:u',
      'POST',
      '/reports',
      'same-key',
      requestHash,
    );

    expect(insertScopeHashes).toHaveLength(2);
    expect(insertScopeHashes[0]).not.toBe(insertScopeHashes[1]);
  });
});
