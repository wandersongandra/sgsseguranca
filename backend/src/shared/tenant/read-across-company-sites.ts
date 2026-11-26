import type { DataSource, QueryRunner } from 'typeorm';
import type { TenantService } from './tenant.service';

/**
 * Executa uma leitura com visão de todas as obras da empresa. A RLS por obra
 * esconde as linhas de outras obras, mas o número de um documento é único na
 * empresa inteira. A empresa continua isolada pela RLS e não há bypass.
 *
 * Use só quando as linhas lidas não voltam para o usuário. Gravações ficam fora
 * da callback, no escopo original.
 */
export function readAcrossCompanySites<T>(
  tenantService: Pick<TenantService, 'run'>,
  companyId: string,
  read: () => Promise<T>,
): Promise<T> {
  return tenantService.run(
    { companyId, isSuperAdmin: false, siteScope: 'all' },
    read,
  );
}

/**
 * Variante de `readAcrossCompanySites` que força a leitura no nó primary
 * (master) quando `DATABASE_REPLICA_URL` está configurada.
 *
 * Geradores de número sequencial precisam enxergar linhas recém-inseridas
 * que a réplica pode ainda não ter replicado. Sem isso, duas criações quase
 * simultâneas calculam o mesmo número e uma delas falha com 23505.
 *
 * O contexto RLS continua sendo injetado pelo `TenantDbContextService` no
 * momento em que `qr.connect()` chama o pool hook patcheado, lendo o
 * AsyncLocalStorage do escopo `readAcrossCompanySites`.
 */
export async function readFromMasterAcrossCompanySites<T>(
  dataSource: DataSource,
  tenantService: Pick<TenantService, 'run'>,
  companyId: string,
  read: (qr: QueryRunner) => Promise<T>,
): Promise<T> {
  return readAcrossCompanySites(tenantService, companyId, async () => {
    const qr = dataSource.createQueryRunner('master');
    await qr.connect();
    try {
      return await read(qr);
    } finally {
      await qr.release();
    }
  });
}
