import {
  buildRedisKeyvUrl,
  createRedisKeyvCache,
  DEFAULT_CACHE_TTL_MS,
} from './redis-keyv-cache.util';

describe('redis-keyv-cache.util', () => {
  it('converte URL redis para rediss quando TLS está habilitado', () => {
    expect(
      buildRedisKeyvUrl({
        source: 'url',
        url: 'redis://cache-user:REDACTED@cache.example.com:6380/2',
        host: 'cache.example.com',
        port: 6380,
        username: 'cache-user',
        password: 'REDACTED',
        tls: { rejectUnauthorized: true },
      }),
    ).toBe('rediss://cache-user:REDACTED@cache.example.com:6380/2');
  });

  it('constrói URL a partir de host sem perder credenciais', () => {
    expect(
      buildRedisKeyvUrl({
        source: 'host',
        host: '127.0.0.1',
        port: 6379,
        username: 'cache-user',
        password: 'REDACTED',
      }),
    ).toBe('redis://cache-user:REDACTED@127.0.0.1:6379');
  });

  it('constrói URL válida para host IPv6', () => {
    expect(
      buildRedisKeyvUrl({
        source: 'host',
        host: '::1',
        port: 6379,
      }),
    ).toBe('redis://[::1]:6379');
  });

  it('injeta na URL as credenciais resolvidas por variável separada', () => {
    expect(
      buildRedisKeyvUrl({
        source: 'url',
        url: 'rediss://cache.example.com:6380/2',
        host: 'cache.example.com',
        port: 6380,
        username: 'cache-user',
        password: 'REDACTED',
        tls: { rejectUnauthorized: true },
      }),
    ).toBe('rediss://cache-user:REDACTED@cache.example.com:6380/2');
  });

  it('a queda da conexão não vira exceção, que derrubaria a API', async () => {
    const cache = createRedisKeyvCache({
      source: 'host',
      host: '127.0.0.1',
      port: 1,
    });

    expect(() =>
      cache.emit('error', new Error('Socket closed unexpectedly')),
    ).not.toThrow();
    await expect(cache.get('qualquer')).resolves.toBeUndefined();
    await cache.disconnect();
  });

  it('define TTL default em milissegundos', () => {
    expect(DEFAULT_CACHE_TTL_MS).toBe(300_000);
  });
});
