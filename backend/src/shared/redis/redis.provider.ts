import 'dotenv/config';
import Redis from 'ioredis';
import { Logger, Provider } from '@nestjs/common';
import { scryptSync } from 'node:crypto';
import {
  assertSecureRedisConnection,
  isRedisExplicitlyDisabled,
  isLocalRedisConnection,
  type RedisConnectionTier,
  resolveRedisConnection,
} from './redis-connection.util';
import {
  REDIS_CLIENT,
  REDIS_CLIENT_BULLMQ,
  REDIS_CLIENT_AUTH,
  REDIS_CLIENT_CACHE,
  REDIS_CLIENT_QUEUE,
  REDIS_CLIENT_RATE_LIMIT,
} from './redis.constants';

const logger = new Logger('RedisProvider');
const sharedRedisBootstrapPromises = new Map<string, Promise<Redis>>();

class RedisBootstrapError extends Error {
  constructor(
    message: string,
    readonly client: Redis,
  ) {
    super(message);
    this.name = 'RedisBootstrapError';
  }
}

function redisRetryStrategy(times: number): number {
  return Math.min(Math.max(times, 1) * 250, 2000);
}

function readPositiveInt(
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw)) {
    return fallback;
  }
  return Math.min(Math.max(Math.floor(raw), min), max);
}

export function resolveRedisCommandTimeoutMs(): number {
  return readPositiveInt('REDIS_COMMAND_TIMEOUT_MS', 3000, 100, 30000);
}

function formatUnknownErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === 'string' && error.trim().length > 0) {
    return error;
  }

  return fallback;
}

export function readRedisMaxmemoryPolicy(info: string): string | undefined {
  const match = String(info).match(
    /(?:^|\r?\n)maxmemory_policy:([^\r\n]+)(?:\r?\n|$)/,
  );
  return match?.[1]?.trim().toLowerCase();
}

async function assertRedisEvictionPolicy(
  client: Redis,
  tierLabel: string,
  expectedPolicy: 'noeviction' | 'allkeys-lru' | undefined,
  isProduction: boolean,
  strictPolicy = true,
): Promise<void> {
  if (!isProduction || !expectedPolicy) {
    return;
  }

  const info = await client.info('memory');
  const actualPolicy = readRedisMaxmemoryPolicy(info);
  if (!actualPolicy) {
    const message = `[Redis:${tierLabel}] não foi possível validar maxmemory_policy.`;
    if (strictPolicy) {
      throw new Error(message);
    }
    logger.warn(`⚠️ ${message}`);
    return;
  }
  if (actualPolicy !== expectedPolicy) {
    const message =
      `[Redis:${tierLabel}] maxmemory_policy=${actualPolicy}; ` +
      `esperado=${expectedPolicy}.`;
    if (strictPolicy) {
      throw new Error(message);
    }
    logger.warn(`⚠️ ${message} O cache continua com reconexão automática.`);
  }
}

function redisKeyMatchesPattern(key: string, match: string): boolean {
  if (match === '*') {
    return true;
  }

  const parts = match.split('*');
  let cursor = 0;

  if (parts[0] && !key.startsWith(parts[0])) {
    return false;
  }

  for (const part of parts) {
    if (!part) {
      continue;
    }

    const index = key.indexOf(part, cursor);
    if (index === -1) {
      return false;
    }
    cursor = index + part.length;
  }

  const lastPart = parts[parts.length - 1];
  return !lastPart || key.endsWith(lastPart);
}

async function connectRedisWithBootstrapRetry(
  client: Redis,
  logger: Logger,
  isProduction: boolean,
  maxAttemptsOverride?: number,
): Promise<void> {
  const maxAttempts =
    maxAttemptsOverride ??
    readPositiveInt(
      'REDIS_BOOTSTRAP_MAX_ATTEMPTS',
      isProduction ? 8 : 3,
      1,
      20,
    );
  const attemptTimeoutMs = readPositiveInt(
    'REDIS_BOOTSTRAP_CONNECT_TIMEOUT_MS',
    12000,
    1000,
    30000,
  );
  const baseDelayMs = readPositiveInt(
    'REDIS_BOOTSTRAP_RETRY_BASE_MS',
    300,
    100,
    5000,
  );

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await Promise.race([
        (async () => {
          // Connect only when the client is not currently connected/connecting.
          if (client.status === 'wait' || client.status === 'end') {
            await client.connect();
          }
          // Ping validates command path, not only TCP handshake.
          await client.ping();
        })(),
        new Promise((_, reject) =>
          setTimeout(
            () =>
              reject(new Error('Redis connect timeout during bootstrap retry')),
            attemptTimeoutMs,
          ),
        ),
      ]);
      return;
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts) {
        break;
      }

      const delayMs = Math.min(baseDelayMs * 2 ** (attempt - 1), 5000);
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(
        `Redis bootstrap attempt ${attempt}/${maxAttempts} failed: ${message}. Retrying in ${delayMs}ms.`,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(formatUnknownErrorMessage(lastError, 'Redis bootstrap failed'));
}

function shouldReconnectOnRedisError(error: Error): boolean {
  const message = error.message.toLowerCase();
  return (
    message.includes('readonly') ||
    message.includes('connection is closed') ||
    message.includes('econnreset') ||
    message.includes('etimedout') ||
    message.includes('socket closed')
  );
}

function assertValidRedisUrl(redisUrl: string): void {
  if (redisUrl.includes('${{')) {
    throw new Error(
      'REDIS URL contains unresolved template syntax. Save the expanded value in Railway variables.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(redisUrl);
  } catch {
    throw new Error('REDIS URL is invalid.');
  }

  if (!parsed.hostname) {
    throw new Error('REDIS URL must contain a valid hostname.');
  }

  const hostname = parsed.hostname.toLowerCase();
  const blockedHostnames = new Set([
    'host',
    'hostname',
    'abc',
    'base',
    'example',
  ]);
  if (blockedHostnames.has(hostname)) {
    throw new Error(
      `REDIS URL hostname "${parsed.hostname}" looks like a placeholder and is not valid.`,
    );
  }

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd && (hostname === 'localhost' || hostname === '127.0.0.1')) {
    throw new Error('Do not use localhost Redis URL in production.');
  }
}

export function buildRedisConnectionCacheKey(
  connection: ReturnType<typeof resolveRedisConnection>,
  commandTimeoutMs?: number,
): string {
  const commandTimeout =
    commandTimeoutMs === undefined ? 'none' : String(commandTimeoutMs);

  if (!connection) {
    return `missing|command-timeout:${commandTimeout}`;
  }

  if (connection.url) {
    const sanitizedUrl = new URL(connection.url);
    sanitizedUrl.username = '';
    sanitizedUrl.password = '';
    const passwordFingerprint = fingerprintRedisPassword(connection.password);
    return [
      `url:${sanitizedUrl.toString()}`,
      `username:${connection.username ?? ''}`,
      `password-hmac:${passwordFingerprint}`,
      `tls:${connection.tls ? '1' : '0'}`,
      `command-timeout:${commandTimeout}`,
    ].join('|');
  }

  const passwordFingerprint = fingerprintRedisPassword(connection.password);
  return [
    `host:${connection.host}`,
    `port:${connection.port}`,
    `username:${connection.username ?? ''}`,
    `password-hmac:${passwordFingerprint}`,
    `tls:${connection.tls ? '1' : '0'}`,
    `command-timeout:${commandTimeout}`,
  ].join('|');
}

function fingerprintRedisPassword(password: string | undefined): string {
  if (!password) {
    return '';
  }

  const key =
    process.env.REDIS_CONNECTION_CACHE_KEY_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    'sgs-redis-connection-cache-key-development-only';
  return scryptSync(password, key, 16).toString('hex');
}

async function canReuseSharedRedisClient(client: Redis): Promise<boolean> {
  if (client.status === 'end' || client.status === 'close') {
    return false;
  }

  try {
    await client.ping();
    return true;
  } catch {
    return false;
  }
}

async function bootstrapRealRedisClient(
  tierLabel: string,
  redisConnection: NonNullable<ReturnType<typeof resolveRedisConnection>>,
  commandTimeoutMs?: number,
  maxAttemptsOverride?: number,
): Promise<Redis> {
  const redisUrl = redisConnection.url;
  if (redisUrl) {
    assertValidRedisUrl(redisUrl);
  }
  assertSecureRedisConnection(redisConnection);

  try {
    logger.log(
      `[Redis:${tierLabel}] target: source=${redisConnection.source} host=${redisConnection.host} port=${redisConnection.port} tls=${!!redisConnection.tls}`,
    );
  } catch {
    // noop
  }

  const client = redisUrl
    ? new Redis(redisUrl, {
        username: redisConnection.username,
        password: redisConnection.password,
        tls: redisConnection.tls,
        maxRetriesPerRequest: 3,
        enableReadyCheck: false,
        connectTimeout: 10000,
        ...(commandTimeoutMs === undefined
          ? {}
          : { commandTimeout: commandTimeoutMs }),
        lazyConnect: true,
        retryStrategy: redisRetryStrategy,
        reconnectOnError: (error) => shouldReconnectOnRedisError(error),
      })
    : new Redis({
        host: redisConnection.host,
        port: redisConnection.port,
        username: redisConnection.username,
        password: redisConnection.password,
        tls: redisConnection.tls,
        maxRetriesPerRequest: 3,
        enableReadyCheck: false,
        connectTimeout: 10000,
        ...(commandTimeoutMs === undefined
          ? {}
          : { commandTimeout: commandTimeoutMs }),
        lazyConnect: true,
        retryStrategy: redisRetryStrategy,
        reconnectOnError: (error) => shouldReconnectOnRedisError(error),
      });

  client.on('error', (err) => {
    logger.error(`[Redis:${tierLabel}] connection error: ${err.message}`);
  });
  client.on('close', () => {
    logger.warn(
      `[Redis:${tierLabel}] connection closed. Waiting for reconnect.`,
    );
  });
  client.on('reconnecting', (delay: number) => {
    logger.warn(`[Redis:${tierLabel}] reconnect scheduled in ${delay}ms.`);
  });
  client.on('ready', () => {
    logger.log(`[Redis:${tierLabel}] client ready.`);
  });
  client.on('end', () => {
    logger.warn(`[Redis:${tierLabel}] connection ended.`);
  });

  try {
    await connectRedisWithBootstrapRetry(
      client,
      logger,
      process.env.NODE_ENV === 'production',
      maxAttemptsOverride,
    );
    logger.log(`✅ [Redis:${tierLabel}] connected`);
    return client;
  } catch (error) {
    const message = formatUnknownErrorMessage(error, 'Redis bootstrap failed');
    throw new RedisBootstrapError(message, client);
  }
}

export class InMemoryRedis {
  private store = new Map<string, string>();
  private sets = new Map<string, Set<string>>();
  private expiresAt = new Map<string, number>();

  private purgeIfExpired(key: string): void {
    const expiry = this.expiresAt.get(key);
    if (expiry && expiry <= Date.now()) {
      this.store.delete(key);
      this.sets.delete(key);
      this.expiresAt.delete(key);
    }
  }

  get(key: string): Promise<string | null> {
    this.purgeIfExpired(key);
    return Promise.resolve(this.store.has(key) ? this.store.get(key)! : null);
  }

  set(
    key: string,
    value: string,
    ...args: Array<string | number>
  ): Promise<'OK' | null> {
    this.purgeIfExpired(key);
    const normalizedArgs = args.map((item) =>
      typeof item === 'string' ? item.toUpperCase() : item,
    );
    const useNx = normalizedArgs.includes('NX');
    const exIndex = normalizedArgs.findIndex((item) => item === 'EX');
    const pxIndex = normalizedArgs.findIndex((item) => item === 'PX');

    if (useNx && this.store.has(key)) {
      return Promise.resolve(null);
    }

    this.store.set(key, value);

    if (exIndex >= 0 && typeof args[exIndex + 1] === 'number') {
      this.expiresAt.set(key, Date.now() + Number(args[exIndex + 1]) * 1000);
    } else if (pxIndex >= 0 && typeof args[pxIndex + 1] === 'number') {
      this.expiresAt.set(key, Date.now() + Number(args[pxIndex + 1]));
    } else {
      this.expiresAt.delete(key);
    }

    return Promise.resolve('OK');
  }
  setex(key: string, ttl: number, value: string): Promise<'OK'> {
    this.store.set(key, value);
    this.expiresAt.set(key, Date.now() + ttl * 1000);
    return Promise.resolve('OK');
  }
  incr(key: string): Promise<number> {
    this.purgeIfExpired(key);
    const v = Number(this.store.get(key) || '0') + 1;
    this.store.set(key, String(v));
    return Promise.resolve(v);
  }

  expire(key: string, seconds: number): Promise<number> {
    this.purgeIfExpired(key);
    if (!this.store.has(key) && !this.sets.has(key)) {
      return Promise.resolve(0);
    }

    this.expiresAt.set(key, Date.now() + seconds * 1000);
    return Promise.resolve(1);
  }
  ttl(key: string): Promise<number> {
    this.purgeIfExpired(key);
    if (!this.store.has(key) && !this.sets.has(key)) {
      return Promise.resolve(-2);
    }

    const expiry = this.expiresAt.get(key);
    if (!expiry) {
      return Promise.resolve(-1);
    }

    const remainingMs = expiry - Date.now();
    if (remainingMs <= 0) {
      this.store.delete(key);
      this.sets.delete(key);
      this.expiresAt.delete(key);
      return Promise.resolve(-2);
    }

    return Promise.resolve(Math.ceil(remainingMs / 1000));
  }
  exists(key: string): Promise<number> {
    this.purgeIfExpired(key);
    return Promise.resolve(this.store.has(key) || this.sets.has(key) ? 1 : 0);
  }
  sscan(
    key: string,
    _cursor: string,
    _cmd?: string,
    _count?: number,
  ): Promise<[string, string[]]> {
    const set = this.sets.get(key) || new Set<string>();
    const arr = Array.from(set);
    return Promise.resolve(['0', arr]);
  }
  unlink(...keys: string[]): Promise<number> {
    let n = 0;
    for (const k of keys) {
      this.expiresAt.delete(k);
      if (this.store.delete(k)) n++;
    }
    return Promise.resolve(n);
  }
  del(...keys: string[]): Promise<number> {
    let n = 0;
    for (const k of keys) {
      this.expiresAt.delete(k);
      if (this.store.delete(k)) n++;
      const s = this.sets.get(k);
      if (s) {
        this.sets.delete(k);
        n++;
      }
    }
    return Promise.resolve(n);
  }
  sadd(key: string, member: string): Promise<number> {
    this.purgeIfExpired(key);
    let set = this.sets.get(key);
    if (!set) {
      set = new Set<string>();
      this.sets.set(key, set);
    }
    set.add(member);
    return Promise.resolve(1);
  }
  srem(key: string, member: string): Promise<number> {
    this.purgeIfExpired(key);
    const set = this.sets.get(key);
    if (!set) return Promise.resolve(0);
    const had = set.delete(member);
    return Promise.resolve(had ? 1 : 0);
  }
  scard(key: string): Promise<number> {
    this.purgeIfExpired(key);
    return Promise.resolve(this.sets.get(key)?.size || 0);
  }
  smembers(key: string): Promise<string[]> {
    this.purgeIfExpired(key);
    return Promise.resolve(Array.from(this.sets.get(key) || []));
  }
  scan(
    _cursor: string,
    _matchCmd?: string,
    match?: string,
    _countCmd?: string,
    _count?: number,
  ): Promise<[string, string[]]> {
    const keys = Array.from(this.store.keys()).filter((k) => {
      this.purgeIfExpired(k);
      if (!this.store.has(k)) return false;
      if (!match) return true;
      return redisKeyMatchesPattern(k, match);
    });
    return Promise.resolve(['0', keys]);
  }
  eval(
    script: string,
    numKeys: number,
    key: string,
    ...args: string[]
  ): Promise<number | string | null> {
    this.purgeIfExpired(key);

    // Idempotency quota reservation: mirror the atomic INCR + first-write
    // EXPIRE script used by Redis in development/test environments as well.
    if (
      numKeys === 1 &&
      args.length >= 1 &&
      script.includes('INCR') &&
      script.includes('EXPIRE')
    ) {
      const count = Number(this.store.get(key) || '0') + 1;
      this.store.set(key, String(count));
      if (count === 1) {
        const ttlSeconds = Number(args[0]);
        if (Number.isFinite(ttlSeconds) && ttlSeconds > 0) {
          this.expiresAt.set(key, Date.now() + ttlSeconds * 1000);
        }
      }
      return Promise.resolve(count);
    }

    // Support the common lock-release Lua script pattern:
    // if redis.call('GET', key) == value then redis.call('DEL', key) end
    if (numKeys === 1 && args.length >= 1 && script.includes('DEL')) {
      if (this.store.get(key) === args[0]) {
        this.store.delete(key);
        this.expiresAt.delete(key);
        return Promise.resolve(1);
      }

      return Promise.resolve(0);
    }

    // Support auth refresh token rotation (atomicConsumeRefreshToken):
    // GET key; if missing return false; DEL key; SREM setKey member; SETEX consumedKey ttl '1'; return val
    if (
      numKeys === 3 &&
      args.length >= 4 &&
      script.includes("redis.call('GET'") &&
      script.includes("redis.call('DEL'") &&
      script.includes("redis.call('SREM'") &&
      script.includes("redis.call('SETEX'")
    ) {
      const [setKey, consumedKey, tokenHash, tombstoneTtlRaw] = args;

      // In ioredis.eval usage here, keys are passed as positional args after numKeys.
      // This in-memory shim receives only the first key in `key`, and the remaining keys
      // are part of `args` (same order used by RedisService.atomicConsumeRefreshToken).
      // So remap based on expected call shape: eval(script, 3, key1, key2, key3, tokenHash, ttl)
      // => key1 = `key`, key2 = args[0], key3 = args[1], tokenHash = args[2], ttl = args[3].
      const refreshKey = key;
      const refreshSetKey = setKey;
      const consumedTokenKey = consumedKey;
      const ttlSeconds = Number(tombstoneTtlRaw);

      this.purgeIfExpired(refreshKey);
      const val = this.store.get(refreshKey);
      if (!val) {
        return Promise.resolve(null);
      }

      this.store.delete(refreshKey);
      this.expiresAt.delete(refreshKey);

      const set = this.sets.get(refreshSetKey);
      if (set) {
        set.delete(tokenHash);
      }

      if (Number.isFinite(ttlSeconds) && ttlSeconds > 0) {
        this.store.set(consumedTokenKey, '1');
        this.expiresAt.set(consumedTokenKey, Date.now() + ttlSeconds * 1000);
      } else {
        this.store.set(consumedTokenKey, '1');
        this.expiresAt.delete(consumedTokenKey);
      }

      return Promise.resolve(val);
    }

    // IMPORTANT:
    // We intentionally do NOT emulate arbitrary Lua scripts here.
    // Most security and rate-limit features depend on Redis eval being correct and atomic.
    // Returning a dummy value would silently turn protections into "allow all" (fail-open),
    // which is dangerous under load and during incidents.
    return Promise.reject(
      new Error('in_memory_redis_eval_not_supported_require_real_redis'),
    );
  }
  multi() {
    const ops: Array<() => Promise<unknown>> = [];
    const builder = {
      setex: (k: string, t: number, v: string) => {
        ops.push(() => this.setex(k, t, v));
        return builder;
      },
      sadd: (k: string, m: string) => {
        ops.push(() => this.sadd(k, m));
        return builder;
      },
      expire: (k: string, s: number) => {
        ops.push(() => this.expire(k, s));
        return builder;
      },
      del: (k: string) => {
        ops.push(() => this.del(k));
        return builder;
      },
      srem: (k: string, m: string) => {
        ops.push(() => this.srem(k, m));
        return builder;
      },
      exec: async () => {
        const results: unknown[] = [];
        for (const op of ops) {
          results.push(await op());
        }
        return results;
      },
    };
    return builder;
  }
  pipeline() {
    const ops: Array<() => Promise<unknown>> = [];
    const builder = {
      ttl: (key: string) => {
        ops.push(() => this.ttl(key));
        return builder;
      },
      del: (key: string) => {
        ops.push(() => this.del(key));
        return builder;
      },
      srem: (key: string, member: string) => {
        ops.push(() => this.srem(key, member));
        return builder;
      },
      exec: async () => {
        const results: Array<[null, unknown]> = [];
        for (const op of ops) {
          results.push([null, await op()]);
        }
        return results;
      },
    };
    return builder;
  }
  on(_event: string, _fn: (err: Error) => void) {}
}

/**
 * Cria um cliente Redis para o tier indicado.
 *
 * @param tier  Identificador do tier — usado apenas em log.
 * @param opts  Opções de fail-over: AUTH nunca pode usar InMemoryRedis em prod.
 */
async function makeRedisClient(
  tierLabel: string,
  connectionTier?: RedisConnectionTier,
  opts: {
    failClosedInProd?: boolean;
    failOpenInProd?: boolean;
    requiredPolicy?: 'noeviction' | 'allkeys-lru';
    commandTimeout?: boolean;
    keepRealClientOnBootstrapFailure?: boolean;
    strictPolicy?: boolean;
  } = {},
): Promise<Redis> {
  const redisDisabled = isRedisExplicitlyDisabled(process.env);
  const isProd = process.env.NODE_ENV === 'production';
  const allowInMemoryFallbackInProd = /^true$/i.test(
    process.env.REDIS_ALLOW_IN_MEMORY_FALLBACK_IN_PROD || '',
  );

  // Tier AUTH nunca pode usar InMemoryRedis em produção (dados de sessão são críticos)
  const tierFailClosed = opts.failClosedInProd ?? false;
  const tierFallbackInProd = Boolean(opts.failOpenInProd && !tierFailClosed);

  if (redisDisabled) {
    if (
      isProd &&
      ((!allowInMemoryFallbackInProd && !tierFallbackInProd) || tierFailClosed)
    ) {
      throw new Error(
        `[Redis:${tierLabel}] REDIS_DISABLED=true não é permitido em produção para este tier (${tierLabel}). Configure Redis corretamente.`,
      );
    }
    logger.warn(
      `[Redis:${tierLabel}] Redis disabled. Using in-memory fallback.`,
    );
    return new InMemoryRedis() as unknown as Redis;
  }

  const redisConnection = resolveRedisConnection(process.env, connectionTier);
  if (!redisConnection) {
    throw new Error(
      `[Redis:${tierLabel}] Redis deve ser configurado quando REDIS_DISABLED=false.`,
    );
  }

  const failOpenRequested = /^true$/i.test(
    process.env.REDIS_FAIL_OPEN ||
      (process.env.NODE_ENV === 'production' ? 'false' : 'true'),
  );

  if (!isProd && failOpenRequested && isLocalRedisConnection(redisConnection)) {
    logger.warn(
      `[Redis:${tierLabel}] Redis local ausente em desenvolvimento. Usando fallback em memória.`,
    );
    return new InMemoryRedis() as unknown as Redis;
  }

  const failOpen =
    (failOpenRequested || tierFallbackInProd) &&
    (!isProd || allowInMemoryFallbackInProd || tierFallbackInProd) &&
    !tierFailClosed;

  if (
    isProd &&
    failOpenRequested &&
    (!allowInMemoryFallbackInProd || tierFailClosed)
  ) {
    logger.error(
      `[Redis:${tierLabel}] REDIS_FAIL_OPEN=true ignorado em produção (fail-closed). ` +
        `Defina REDIS_ALLOW_IN_MEMORY_FALLBACK_IN_PROD=true para modo emergencial.`,
    );
  }

  const commandTimeoutMs =
    opts.commandTimeout === false ? undefined : resolveRedisCommandTimeoutMs();
  const connectionKey = buildRedisConnectionCacheKey(
    redisConnection,
    commandTimeoutMs,
  );
  const strictPolicy = opts.strictPolicy !== false;
  const existingBootstrapPromise =
    sharedRedisBootstrapPromises.get(connectionKey);

  if (existingBootstrapPromise) {
    let sharedClient: Redis | undefined;
    try {
      sharedClient = await existingBootstrapPromise;
    } catch {
      sharedRedisBootstrapPromises.delete(connectionKey);
    }

    if (sharedClient) {
      if (await canReuseSharedRedisClient(sharedClient)) {
        try {
          await assertRedisEvictionPolicy(
            sharedClient,
            tierLabel,
            opts.requiredPolicy,
            isProd,
            strictPolicy,
          );
          logger.log(
            `[Redis:${tierLabel}] reusing shared bootstrap for ${redisConnection.source} ${redisConnection.host}:${redisConnection.port}`,
          );
          return sharedClient;
        } catch (error) {
          sharedRedisBootstrapPromises.delete(connectionKey);
          const message =
            error instanceof Error ? error.message : String(error);
          logger.error(
            `❌ [Redis:${tierLabel}] unavailable at bootstrap: ${message}`,
          );
          if (opts.keepRealClientOnBootstrapFailure && isProd) {
            logger.warn(
              `[Redis:${tierLabel}] mantendo cliente real indisponível para reconexão automática; erros serão tratados como miss.`,
            );
            return sharedClient;
          }
          if (!failOpen) {
            throw error;
          }

          logger.warn(
            `⚠️ [Redis:${tierLabel}] REDIS_FAIL_OPEN ativo: fallback para in-memory.`,
          );
          return new InMemoryRedis() as unknown as Redis;
        }
      }

      sharedRedisBootstrapPromises.delete(connectionKey);
      logger.warn(
        `[Redis:${tierLabel}] shared client was already closed. Bootstrapping a new client.`,
      );
    }
  }

  const bootstrapPromise = bootstrapRealRedisClient(
    tierLabel,
    redisConnection,
    commandTimeoutMs,
    opts.keepRealClientOnBootstrapFailure && isProd ? 1 : undefined,
  );
  sharedRedisBootstrapPromises.set(connectionKey, bootstrapPromise);

  let client: Redis | undefined;
  try {
    client = await bootstrapPromise;
    await assertRedisEvictionPolicy(
      client,
      tierLabel,
      opts.requiredPolicy,
      isProd,
      strictPolicy,
    );
    return client;
  } catch (error) {
    sharedRedisBootstrapPromises.delete(connectionKey);
    const bootstrapClient =
      client ??
      (error instanceof RedisBootstrapError ? error.client : undefined);

    if (opts.keepRealClientOnBootstrapFailure && isProd && bootstrapClient) {
      sharedRedisBootstrapPromises.set(
        connectionKey,
        Promise.resolve(bootstrapClient),
      );
      logger.warn(
        `[Redis:${tierLabel}] mantendo cliente real indisponível para reconexão automática; erros serão tratados como miss.`,
      );
      return bootstrapClient;
    }

    if (bootstrapClient) {
      try {
        bootstrapClient.disconnect();
      } catch {
        // noop
      }
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.error(
      `❌ [Redis:${tierLabel}] unavailable at bootstrap: ${message}`,
    );
    if (!failOpen) {
      throw error;
    }

    logger.warn(
      `⚠️ [Redis:${tierLabel}] REDIS_FAIL_OPEN ativo: fallback para in-memory.`,
    );
    return new InMemoryRedis() as unknown as Redis;
  }
}

/**
 * Redis principal — locks, quotas, heartbeat e estado operacional.
 */
export const redisProvider: Provider = {
  provide: REDIS_CLIENT,
  useFactory: () =>
    makeRedisClient('main', undefined, {
      failClosedInProd: true,
      requiredPolicy: 'noeviction',
    }),
};

/**
 * P1 — Tier de autenticação/sessão.
 * Usado por: TokenRevocationService e AuthRedisService (refresh tokens).
 * Política recomendada no servidor: maxmemory-policy noeviction
 * Nunca usa InMemoryRedis em produção (fail-closed).
 */
export const redisAuthProvider: Provider = {
  provide: REDIS_CLIENT_AUTH,
  useFactory: () =>
    makeRedisClient('auth', 'auth', {
      failClosedInProd: true,
      requiredPolicy: 'noeviction',
    }),
};

/**
 * P1 — Tier de cache recalculável.
 * Usado por dashboards, catálogos e snapshots.
 * Política recomendada no servidor: maxmemory-policy allkeys-lru
 * Fail-open aceitável (dados podem ser recalculados).
 */
export const redisCacheProvider: Provider = {
  provide: REDIS_CLIENT_CACHE,
  useFactory: () =>
    makeRedisClient('cache', 'cache', {
      requiredPolicy: 'allkeys-lru',
      keepRealClientOnBootstrapFailure: true,
      strictPolicy: false,
    }),
};

/**
 * Tier de rate limiting e idempotência.
 * Política recomendada: noeviction. Em produção, falha fechado para impedir
 * bypass de controles de abuso quando o Redis estiver indisponível.
 */
export const redisRateLimitProvider: Provider = {
  provide: REDIS_CLIENT_RATE_LIMIT,
  useFactory: () =>
    makeRedisClient('rate-limit', 'rateLimit', {
      failClosedInProd: true,
      requiredPolicy: 'noeviction',
    }),
};

/**
 * P1 — Tier de fila (reservado para uso futuro isolado).
 * BullMQ já cria sua própria conexão via BullModule.forRoot({ connection: ... })
 * no AppModule. Este provider expõe o mesmo pool para diagnósticos/admin.
 * Política recomendada no servidor: maxmemory-policy noeviction
 */
export const redisQueueProvider: Provider = {
  provide: REDIS_CLIENT_QUEUE,
  useFactory: () =>
    makeRedisClient('queue', 'queue', {
      failClosedInProd: true,
      requiredPolicy: 'noeviction',
      commandTimeout: false,
    }),
};

/**
 * Conexão BullMQ dedicada.
 * BullMQ exige `maxRetriesPerRequest=null` nas conexões usadas por workers.
 * Reaproveitamos o bootstrap do tier queue e duplicamos só a configuração
 * necessária para a camada de filas.
 */
export const redisBullMqProvider: Provider = {
  provide: REDIS_CLIENT_BULLMQ,
  inject: [REDIS_CLIENT_QUEUE],
  useFactory: async (queueClient: Redis) => {
    // When REDIS_DISABLED=true, the queue tier intentionally uses the
    // in-memory compatibility client. BullMQ is disabled in that mode, so
    // there is no real connection to duplicate. The provider still resolves
    // because RedisModule is global and shutdown services inject this token.
    if (
      typeof (queueClient as unknown as { duplicate?: unknown }).duplicate !==
      'function'
    ) {
      logger.warn(
        '[Redis:bullmq] Redis disabled; using the queue compatibility client without BullMQ.',
      );
      return queueClient;
    }

    const bullmqClient = queueClient.duplicate({
      maxRetriesPerRequest: null,
      // A queue connection must never inherit REDIS_COMMAND_TIMEOUT_MS from
      // another tier. Long-running BullMQ commands are allowed to wait.
      commandTimeout: undefined,
    });

    bullmqClient.on('error', (err) => {
      logger.error(`[Redis:bullmq] connection error: ${err.message}`);
    });
    bullmqClient.on('close', () => {
      logger.warn(`[Redis:bullmq] connection closed. Waiting for reconnect.`);
    });
    bullmqClient.on('reconnecting', (delay: number) => {
      logger.warn(`[Redis:bullmq] reconnect scheduled in ${delay}ms.`);
    });
    bullmqClient.on('ready', () => {
      logger.log(`[Redis:bullmq] client ready.`);
    });
    bullmqClient.on('end', () => {
      logger.warn(`[Redis:bullmq] connection ended.`);
    });

    try {
      await connectRedisWithBootstrapRetry(
        bullmqClient,
        logger,
        process.env.NODE_ENV === 'production',
      );
      logger.log(`✅ [Redis:bullmq] connected`);
      return bullmqClient;
    } catch (error) {
      try {
        bullmqClient.disconnect();
      } catch {
        // noop
      }
      throw error;
    }
  },
};
