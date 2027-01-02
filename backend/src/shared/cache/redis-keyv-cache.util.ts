import { createKeyv } from '@keyv/redis';
import { Logger } from '@nestjs/common';
import type { Keyv } from 'keyv';
import {
  assertSecureRedisConnection,
  type ResolvedRedisConnection,
} from '../redis/redis-connection.util';

export const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

export function buildRedisKeyvUrl(connection: ResolvedRedisConnection): string {
  const protocol = connection.tls ? 'rediss:' : 'redis:';

  if (connection.url) {
    const parsed = new URL(connection.url);
    parsed.protocol = protocol;
    if (connection.username) {
      parsed.username = connection.username;
    }
    if (connection.password) {
      parsed.password = connection.password;
    }
    return parsed.toString();
  }

  const urlHost =
    connection.host.includes(':') && !connection.host.startsWith('[')
      ? `[${connection.host}]`
      : connection.host;
  const parsed = new URL(`${protocol}//${urlHost}`);
  parsed.port = String(connection.port);
  if (connection.username) {
    parsed.username = connection.username;
  }
  if (connection.password) {
    parsed.password = connection.password;
  }
  return parsed.toString();
}

export function createRedisKeyvCache(
  connection: ResolvedRedisConnection,
): Keyv {
  assertSecureRedisConnection(connection);

  const cache = createKeyv(buildRedisKeyvUrl(connection), {
    connectionTimeout: 10_000,
    // Cache indisponível é um miss. A conexão Keyv permanece real e tenta
    // reconectar; ela não deve derrubar a API nem transformar leitura em 5xx.
    throwOnConnectError: false,
    throwOnErrors: false,
    useUnlink: true,
    noNamespaceAffectsAll: false,
  });
  // Sem ouvinte de erro, o Keyv lança a queda da conexão como exceção que
  // ninguém trata, e o processo inteiro termina.
  cache.on('error', warnCacheUnavailable);
  return cache;
}

const logger = new Logger('RedisKeyvCache');
const WARNING_INTERVAL_MS = 30_000;
let lastWarningAt = 0;

/** Cada leitura falha enquanto o cache está fora: um aviso por vez basta. */
function warnCacheUnavailable(error: unknown): void {
  const now = Date.now();
  if (now - lastWarningAt < WARNING_INTERVAL_MS) return;
  lastWarningAt = now;
  logger.warn(
    `Cache indisponível, a API segue sem ele: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
}
