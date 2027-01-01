import {
  buildRedisConnectionCacheKey,
  readRedisMaxmemoryPolicy,
  resolveRedisCommandTimeoutMs,
} from './redis.provider';

describe('redis.provider', () => {
  const originalRedisConnectionCacheKeySecret =
    process.env.REDIS_CONNECTION_CACHE_KEY_SECRET;
  const originalRedisCommandTimeout = process.env.REDIS_COMMAND_TIMEOUT_MS;

  afterEach(() => {
    if (originalRedisConnectionCacheKeySecret === undefined) {
      delete process.env.REDIS_CONNECTION_CACHE_KEY_SECRET;
    } else {
      process.env.REDIS_CONNECTION_CACHE_KEY_SECRET =
        originalRedisConnectionCacheKeySecret;
    }

    if (originalRedisCommandTimeout === undefined) {
      delete process.env.REDIS_COMMAND_TIMEOUT_MS;
    } else {
      process.env.REDIS_COMMAND_TIMEOUT_MS = originalRedisCommandTimeout;
    }
  });

  it('distingue conexões URL com e sem TLS', () => {
    const base = {
      source: 'url' as const,
      url: 'redis://default:REDACTED@redis.example.com:6379',
      host: 'redis.example.com',
      port: 6379,
    };

    const plaintext = buildRedisConnectionCacheKey(base);
    const tls = buildRedisConnectionCacheKey({
      ...base,
      tls: { rejectUnauthorized: true },
    });

    expect(plaintext).not.toBe(tls);
    expect(plaintext).toContain('tls:0');
    expect(tls).toContain('tls:1');
    expect(plaintext).not.toContain('secret');
  });

  it('não compartilha cliente com e sem timeout de comando', () => {
    const connection = {
      source: 'url' as const,
      url: 'redis://redis.example.com:6379',
      host: 'redis.example.com',
      port: 6379,
    };

    const withTimeout = buildRedisConnectionCacheKey(connection, 3000);
    const withoutTimeout = buildRedisConnectionCacheKey(connection);

    expect(withTimeout).not.toBe(withoutTimeout);
    expect(withTimeout).toContain('command-timeout:3000');
    expect(withoutTimeout).toContain('command-timeout:none');
  });

  it('não incorpora a credencial no identificador de conexão', () => {
    process.env.REDIS_CONNECTION_CACHE_KEY_SECRET = 'test-cache-key-secret';
    const first = buildRedisConnectionCacheKey({
      source: 'url',
      url: 'rediss://redis.example.com:6380',
      host: 'redis.example.com',
      port: 6380,
      password: 'secret-a',
      tls: { rejectUnauthorized: true },
    });
    const second = buildRedisConnectionCacheKey({
      source: 'url',
      url: 'rediss://redis.example.com:6380',
      host: 'redis.example.com',
      port: 6380,
      password: 'secret-b',
      tls: { rejectUnauthorized: true },
    });

    expect(first).not.toBe(second);
    expect(first).not.toContain('secret-a');
    expect(second).not.toContain('secret-b');
    expect(first).toContain('password-hmac:');
    expect(second).toContain('password-hmac:');
  });

  it('extrai maxmemory_policy do INFO Redis', () => {
    expect(
      readRedisMaxmemoryPolicy(
        '# Memory\r\nused_memory:1024\r\nmaxmemory_policy:noeviction\r\n',
      ),
    ).toBe('noeviction');
  });

  it('resolve o timeout de comando configurado e limita valores inválidos', () => {
    process.env.REDIS_COMMAND_TIMEOUT_MS = '1800';
    expect(resolveRedisCommandTimeoutMs()).toBe(1800);

    process.env.REDIS_COMMAND_TIMEOUT_MS = '50';
    expect(resolveRedisCommandTimeoutMs()).toBe(100);

    process.env.REDIS_COMMAND_TIMEOUT_MS = 'not-a-number';
    expect(resolveRedisCommandTimeoutMs()).toBe(3000);
  });
});
