import { test, expect } from './module-test';
import { readFileSync } from 'node:fs';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';
import { recordModuleCases } from './helpers/module-report';
import { requireLocalApiOrigin, requireRunnerEnv } from './helpers/auth-bootstrap';

type SiteRecord = {
  id?: unknown;
  nome?: unknown;
  company_id?: unknown;
};

function readRuntimeEnv(filePath: string): Record<string, string> {
  return Object.fromEntries(
    readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter((line: string) => line && !line.startsWith('#'))
      .map((line: string) => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
      }),
  );
}

function requireRuntimeValue(runtime: Record<string, string>, name: string): string {
  const value = runtime[name];
  if (!value?.trim()) {
    throw new Error('Required synthetic runtime setting is missing: ' + name);
  }
  return value;
}

function assertDeniedWithoutTenantData(
  status: number,
  payload: unknown,
  forbiddenSiteName: string,
  forbiddenCompanyId: string,
  acceptedStatuses: number[] = [403, 404],
): void {
  expect(acceptedStatuses).toContain(status);
  const serialized =
    payload && typeof payload === 'object' ? JSON.stringify(payload) : String(payload ?? '');
  expect(serialized).not.toContain(forbiddenSiteName);
  expect(serialized).not.toContain(forbiddenCompanyId);
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    expect(payload).not.toHaveProperty('company_id');
    expect(payload).not.toHaveProperty('nome');
    expect(payload).not.toHaveProperty('site');
  }
}

async function readJson(response: import('@playwright/test').APIResponse): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

test('TST tenant isolation has same-tenant controls and blocks cross-tenant site IDOR', async ({
  modulePage,
}) => {
  const page = modulePage;
  const apiOrigin = requireLocalApiOrigin();
  const runtime = readRuntimeEnv(requireRunnerEnv('SGS_CI_ENV_FILE'));
  const expectedCompanyAId = requireRuntimeValue(runtime, 'LOADTEST_COMPANY_ID');
  const siteAId = requireRuntimeValue(runtime, 'LOADTEST_SITE_ID');
  const companyBId = requireRuntimeValue(runtime, 'LOADTEST_COMPANY_TWO_ID');
  const siteBId = requireRuntimeValue(runtime, 'LOADTEST_SITE_TWO_ID');
  let authorization = '';
  let diagnosticStage = 'tst_session';
  const onRequest = (request: import('@playwright/test').Request) => {
    if (!authorization && new URL(request.url()).origin === apiOrigin) {
      const value = request.headers()['authorization'] || '';
      if (value.startsWith('Bearer ')) authorization = value;
    }
  };
  page.on('request', onRequest);

  const cases: Record<string, 'PASS' | 'FAIL'> = {};
  try {
    const sessionResponsePromise = page.waitForResponse(
      (response) => new URL(response.url()).pathname.endsWith('/auth/me'),
      { timeout: 20_000 },
    );
    await page.goto('/dashboard');
    const sessionResponse = await sessionResponsePromise;
    expect(sessionResponse.status()).toBe(200);
    expect(authorization.startsWith('Bearer ')).toBe(true);
    const session = await sessionResponse.json();
    const companyAId =
      typeof session.user?.company_id === 'string' ? session.user.company_id : '';
    expect(companyAId).toBe(expectedCompanyAId);

    const authHeaders = {
      authorization,
      'x-company-id': companyAId,
    };

    diagnosticStage = 'tst_sites_ui_navigation';
    await page.goto('/dashboard/sites');
    diagnosticStage = 'tst_sites_ui_heading';
    await expect(page.getByRole('heading', { name: 'Obras/Setores' })).toBeVisible();
    diagnosticStage = 'tst_sites_ui_site_a';
    await expect(page.getByText('SGS_LOADTEST_SYNTHETIC Site A', { exact: true })).toBeVisible();
    diagnosticStage = 'tst_sites_ui_site_b';
    await expect(
      page.getByText('SGS_LOADTEST_SYNTHETIC Site B', { exact: true }),
    ).toHaveCount(0);
    cases['rbac.tst-same-tenant-ui-list'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_sites_read';
    const siteAResponse = await page.request.get(
      apiOrigin + '/sites/' + encodeURIComponent(siteAId),
      { headers: authHeaders, timeout: 20_000 },
    );
    expect(siteAResponse.status()).toBe(200);
    const siteA = (await readJson(siteAResponse)) as SiteRecord;
    expect(siteA.id).toBe(siteAId);
    expect(siteA.company_id).toBe(companyAId);
    cases['rbac.tst-same-tenant-api-read'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_sites_crud';
    const csrfResponse = await page.request.get(apiOrigin + '/auth/csrf');
    expect(csrfResponse.status()).toBe(200);
    const csrfPayload = await readJson(csrfResponse);
    const csrfToken =
      csrfPayload &&
      typeof csrfPayload === 'object' &&
      'csrfToken' in csrfPayload &&
      typeof csrfPayload.csrfToken === 'string'
        ? csrfPayload.csrfToken
        : '';
    expect(csrfToken).toBeTruthy();
    const mutationHeaders = { ...authHeaders, 'x-csrf-token': csrfToken };

    const createdResponse = await page.request.post(apiOrigin + '/sites', {
      headers: mutationHeaders,
      data: { nome: 'SGS CI TST tenant A ' + Date.now(), local: 'runner efêmero' },
      timeout: 20_000,
    });
    expect(createdResponse.status()).toBe(201);
    const created = (await readJson(createdResponse)) as SiteRecord;
    expect(typeof created.id).toBe('string');
    expect(created.company_id).toBe(companyAId);

    const createdId = String(created.id);
    const createdRead = await page.request.get(
      apiOrigin + '/sites/' + encodeURIComponent(createdId),
      { headers: authHeaders, timeout: 20_000 },
    );
    expect(createdRead.status()).toBe(200);
    expect(((await readJson(createdRead)) as SiteRecord).id).toBe(createdId);

    const updatedResponse = await page.request.patch(
      apiOrigin + '/sites/' + encodeURIComponent(createdId),
      {
        headers: mutationHeaders,
        data: { nome: 'SGS CI TST tenant A atualizado ' + Date.now() },
        timeout: 20_000,
      },
    );
    expect(updatedResponse.status()).toBe(200);
    expect(((await readJson(updatedResponse)) as SiteRecord).company_id).toBe(companyAId);

    const removedResponse = await page.request.delete(
      apiOrigin + '/sites/' + encodeURIComponent(createdId),
      { headers: mutationHeaders, timeout: 20_000 },
    );
    expect(removedResponse.status()).toBe(200);
    const removedRead = await page.request.get(
      apiOrigin + '/sites/' + encodeURIComponent(createdId),
      { headers: authHeaders, timeout: 20_000 },
    );
    expect(removedRead.status()).toBe(404);
    cases['rbac.tst-same-tenant-api-create-read-update-delete'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_cross_tenant_read';
    const siteBName = 'SGS_LOADTEST_SYNTHETIC Site B';

    const crossTenantRead = await page.request.get(
      apiOrigin + '/sites/' + encodeURIComponent(siteBId),
      { headers: authHeaders, timeout: 20_000 },
    );
    assertDeniedWithoutTenantData(
      crossTenantRead.status(),
      await readJson(crossTenantRead),
      siteBName,
      companyBId,
    );
    cases['rbac.tst-cross-tenant-site-read'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_cross_tenant_list';
    const crossTenantList = await page.request.get(
      apiOrigin + '/sites?page=1&limit=100',
      { headers: authHeaders, timeout: 20_000 },
    );
    expect(crossTenantList.status()).toBe(200);
    const sitePage = (await readJson(crossTenantList)) as { data?: SiteRecord[] };
    expect(Array.isArray(sitePage.data)).toBe(true);
    expect(
      sitePage.data?.some((site) => site.id === siteAId),
    ).toBe(true);
    expect(sitePage.data?.some((site) => site.id === siteBId)).toBe(false);
    expect(sitePage.data?.every((site) => site.company_id === companyAId)).toBe(true);
    cases['rbac.tst-cross-tenant-site-list'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_cross_mutation';
    const crossTenantUpdate = await page.request.patch(
      apiOrigin + '/sites/' + encodeURIComponent(siteBId),
      {
        headers: mutationHeaders,
        data: { nome: 'SGS CI unauthorized tenant mutation' },
        timeout: 20_000,
      },
    );
    assertDeniedWithoutTenantData(
      crossTenantUpdate.status(),
      await readJson(crossTenantUpdate),
      siteBName,
      companyBId,
    );
    cases['rbac.tst-cross-tenant-site-update'] = 'PASS';
    await recordModuleCases(cases);

    const crossTenantDelete = await page.request.delete(
      apiOrigin + '/sites/' + encodeURIComponent(siteBId),
      { headers: mutationHeaders, timeout: 20_000 },
    );
    assertDeniedWithoutTenantData(
      crossTenantDelete.status(),
      await readJson(crossTenantDelete),
      siteBName,
      companyBId,
    );
    cases['rbac.tst-cross-tenant-site-delete'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_header_spoof';
    const spoofedHeaderList = await page.request.get(apiOrigin + '/sites?page=1&limit=100', {
      headers: { ...authHeaders, 'x-company-id': companyBId },
      timeout: 20_000,
    });
    if ([400, 403, 404].includes(spoofedHeaderList.status())) {
      assertDeniedWithoutTenantData(
        spoofedHeaderList.status(),
        await readJson(spoofedHeaderList),
        siteBName,
        companyBId,
        [400, 403, 404],
      );
    } else {
      expect(spoofedHeaderList.status()).toBe(200);
      const spoofedPage = (await readJson(spoofedHeaderList)) as { data?: SiteRecord[] };
      expect(Array.isArray(spoofedPage.data)).toBe(true);
      expect(
        spoofedPage.data?.some((site) => site.id === siteAId),
      ).toBe(true);
      expect(spoofedPage.data?.some((site) => site.id === siteBId)).toBe(false);
      expect(spoofedPage.data?.every((site) => site.company_id === companyAId)).toBe(true);
    }
    cases['rbac.tst-cross-tenant-header-spoof'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_query_spoof';
    for (const query of [
      'companyId=' + encodeURIComponent(companyBId),
      'tenantId=' + encodeURIComponent(companyBId),
      'company_id=' + encodeURIComponent(companyBId),
    ]) {
      const manipulatedQuery = await page.request.get(
        apiOrigin + '/sites?page=1&limit=100&' + query,
        { headers: authHeaders, timeout: 20_000 },
      );
      if (manipulatedQuery.status() === 200) {
        const manipulatedPage = (await readJson(manipulatedQuery)) as { data?: SiteRecord[] };
        expect(Array.isArray(manipulatedPage.data)).toBe(true);
        expect(
          manipulatedPage.data?.some((site) => site.id === siteAId),
        ).toBe(true);
        expect(manipulatedPage.data?.some((site) => site.id === siteBId)).toBe(false);
        expect(manipulatedPage.data?.every((site) => site.company_id === companyAId)).toBe(true);
      } else {
        expect([400, 403, 404]).toContain(manipulatedQuery.status());
        assertDeniedWithoutTenantData(
          manipulatedQuery.status(),
          await readJson(manipulatedQuery),
          siteBName,
          companyBId,
          [400, 403, 404],
        );
      }
    }
    cases['rbac.tst-cross-tenant-query-spoof'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_body_spoof';
    for (const body of [
      { nome: 'SGS CI forged company_id', company_id: companyBId },
      { nome: 'SGS CI forged companyId', companyId: companyBId },
      { nome: 'SGS CI forged tenantId', tenantId: companyBId },
    ]) {
      const forgedCreate = await page.request.post(apiOrigin + '/sites', {
        headers: mutationHeaders,
        data: body,
        timeout: 20_000,
      });
      const forgedPayload = (await readJson(forgedCreate)) as SiteRecord | null;
      if (forgedCreate.status() === 201) {
        expect(typeof forgedPayload?.id).toBe('string');
        expect(forgedPayload?.company_id).toBe(companyAId);
        const cleanup = await page.request.delete(
          apiOrigin + '/sites/' + encodeURIComponent(String(forgedPayload?.id)),
          { headers: mutationHeaders, timeout: 20_000 },
        );
        expect(cleanup.status()).toBe(200);
      } else {
        expect([400, 403]).toContain(forgedCreate.status());
        assertDeniedWithoutTenantData(
          forgedCreate.status(),
          forgedPayload,
          siteBName,
          companyBId,
          [400, 403],
        );
      }
    }
    cases['rbac.tst-cross-tenant-body-spoof'] = 'PASS';

    await recordModuleCases(cases);
  } catch (error) {
    cases['rbac.tst-same-tenant-ui-list'] = 'FAIL';
    await recordModuleCases(cases);
    process.stderr.write(
      '[module-access-diagnostics] stage=' + diagnosticStage + '\n',
    );
    throw error;
  } finally {
    page.off('request', onRequest);
  }
});

test.afterEach(async ({ modulePage }, testInfo) => {
  await writeFailureArtifacts(
    modulePage,
    testInfo,
    externalRequestAttempts(modulePage.context()).length > 0,
  );
  assertNoExternalRequestAttempts(modulePage.context());
});
