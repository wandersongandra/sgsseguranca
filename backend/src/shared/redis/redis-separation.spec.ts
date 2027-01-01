import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Redis cache separado', () => {
  it('mantém cache recalculável em serviço sem persistência', () => {
    const compose = readFileSync(
      join(__dirname, '../../../../deploy/compose.yml'),
      'utf8',
    );

    expect(compose).toContain('redis-cache:');
    expect(compose).toContain(
      'REDIS_CACHE_URL: redis://sgs_app:${REDIS_PASSWORD:?}@redis-cache:6379',
    );
    expect(compose).toContain('REDIS_MAXMEMORY_POLICY: allkeys-lru');
    expect(compose).toContain('REDIS_APPENDONLY: "no"');
  });
});
