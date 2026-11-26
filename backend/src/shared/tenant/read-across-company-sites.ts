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
