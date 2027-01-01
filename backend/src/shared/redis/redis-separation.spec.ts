import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Redis cache separado', () => {
  it('mantém cache recalculável em serviço sem persistência', () => {
    const compose = readFileSync(
      join(__dirname, '../../../../deploy/compose.yml'),
      'utf8',
    );
    const entrypoint = readFileSync(
      join(__dirname, '../../../../deploy/redis/entrypoint.sh'),
      'utf8',
    );

    expect(compose).toContain('redis-cache:');
    expect(compose).toContain(
      'REDIS_CACHE_URL: redis://sgs_app:${REDIS_PASSWORD:?}@redis-cache:6379',
    );
    expect(compose).toContain('REDIS_MAXMEMORY_POLICY: allkeys-lru');
    expect(compose).toContain('REDIS_APPENDONLY: "no"');
    expect(entrypoint).toContain('--save ""');
  });

  it('não coloca estado operacional no cliente de cache', () => {
    const redisService = readFileSync(
      join(__dirname, 'redis.service.ts'),
      'utf8',
    );
    const workerHeartbeat = readFileSync(
      join(__dirname, 'worker-heartbeat.service.ts'),
      'utf8',
    );
    const tenantQuota = readFileSync(
      join(__dirname, '../queue/tenant-quota.service.ts'),
      'utf8',
    );
    const dashboardCache = readFileSync(
      join(__dirname, '../cache/dashboard-cache.service.ts'),
      'utf8',
    );

    expect(redisService).toContain('@Inject(REDIS_CLIENT)');
    expect(workerHeartbeat).toContain('RedisService');
    expect(tenantQuota).toContain('RedisService');
    expect(dashboardCache).toContain('CacheRedisService');
    expect(dashboardCache).not.toContain(
      'private readonly redisService: RedisService',
    );
  });
});
