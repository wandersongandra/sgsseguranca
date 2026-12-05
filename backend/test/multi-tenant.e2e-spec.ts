import { randomUUID } from 'node:crypto';
import { Role } from '../src/modules/auth/enums/roles.enum';
import { createApr } from './factories/apr.factory';
import { TestApp, type LoginSession } from './helpers/test-app';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

type AprSummary = { id?: string; titulo?: string };

function readAprList(body: unknown): AprSummary[] {
  if (!body || typeof body !== 'object') {
    return [];
  }

  const data = Array.isArray(body)
    ? body
    : (body as { data?: unknown }).data;
  return Array.isArray(data) ? (data as AprSummary[]) : [];
}

describeE2E('Multi-Tenant E2E Tests', () => {
  let testApp: TestApp;
  let adminA: LoginSession;
  let adminB: LoginSession;
  let superAdmin: LoginSession;
  let aprA: { id: string; status: string; titulo: string };
  let aprB: { id: string; status: string; titulo: string };

  beforeAll(async () => {
    testApp = await TestApp.create();
    await testApp.resetDatabase();

    const tenantA = testApp.getTenant('tenantA');
    const tenantB = testApp.getTenant('tenantB');
    const techA = testApp.getUser('tenantA', Role.TST);
    const techB = testApp.getUser('tenantB', Role.TST);
    adminA = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantA');
    adminB = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantB');

    aprA = await createApr(testApp, adminA, {
      numero: 'E2E-' + randomUUID() + '-A',
      titulo: 'Synthetic Tenant A APR',
      siteId: tenantA.siteId,
      elaboradorId: techA.id,
    });
    aprB = await createApr(testApp, adminB, {
      numero: 'E2E-' + randomUUID() + '-B',
      titulo: 'Synthetic Tenant B APR',
      siteId: tenantB.siteId,
      elaboradorId: techB.id,
    });

    const platformAdmin = testApp.getUser('tenantA', Role.SUPER_ADMIN);
    await testApp.setupQuery(
      'UPDATE users SET company_id = NULL WHERE id = $1',
      [platformAdmin.id],
    );
    superAdmin = await testApp.loginAs(Role.SUPER_ADMIN, 'tenantA');
  });

  afterAll(async () => {
    if (testApp) {
      await testApp.close();
    }
  });

  it('Empresa A não pode ver dados da Empresa B', async () => {
    const response = await testApp
      .request()
      .get('/aprs')
      .set(testApp.authHeaders(adminA));

    expect(response.status).toBe(200);
    const data = readAprList(response.body);
    expect(data).toHaveLength(1);
    expect(data[0].id).toBe(aprA.id);
    expect(data.some((item) => item.id === aprB.id)).toBe(false);
  });

  it('Empresa B não pode ver dados da Empresa A', async () => {
    const response = await testApp
      .request()
      .get('/aprs')
      .set(testApp.authHeaders(adminB));

    expect(response.status).toBe(200);
    const data = readAprList(response.body);
    expect(data).toHaveLength(1);
    expect(data[0].id).toBe(aprB.id);
    expect(data.some((item) => item.id === aprA.id)).toBe(false);
  });

  it('Mesmo sem filtro manual, banco deve bloquear (sem tenant definido)', async () => {
    const rows = await testApp.dataSource.query<unknown[]>(
      'SELECT id FROM aprs',
    );

    expect(Array.isArray(rows)).toBe(true);
    expect(rows).toHaveLength(0);
  });

  it('Super Admin sem tenant explícito recebe 401', async () => {
    const response = await testApp
      .request()
      .get('/aprs')
      .set({
        Authorization: 'Bearer ' + superAdmin.accessToken,
      });

    expect(response.status).toBe(401);
  });
});
