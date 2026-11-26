import type { DataSource } from 'typeorm';
import type { DbTimingsService } from '../database/db-timings.service';
import { TenantDbContextService } from '../database/tenant-db-context.service';
import { readAcrossCompanySites } from './read-across-company-sites';
import { TenantService, type TenantContext } from './tenant.service';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const SITE_ID = '33333333-3333-4333-8333-333333333333';

const siteUser: TenantContext = {
  companyId: COMPANY_ID,
  isSuperAdmin: false,
  userId: USER_ID,
  siteId: SITE_ID,
  siteScope: 'single',
};

describe('readAcrossCompanySites', () => {
  it('amplia só a obra, dentro da callback, e devolve o contexto original', async () => {
    const tenantService = new TenantService();

    await tenantService.run(siteUser, async () => {
      const during = await readAcrossCompanySites(
        tenantService,
        COMPANY_ID,
        async () => {
          await Promise.resolve();
          return tenantService.getContext();
        },
      );

      expect(during).toEqual({
        companyId: COMPANY_ID,
        isSuperAdmin: false,
        siteScope: 'all',
      });
      expect(tenantService.getContext()).toBe(siteUser);
    });
  });

  it('reconfigura a conexão do banco para a leitura e a restaura em seguida', async () => {
    const tenantService = new TenantService();
    const client = {
      query: jest.fn<Promise<unknown>, [string, unknown[]]>(() =>
        Promise.resolve({}),
      ),
      release: jest.fn(),
    };
    const pool = {
      connect: jest.fn(
        (callback: (error: null, pgClient: typeof client) => void) =>
          callback(null, client),
      ),
    };
    const rlsContext = new TenantDbContextService(
      {
        isInitialized: true,
        options: { type: 'postgres' },
        driver: { master: pool },
      } as unknown as DataSource,
      tenantService,
      {
        recordBorrowWait: jest.fn(),
        recordRlsContextSet: jest.fn(),
        isEnabled: () => false,
      } as unknown as DbTimingsService,
    );
    await rlsContext.onApplicationBootstrap();
    const borrow = async () => {
      const connection = await (
        pool.connect as unknown as () => Promise<typeof client>
      )();
      connection.release();
    };

    await tenantService.run(siteUser, async () => {
      await borrow();
      await readAcrossCompanySites(tenantService, COMPANY_ID, borrow);
      await borrow();
    });

    // Parâmetros do `set_config`: empresa, bypass, usuário, obra, obras, escopo.
    const sessions = client.query.mock.calls.map(([, params]) =>
      params.slice(0, 6),
    );
    expect(sessions).toEqual([
      [COMPANY_ID, 'false', USER_ID, SITE_ID, SITE_ID, 'single'],
      [COMPANY_ID, 'false', '', '', '', 'all'],
      [COMPANY_ID, 'false', USER_ID, SITE_ID, SITE_ID, 'single'],
    ]);
  });
});
