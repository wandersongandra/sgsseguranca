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

type DenialResponseClassification =
  | 'safe'
  | 'unexpected_status'
  | 'site_name_reflected'
  | 'tenant_id_reflected'
  | 'site_record_field_reflected';

type QuerySpoofDiagnostic = {
  field: 'companyId' | 'tenantId' | 'company_id';
  status: number;
  rows: number;
  siteA: boolean;
  siteB: boolean;
  tenantMismatch: boolean;
  denial: DenialResponseClassification | 'not_denied';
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
  forbiddenCompanyId?: string,
  acceptedStatuses: number[] = [403, 404],
): void {
  expect(
    classifyDeniedResponse(
      status,
      payload,
      forbiddenSiteName,
      forbiddenCompanyId,
      acceptedStatuses,
    ),
  ).toBe('safe');
}

function classifyDeniedResponse(
  status: number,
  payload: unknown,
  forbiddenSiteName: string,
  forbiddenCompanyId?: string,
  acceptedStatuses: number[] = [403, 404],
): DenialResponseClassification {
  if (!acceptedStatuses.includes(status)) return 'unexpected_status';
  const serialized =
    payload && typeof payload === 'object' ? JSON.stringify(payload) : String(payload ?? '');
  if (serialized.includes(forbiddenSiteName)) return 'site_name_reflected';
  if (forbiddenCompanyId && serialized.includes(forbiddenCompanyId)) {
    return 'tenant_id_reflected';
  }
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    if (['company_id', 'nome', 'site'].some((key) => key in payload)) {
      return 'site_record_field_reflected';
    }
  }
  return 'safe';
}

async function readJson(response: import('@playwright/test').APIResponse): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function classifySitesApiRoute(url: string): 'auth_me' | 'sites' | 'other' {
  const pathname = new URL(url).pathname;
  if (pathname.endsWith('/auth/me')) return 'auth_me';
  if (/\/sites(?:\/[^/]+)?$/.test(pathname)) return 'sites';
  return 'other';
}

const moduleCaseByStage: Record<string, string> = {
  tst_session: 'rbac.tst-session',
  tst_sites_ui_navigation: 'rbac.tst-same-tenant-ui-list',
  tst_sites_ui_heading: 'rbac.tst-same-tenant-ui-list',
  tst_sites_ui_site_a: 'rbac.tst-same-tenant-ui-list',
  tst_sites_ui_site_b: 'rbac.tst-same-tenant-ui-list',
  tst_sites_ui_site_out_of_scope: 'rbac.tst-same-tenant-ui-list',
  tst_sites_read: 'rbac.tst-same-tenant-api-read',
  tst_sites_update_retention: 'rbac.tst-same-tenant-api-update-retention',
  tst_cross_tenant_read: 'rbac.tst-cross-tenant-site-read',
  tst_same_tenant_out_of_scope_read: 'rbac.tst-same-tenant-api-read',
  tst_cross_tenant_list: 'rbac.tst-cross-tenant-site-list',
  tst_cross_mutation: 'rbac.tst-cross-tenant-site-update-delete',
  tst_cross_tenant_delete: 'rbac.tst-cross-tenant-site-delete',
  tst_same_tenant_out_of_scope_update: 'rbac.tst-cross-tenant-site-update',
  tst_same_tenant_out_of_scope_delete: 'rbac.tst-cross-tenant-site-delete',
  tst_header_spoof: 'rbac.tst-cross-tenant-header-spoof',
  tst_query_spoof: 'rbac.tst-cross-tenant-query-spoof',
  tst_body_spoof: 'rbac.tst-cross-tenant-body-spoof',
};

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
  const siteOutOfScopeId = requireRuntimeValue(runtime, 'LOADTEST_SITE_OUT_OF_SCOPE_ID');
  let authorization = '';
  let diagnosticStage = 'tst_session';
  let sitesNavigationStartedAt: number | null = null;
  let sitesNavigationDurationMs: number | null = null;
  let sitesHeadingWaitStartedAt: number | null = null;
  let sitesHeadingWaitMs: number | null = null;
  const querySpoofDiagnostics: QuerySpoofDiagnostic[] = [];
  const sitesApiTimings: Array<{
    route: 'auth_me' | 'sites' | 'other';
    status: number | 'request_failed';
    durationMs: number | null;
  }> = [];
  const sitesApiRequestStartedAt = new WeakMap<
    import('@playwright/test').Request,
    number
  >();
  const onRequest = (request: import('@playwright/test').Request) => {
    if (!authorization && new URL(request.url()).origin === apiOrigin) {
      const value = request.headers()['authorization'] || '';
      if (value.startsWith('Bearer ')) authorization = value;
    }
  };
  const onSitesApiRequest = (request: import('@playwright/test').Request) => {
    if (sitesNavigationStartedAt === null) return;
    const requestUrl = new URL(request.url());
    if (requestUrl.origin === apiOrigin) {
      sitesApiRequestStartedAt.set(request, Date.now());
    }
  };
  const onSitesApiResponse = (
    response: import('@playwright/test').Response,
  ) => {
    const request = response.request();
    const startedAt = sitesApiRequestStartedAt.get(request);
    if (startedAt === undefined || sitesApiTimings.length >= 40) return;
    sitesApiTimings.push({
      route: classifySitesApiRoute(response.url()),
      status: response.status(),
      durationMs: Date.now() - startedAt,
    });
  };
  const onSitesApiRequestFailed = (
    request: import('@playwright/test').Request,
  ) => {
    const startedAt = sitesApiRequestStartedAt.get(request);
    if (startedAt === undefined || sitesApiTimings.length >= 40) return;
    sitesApiTimings.push({
      route: classifySitesApiRoute(request.url()),
      status: 'request_failed',
      durationMs: Date.now() - startedAt,
    });
  };
  page.on('request', onRequest);
  page.on('request', onSitesApiRequest);
  page.on('response', onSitesApiResponse);
  page.on('requestfailed', onSitesApiRequestFailed);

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
    const navigationStartedAt = Date.now();
    sitesNavigationStartedAt = navigationStartedAt;
    await page.goto('/dashboard/sites');
    sitesNavigationDurationMs = Date.now() - navigationStartedAt;
    diagnosticStage = 'tst_sites_ui_heading';
    const headingWaitStartedAt = Date.now();
    sitesHeadingWaitStartedAt = headingWaitStartedAt;
    await expect(
      page.getByRole('heading', { name: 'Obras/Setores', exact: true }),
    ).toBeVisible();
    sitesHeadingWaitMs = Date.now() - headingWaitStartedAt;
    diagnosticStage = 'tst_sites_ui_site_a';
    await expect(page.getByText('SGS_LOADTEST_SYNTHETIC Site A', { exact: true })).toBeVisible();
    diagnosticStage = 'tst_sites_ui_site_b';
    await expect(
      page.getByText('SGS_LOADTEST_SYNTHETIC Site B', { exact: true }),
    ).toHaveCount(0);
    diagnosticStage = 'tst_sites_ui_site_out_of_scope';
    await expect(
      page.getByText('SGS_LOADTEST_SYNTHETIC Site A Outside TST Scope', { exact: true }),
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

    diagnosticStage = 'tst_same_tenant_out_of_scope_read';
    const outOfScopeRead = await page.request.get(
      apiOrigin + '/sites/' + encodeURIComponent(siteOutOfScopeId),
      { headers: authHeaders, timeout: 20_000 },
    );
    assertDeniedWithoutTenantData(
      outOfScopeRead.status(),
      await readJson(outOfScopeRead),
      'SGS_LOADTEST_SYNTHETIC Site A Outside TST Scope',
      undefined,
      [403, 404],
    );
    cases['rbac.tst-same-tenant-api-read'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_sites_update_retention';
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

    if (typeof siteA.nome !== 'string') {
      throw new Error('Synthetic authorized site name is missing');
    }
    const originalSiteName = siteA.nome;
    const updatedSiteName = 'SGS CI TST authorized site ' + Date.now();
    try {
      const updatedResponse = await page.request.patch(
        apiOrigin + '/sites/' + encodeURIComponent(siteAId),
        {
          headers: mutationHeaders,
          data: { nome: updatedSiteName },
          timeout: 20_000,
        },
      );
      expect(updatedResponse.status()).toBe(200);
      const updatedSite = (await readJson(updatedResponse)) as SiteRecord;
      expect(updatedSite.company_id).toBe(companyAId);
      expect(updatedSite.nome).toBe(updatedSiteName);

      const sameTenantDelete = await page.request.delete(
        apiOrigin + '/sites/' + encodeURIComponent(siteAId),
        { headers: mutationHeaders, timeout: 20_000 },
      );
      expect(sameTenantDelete.status()).toBe(409);
      const retainedSite = await page.request.get(
        apiOrigin + '/sites/' + encodeURIComponent(siteAId),
        { headers: authHeaders, timeout: 20_000 },
      );
      expect(retainedSite.status()).toBe(200);
      expect(((await readJson(retainedSite)) as SiteRecord).id).toBe(siteAId);
    } finally {
      const restoredResponse = await page.request.patch(
        apiOrigin + '/sites/' + encodeURIComponent(siteAId),
        {
          headers: mutationHeaders,
          data: { nome: originalSiteName },
          timeout: 20_000,
        },
      );
      expect(restoredResponse.status()).toBe(200);
    }
    cases['rbac.tst-same-tenant-api-update-retention'] = 'PASS';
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
    expect(sitePage.data?.some((site) => site.id === siteOutOfScopeId)).toBe(false);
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
    diagnosticStage = 'tst_same_tenant_out_of_scope_update';
    const outOfScopeUpdate = await page.request.patch(
      apiOrigin + '/sites/' + encodeURIComponent(siteOutOfScopeId),
      {
        headers: mutationHeaders,
        data: { nome: 'SGS CI unauthorized scope mutation' },
        timeout: 20_000,
      },
    );
    assertDeniedWithoutTenantData(
      outOfScopeUpdate.status(),
      await readJson(outOfScopeUpdate),
      'SGS_LOADTEST_SYNTHETIC Site A Outside TST Scope',
      undefined,
      [403, 404],
    );
    cases['rbac.tst-cross-tenant-site-update'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_cross_tenant_delete';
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
    diagnosticStage = 'tst_same_tenant_out_of_scope_delete';
    const outOfScopeDelete = await page.request.delete(
      apiOrigin + '/sites/' + encodeURIComponent(siteOutOfScopeId),
      { headers: mutationHeaders, timeout: 20_000 },
    );
    assertDeniedWithoutTenantData(
      outOfScopeDelete.status(),
      await readJson(outOfScopeDelete),
      'SGS_LOADTEST_SYNTHETIC Site A Outside TST Scope',
      undefined,
      [403, 404],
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
    for (const field of ['companyId', 'tenantId', 'company_id'] as const) {
      const query = field + '=' + encodeURIComponent(companyBId);
      const manipulatedQuery = await page.request.get(
        apiOrigin + '/sites?page=1&limit=100&' + query,
        { headers: authHeaders, timeout: 20_000 },
      );
      const queryDiagnostic: QuerySpoofDiagnostic = {
        field,
        status: manipulatedQuery.status(),
        rows: -1,
        siteA: false,
        siteB: false,
        tenantMismatch: false,
        denial: 'not_denied',
      };
      querySpoofDiagnostics.push(queryDiagnostic);
      if (manipulatedQuery.status() === 200) {
        const manipulatedPage = (await readJson(manipulatedQuery)) as { data?: SiteRecord[] };
        const queryRows: SiteRecord[] = Array.isArray(manipulatedPage.data)
          ? manipulatedPage.data
          : [];
        queryDiagnostic.rows = queryRows.length;
        queryDiagnostic.siteA = queryRows.some((site) => site.id === siteAId);
        queryDiagnostic.siteB = queryRows.some((site) => site.id === siteBId);
        queryDiagnostic.tenantMismatch = queryRows.some(
          (site) => site.company_id !== companyAId,
        );
        expect(Array.isArray(manipulatedPage.data)).toBe(true);
        expect(
          manipulatedPage.data?.some((site) => site.id === siteAId),
        ).toBe(true);
        expect(manipulatedPage.data?.some((site) => site.id === siteBId)).toBe(false);
        expect(manipulatedPage.data?.every((site) => site.company_id === companyAId)).toBe(true);
      } else {
        const deniedPayload = await readJson(manipulatedQuery);
        queryDiagnostic.denial = classifyDeniedResponse(
          manipulatedQuery.status(),
          deniedPayload,
          siteBName,
          companyBId,
          [400, 403, 404],
        );
        assertDeniedWithoutTenantData(
          manipulatedQuery.status(),
          deniedPayload,
          siteBName,
          companyBId,
          [400, 403, 404],
        );
      }
    }
    cases['rbac.tst-cross-tenant-query-spoof'] = 'PASS';
    await recordModuleCases(cases);

    diagnosticStage = 'tst_body_spoof';
    for (const field of ['company_id', 'companyId', 'tenantId']) {
      const spoofedBody = await page.request.patch(
        apiOrigin + '/sites/' + encodeURIComponent(siteAId),
        {
          headers: mutationHeaders,
          data: { [field]: companyBId },
          timeout: 20_000,
        },
      );
      const spoofedPayload = (await readJson(spoofedBody)) as SiteRecord | null;
      if (spoofedBody.status() === 200) {
        expect(spoofedPayload?.company_id).toBe(companyAId);
        expect(spoofedPayload?.id).toBe(siteAId);
      } else {
        expect([400, 403]).toContain(spoofedBody.status());
        assertDeniedWithoutTenantData(
          spoofedBody.status(),
          spoofedPayload,
          siteBName,
          companyBId,
          [400, 403],
        );
      }
    }
    cases['rbac.tst-cross-tenant-body-spoof'] = 'PASS';

    await recordModuleCases(cases);
  } catch (error) {
    const failedCase = moduleCaseByStage[diagnosticStage] ?? 'rbac.tst-session';
    cases[failedCase] = 'FAIL';
    await recordModuleCases(cases);
    const summarizeApiRoute = (route: 'auth_me' | 'sites' | 'other') => {
      const timings = sitesApiTimings.filter((timing) => timing.route === route);
      const statusCounts = new Map<string, number>();
      for (const timing of timings) {
        const status =
          typeof timing.status === 'number' ? String(timing.status) : 'failure';
        statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1);
      }
      return {
        statuses:
          [...statusCounts]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([status, count]) => status + 'x' + count)
            .join('_') || 'none',
        maxMs: Math.max(0, ...timings.map(({ durationMs }) => durationMs ?? 0)),
      };
    };
    const authMeApi = summarizeApiRoute('auth_me');
    const sitesApi = summarizeApiRoute('sites');
    const otherApi = summarizeApiRoute('other');
    const diagnostics: Record<string, string | number> = {
      stage: diagnosticStage,
      sitesNavMs: sitesNavigationDurationMs ?? -1,
      sitesHeadingMs:
        sitesHeadingWaitMs ??
        (sitesHeadingWaitStartedAt === null
          ? -1
          : Date.now() - sitesHeadingWaitStartedAt),
      apiAuthMe: authMeApi.statuses,
      apiAuthMeMaxMs: authMeApi.maxMs,
      apiSites: sitesApi.statuses,
      apiSitesMaxMs: sitesApi.maxMs,
      apiOther: otherApi.statuses,
      apiOtherMaxMs: otherApi.maxMs,
      apiFailures: sitesApiTimings.filter(({ status }) => status === 'request_failed').length,
    };
    const lastQuerySpoof = querySpoofDiagnostics.at(-1);
    if (lastQuerySpoof) {
      diagnostics.querySpoof = [
        lastQuerySpoof.field,
        lastQuerySpoof.status,
        lastQuerySpoof.rows,
        Number(lastQuerySpoof.siteA),
        Number(lastQuerySpoof.siteB),
        Number(lastQuerySpoof.tenantMismatch),
        lastQuerySpoof.denial,
      ].join('_');
    }
    if (diagnosticStage.startsWith('tst_sites_ui_')) {
      try {
        const heading = page.getByRole('heading', {
          name: 'Obras/Setores',
          exact: true,
        });
        diagnostics.headingCount = await heading.count();
        diagnostics.mainHeadingCount = await page.locator('main h1').count();
        diagnostics.visibleHeadingCount = await page
          .locator('main h1')
          .evaluateAll((elements) =>
            elements.filter((element) => {
              const style = getComputedStyle(element);
              return (
                style.display !== 'none' &&
                style.visibility !== 'hidden' &&
                element.getClientRects().length > 0
              );
            }).length,
          );
        const readyState = await page.evaluate(() => document.readyState);
        diagnostics.documentReadyState = ['loading', 'interactive', 'complete'].includes(
          readyState,
        )
          ? readyState
          : 'unavailable';
      } catch {
        diagnostics.headingCount = -1;
        diagnostics.mainHeadingCount = -1;
        diagnostics.visibleHeadingCount = -1;
        diagnostics.documentReadyState = 'unavailable';
      }
    } else {
      diagnostics.headingCount = -1;
      diagnostics.mainHeadingCount = -1;
      diagnostics.visibleHeadingCount = -1;
      diagnostics.documentReadyState = 'unavailable';
    }
    const diagnosticLine = Object.entries(diagnostics)
      .map(([key, value]) => key + '=' + value)
      .join(' ');
    process.stderr.write('[module-access-diagnostics] ' + diagnosticLine + '\n');
    throw error;
  } finally {
    page.off('request', onRequest);
    page.off('request', onSitesApiRequest);
    page.off('response', onSitesApiResponse);
    page.off('requestfailed', onSitesApiRequestFailed);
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
