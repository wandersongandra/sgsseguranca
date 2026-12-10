import { test, expect } from './module-test';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';
import { recordModuleCases, recordModuleRouteDiagnostics } from './helpers/module-report';
import { requireRunnerEnv } from './helpers/auth-bootstrap';

type RouteCase = { key: string; path: string; expectedPath?: string };
const ROUTE_NAVIGATION_INTERVAL_MS = 7_000;
let lastRouteNavigationAt = 0;

const refreshFailureKindByMessage = new Map<string, string>([
  ['Origem não autorizada para refresh', 'origin_rejected'],
  ['CSRF token ausente para refresh', 'csrf_missing'],
  ['CSRF token inválido para refresh', 'csrf_mismatch'],
  ['Refresh token não encontrado', 'refresh_token_missing'],
  ['Refresh token inválido', 'refresh_token_invalid'],
  ['Refresh token revogado ou já utilizado', 'refresh_token_replayed'],
  ['Usuário inativo ou sem empresa vinculada', 'identity_invalid'],
  ['Sessão inválida após alteração de empresa', 'tenant_context_changed'],
  ['Sessão inválida (contexto divergente)', 'context_binding_mismatch'],
  ['Contexto atual do usuário não resolvido', 'identity_context_unresolved'],
]);

function classifyRefreshFailure(status: number, body?: unknown): string {
  if (status === 429) return 'rate_limited';
  const message =
    typeof body === 'object' &&
    body !== null &&
    typeof (body as { message?: unknown }).message === 'string'
      ? (body as { message: string }).message
      : '';
  const knownKind = refreshFailureKindByMessage.get(message);
  if (knownKind) return knownKind;
  if (status === 401) return 'unauthorized_other';
  if (status === 403) return 'forbidden_other';
  if (status >= 500) return 'server_error';
  return 'http_error_other';
}

function countStatuses(statuses: number[]): Record<string, number> {
  return statuses.reduce<Record<string, number>>((counts, status) => {
    const key = String(status);
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
}

function countValues(values: string[]): Record<string, number> {
  return values.reduce<Record<string, number>>((counts, value) => {
    counts[value] = (counts[value] || 0) + 1;
    return counts;
  }, {});
}

/** `csrf200x1_refresh401x2`: auth calls of one route, in order of first use. */
function summarizeCalls(calls: string[]): string {
  return Object.entries(countValues(calls))
    .slice(0, 12)
    .map(([call, count]) => `${call}x${count}`)
    .join('_');
}

const knownDialogs: Array<{ kind: string; text?: RegExp; label?: string }> = [
  { kind: 'onboarding', text: /Primeiros passos/ },
  { kind: 'site_selector', text: /Selecionar Obra/ },
  { kind: 'company_selector', text: /Selecionar empresa/ },
  { kind: 'ai_consent', text: /Consentimento para uso da IA/ },
  { kind: 'sidebar', label: 'Menu lateral' },
  { kind: 'command_palette', label: 'Paleta de comandos' },
];

/** Which known dialogs are open (kind names only, never their text). */
async function openDialogKinds(page: import('@playwright/test').Page): Promise<string[]> {
  const dialogs = page.locator('[role="dialog"], [aria-modal="true"]');
  const total = await dialogs.count().catch(() => 0);
  const kinds: string[] = [];
  for (let index = 0; index < Math.min(total, 5); index += 1) {
    const dialog = dialogs.nth(index);
    const label = (await dialog.getAttribute('aria-label').catch(() => null)) || '';
    const text = (await dialog.innerText({ timeout: 1_000 }).catch(() => '')) || '';
    const known = knownDialogs.find(
      (candidate) =>
        (candidate.label && candidate.label === label) ||
        (candidate.text && candidate.text.test(text)),
    );
    kinds.push(`dialog_${known ? known.kind : 'other'}`);
  }
  return [...new Set(kinds)];
}

/**
 * What the header shows when the profile check failed: named, hidden and
 * unnamed profile buttons, headers and open dialogs, and whether the named
 * profile shows up after a longer wait (slow page) or never (lost user).
 */
async function profileDiagnostics(page: import('@playwright/test').Page): Promise<string[]> {
  const count = async (locator: import('@playwright/test').Locator) => {
    const value = await locator.count().catch(() => -1);
    return value < 0 ? 'err' : String(Math.min(value, 99));
  };
  const named = /^Perfil de /;
  const facts = [
    `profile_named_${await count(page.getByRole('button', { name: named }))}`,
    `profile_named_any_${await count(page.getByRole('button', { name: named, includeHidden: true }))}`,
    `profile_unnamed_${await count(
      page.getByRole('button', { name: 'Perfil do usuário', includeHidden: true }),
    )}`,
    `headers_${await count(page.locator('header'))}`,
    `dialogs_${await count(page.locator('[role="dialog"], [aria-modal="true"]'))}`,
    ...(await openDialogKinds(page)),
  ];
  const appearedLater = await expect(page.getByRole('button', { name: named }).first())
    .toBeVisible({ timeout: 10_000 })
    .then(
      () => true,
      () => false,
    );
  facts.push(appearedLater ? 'profile_after_wait' : 'profile_never');
  return facts;
}

function currentPathname(page: import('@playwright/test').Page): string {
  try {
    return new URL(page.url()).pathname.replace(/\/$/, '') || '/';
  } catch {
    return '';
  }
}

async function checkRoutes(page: import('@playwright/test').Page, routes: RouteCase[]) {
  const apiOrigin = new URL(requireRunnerEnv('NEXT_PUBLIC_API_URL')).origin;
  const results: Record<string, 'PASS' | 'FAIL'> = {};
  const routeDiagnostics: Record<string, string> = {};
  let pageErrors = 0;
  const apiErrorStatuses: number[] = [];
  const authEndpointStatuses = {
    csrf: [] as number[],
    refresh: [] as number[],
    me: [] as number[],
  };
  const refreshFailureKinds: Promise<string>[] = [];
  // Per-route view of the same calls, reported for failed routes only.
  let routeAuthCalls: string[] = [];
  let routeRefreshFailureKinds: Promise<string>[] = [];
  const refreshRequestMetadata: Promise<{
    hasRefreshTokenCookie: boolean;
    hasRefreshCsrfCookie: boolean;
    hasRefreshCsrfHeader: boolean;
    hasNonEmptyRefreshTokenCookie: boolean;
    hasNonEmptyRefreshCsrfCookie: boolean;
    hasMatchingRefreshCsrfHeader: boolean;
  }>[] = [];
  const onPageError = () => {
    pageErrors += 1;
  };
  const onResponse = (response: import('@playwright/test').Response) => {
    try {
      const responseUrl = new URL(response.url());
      if (responseUrl.origin !== apiOrigin) return;

      const pathname = responseUrl.pathname.replace(/\/+$/, '') || '/';
      const method = response.request().method();
      if (pathname === '/auth/csrf' && method === 'GET') {
        authEndpointStatuses.csrf.push(response.status());
        routeAuthCalls.push(`csrf${response.status()}`);
      } else if (pathname === '/auth/refresh' && method === 'POST') {
        authEndpointStatuses.refresh.push(response.status());
        routeAuthCalls.push(`refresh${response.status()}`);
        if (response.status() >= 400) {
          const kind = response.json().then(
            (body: unknown) => classifyRefreshFailure(response.status(), body),
            () => classifyRefreshFailure(response.status()),
          );
          refreshFailureKinds.push(kind);
          routeRefreshFailureKinds.push(kind);
        }
        refreshRequestMetadata.push(
          response
            .request()
            .allHeaders()
            .then((headers) => {
              const cookie = headers.cookie || '';
              const refreshToken = cookie.match(/(?:^|;\s*)refresh_token=([^;]*)/)?.[1] || '';
              const refreshCsrfCookie = cookie.match(/(?:^|;\s*)refresh_csrf=([^;]*)/)?.[1] || '';
              const refreshCsrfHeader = (headers['x-refresh-csrf'] || '').trim();
              return {
                hasRefreshTokenCookie: /(?:^|;\s*)refresh_token=/.test(cookie),
                hasRefreshCsrfCookie: /(?:^|;\s*)refresh_csrf=/.test(cookie),
                hasRefreshCsrfHeader: Boolean(refreshCsrfHeader),
                hasNonEmptyRefreshTokenCookie: refreshToken.length > 0,
                hasNonEmptyRefreshCsrfCookie: refreshCsrfCookie.length > 0,
                hasMatchingRefreshCsrfHeader:
                  refreshCsrfCookie.length > 0 && refreshCsrfCookie === refreshCsrfHeader,
              };
            })
            .catch(() => ({
              hasRefreshTokenCookie: false,
              hasRefreshCsrfCookie: false,
              hasRefreshCsrfHeader: false,
              hasNonEmptyRefreshTokenCookie: false,
              hasNonEmptyRefreshCsrfCookie: false,
              hasMatchingRefreshCsrfHeader: false,
            })),
        );
      } else if (pathname === '/auth/me' && method === 'GET') {
        authEndpointStatuses.me.push(response.status());
        routeAuthCalls.push(`me${response.status()}`);
      }

      if (response.status() >= 500 || response.status() === 429) {
        apiErrorStatuses.push(response.status());
      }
    } catch {
      apiErrorStatuses.push(-1);
    }
  };
  page.on('pageerror', onPageError);
  page.on('response', onResponse);

  for (const route of routes) {
    routeAuthCalls = [];
    routeRefreshFailureKinds = [];
    const previousPageErrors = pageErrors;
    const previousApiErrors = apiErrorStatuses.length;
    let navigationStatus: number | null = null;
    let finalPathMatched: boolean | null = null;
    let authenticatedProfileVisible = false;
    let caughtRouteError = false;
    const expectedPath =
      new URL(
        route.expectedPath ?? route.path,
        requireRunnerEnv('PLAYWRIGHT_BASE_URL'),
      ).pathname.replace(/\/$/, '') || '/';
    try {
      // Each hard navigation can issue two refresh requests; keep below the 20/min throttle.
      const delayMs = Math.max(
        0,
        lastRouteNavigationAt + ROUTE_NAVIGATION_INTERVAL_MS - Date.now(),
      );
      if (delayMs > 0) await page.waitForTimeout(delayMs);
      lastRouteNavigationAt = Date.now();
      const navigation = await page.goto(route.path, { waitUntil: 'domcontentloaded' });
      navigationStatus = navigation?.status() ?? null;
      await expect(page.locator('body')).toBeVisible();
      finalPathMatched = false;
      try {
        await page.waitForURL((url) => (url.pathname.replace(/\/$/, '') || '/') === expectedPath, {
          timeout: 5_000,
        });
        finalPathMatched = true;
      } catch {
        finalPathMatched = false;
      }
      try {
        await expect(page.getByRole('button', { name: /^Perfil de / })).toBeVisible({
          timeout: 5_000,
        });
        authenticatedProfileVisible = true;
      } catch {
        authenticatedProfileVisible = false;
      }
      await page.waitForTimeout(250);
      const routePageErrors = pageErrors - previousPageErrors;
      const routeApiErrorStatuses = apiErrorStatuses.slice(previousApiErrors);
      results[route.key] =
        Boolean(navigation) &&
        navigationStatus !== null &&
        navigationStatus < 400 &&
        authenticatedProfileVisible &&
        finalPathMatched === true &&
        routePageErrors === 0 &&
        routeApiErrorStatuses.length === 0
          ? 'PASS'
          : 'FAIL';
    } catch {
      results[route.key] = 'FAIL';
      caughtRouteError = true;
    }

    if (results[route.key] === 'FAIL') {
      const reasons: string[] = [];
      if (navigationStatus === null) reasons.push('navigation_missing');
      else if (navigationStatus >= 400) reasons.push(`navigation_http_${navigationStatus}`);
      if (!authenticatedProfileVisible) reasons.push('auth_profile_missing');
      if (finalPathMatched === false) reasons.push('final_path_mismatch');
      const routePageErrors = pageErrors - previousPageErrors;
      if (routePageErrors > 0) reasons.push(`page_errors_${routePageErrors}`);
      const routeApiErrorStatuses = apiErrorStatuses.slice(previousApiErrors);
      if (routeApiErrorStatuses.length > 0) {
        const statusCounts = new Map<number, number>();
        for (const status of routeApiErrorStatuses) {
          statusCounts.set(status, (statusCounts.get(status) || 0) + 1);
        }
        const statusSummary = [...statusCounts.entries()]
          .map(([status, count]) => `${status}x${count}`)
          .join('_');
        reasons.push(`api_error_statuses_${statusSummary}`);
      }
      if (caughtRouteError) reasons.push('route_exception');
      // Where the page ended up (path only) and which auth calls this route
      // made, so a lost session is told apart from a slow page.
      const endedAtPath = currentPathname(page);
      if (endedAtPath !== expectedPath) {
        reasons.push(endedAtPath.startsWith('/login') ? 'ended_at_login' : 'ended_at_other');
      }
      const authCalls = summarizeCalls(routeAuthCalls);
      if (authCalls) reasons.push(`auth_${authCalls}`);
      if (!authenticatedProfileVisible && !caughtRouteError) {
        reasons.push(...(await profileDiagnostics(page)));
      }
      const routeKinds = await Promise.all(routeRefreshFailureKinds);
      for (const [kind, count] of Object.entries(countValues(routeKinds))) {
        reasons.push(`refresh_${kind}x${count}`);
      }
      routeDiagnostics[route.key] = reasons.join(',') || 'unclassified';
    }
  }

  page.off('pageerror', onPageError);
  page.off('response', onResponse);
  const refreshFailureKindValues = await Promise.all(refreshFailureKinds);
  const refreshRequestFacts = await Promise.all(refreshRequestMetadata);
  const refreshFailureKindCounts = refreshFailureKindValues.reduce<Record<string, number>>(
    (counts, kind) => {
      counts[kind] = (counts[kind] || 0) + 1;
      return counts;
    },
    {},
  );
  await recordModuleCases(results);
  await recordModuleRouteDiagnostics({
    routeFailures: routeDiagnostics,
    authEndpointStatuses: {
      csrf: countStatuses(authEndpointStatuses.csrf),
      refresh: countStatuses(authEndpointStatuses.refresh),
      me: countStatuses(authEndpointStatuses.me),
    },
    refreshFailureKinds: refreshFailureKindCounts,
    refreshRequestMetadata: {
      total: refreshRequestFacts.length,
      withRefreshTokenCookie: refreshRequestFacts.filter((item) => item.hasRefreshTokenCookie)
        .length,
      withRefreshCsrfCookie: refreshRequestFacts.filter((item) => item.hasRefreshCsrfCookie).length,
      withRefreshCsrfHeader: refreshRequestFacts.filter((item) => item.hasRefreshCsrfHeader).length,
      withNonEmptyRefreshTokenCookie: refreshRequestFacts.filter(
        (item) => item.hasNonEmptyRefreshTokenCookie,
      ).length,
      withNonEmptyRefreshCsrfCookie: refreshRequestFacts.filter(
        (item) => item.hasNonEmptyRefreshCsrfCookie,
      ).length,
      withMatchingRefreshCsrfHeader: refreshRequestFacts.filter(
        (item) => item.hasMatchingRefreshCsrfHeader,
      ).length,
    },
  });
  const failedRouteDiagnostics = Object.entries(results)
    .filter(([, result]) => result === 'FAIL')
    .map(([key]) => `${key}[${routeDiagnostics[key] || 'unclassified'}]`);
  if (failedRouteDiagnostics.length > 0) {
    console.error(`[module-route-failures] ${failedRouteDiagnostics.join(';')}`);
  }
  expect(failedRouteDiagnostics).toEqual([]);
}

const groupOne: RouteCase[] = [
  { key: 'activities.list', path: '/dashboard/activities' },
  { key: 'activities.new', path: '/dashboard/activities/new' },
  { key: 'aprs.list', path: '/dashboard/aprs' },
  { key: 'aprs.new', path: '/dashboard/aprs/new' },
  { key: 'arrs.list', path: '/dashboard/arrs' },
  { key: 'arrs.new', path: '/dashboard/arrs/new' },
  { key: 'audits.list', path: '/dashboard/audits' },
  { key: 'audits.new', path: '/dashboard/audits/new' },
  { key: 'calendar', path: '/dashboard/calendar' },
  { key: 'cats', path: '/dashboard/cats' },
  { key: 'checklist-models.list', path: '/dashboard/checklist-models' },
  { key: 'checklist-models.new', path: '/dashboard/checklist-models/new' },
  { key: 'checklist-templates.list', path: '/dashboard/checklist-templates' },
  { key: 'checklist-templates.new', path: '/dashboard/checklist-templates/new' },
  { key: 'checklists.list', path: '/dashboard/checklists' },
  { key: 'checklists.new', path: '/dashboard/checklists/new' },
  { key: 'companies.list', path: '/dashboard/companies' },
  { key: 'companies.new', path: '/dashboard/companies/new' },
  { key: 'corrective-actions', path: '/dashboard/corrective-actions' },
  { key: 'dds.list', path: '/dashboard/dds' },
  { key: 'dds.new', path: '/dashboard/dds/new' },
  { key: 'dids.list', path: '/dashboard/dids' },
  { key: 'dids.new', path: '/dashboard/dids/new' },
];

const groupTwo: RouteCase[] = [
  {
    key: 'documentos.new',
    path: '/dashboard/documentos/novo',
    expectedPath: '/dashboard/documentos/importar',
  },
  { key: 'documentos.import', path: '/dashboard/documentos/importar' },
  { key: 'document-pendencies', path: '/dashboard/document-pendencies' },
  { key: 'document-registry', path: '/dashboard/document-registry' },
  { key: 'dossiers', path: '/dashboard/dossiers' },
  { key: 'employees.list', path: '/dashboard/employees' },
  { key: 'employees.new', path: '/dashboard/employees/new' },
  { key: 'epi-fichas', path: '/dashboard/epi-fichas' },
  { key: 'epis.list', path: '/dashboard/epis' },
  { key: 'epis.new', path: '/dashboard/epis/new' },
  { key: 'executive', path: '/dashboard/executive' },
  { key: 'expenses', path: '/dashboard/expenses' },
  {
    key: 'import',
    path: '/dashboard/import',
    expectedPath: '/dashboard/documentos/importar',
  },
  { key: 'kpis', path: '/dashboard/kpis' },
  { key: 'machines.list', path: '/dashboard/machines' },
  { key: 'machines.new', path: '/dashboard/machines/new' },
  { key: 'medical-exams', path: '/dashboard/medical-exams' },
  { key: 'nonconformities.list', path: '/dashboard/nonconformities' },
  { key: 'nonconformities.new', path: '/dashboard/nonconformities/new' },
  { key: 'photographic-reports.list', path: '/dashboard/photographic-reports' },
  { key: 'photographic-reports.new', path: '/dashboard/photographic-reports/new' },
];

const groupThree: RouteCase[] = [
  { key: 'privacy-requests', path: '/dashboard/privacy-requests' },
  { key: 'pts.list', path: '/dashboard/pts' },
  { key: 'pts.new', path: '/dashboard/pts/new' },
  { key: 'rdos', path: '/dashboard/rdos' },
  { key: 'relatorios', path: '/dashboard/relatorios' },
  { key: 'reports', path: '/dashboard/reports' },
  { key: 'risk-map', path: '/dashboard/risk-map' },
  { key: 'risks.list', path: '/dashboard/risks' },
  { key: 'risks.new', path: '/dashboard/risks/new' },
  { key: 'service-orders', path: '/dashboard/service-orders' },
  { key: 'settings', path: '/dashboard/settings' },
  { key: 'sites.list', path: '/dashboard/sites' },
  { key: 'sites.new', path: '/dashboard/sites/new' },
  { key: 'sst-agent', path: '/dashboard/sst-agent' },
  { key: 'tools.list', path: '/dashboard/tools' },
  { key: 'tools.new', path: '/dashboard/tools/new' },
  { key: 'trainings.list', path: '/dashboard/trainings' },
  { key: 'trainings.new', path: '/dashboard/trainings/new' },
  { key: 'tst', path: '/dashboard/tst' },
];

const groupFour: RouteCase[] = [
  { key: 'users.list', path: '/dashboard/users' },
  { key: 'users.new', path: '/dashboard/users/new' },
  {
    key: 'users.edit.synthetic',
    path: `/dashboard/users/edit/${requireRunnerEnv('LOADTEST_WORKER_A_ID')}`,
  },
  { key: 'workers.timeline', path: '/dashboard/workers/timeline' },
  { key: 'dashboard-home', path: '/dashboard' },
  { key: 'worker-jobs', path: '/dashboard/workers/timeline' },
  { key: 'realtime-notifications', path: '/dashboard' },
  {
    key: 'companies.edit.synthetic',
    path: `/dashboard/companies/edit/${requireRunnerEnv('LOADTEST_COMPANY_ID')}`,
  },
  {
    key: 'sites.edit.synthetic',
    path: `/dashboard/sites/edit/${requireRunnerEnv('LOADTEST_SITE_ID')}`,
  },
];

const routeGroups = [groupOne, groupTwo, groupThree, groupFour];

for (const [index, routes] of routeGroups.entries()) {
  test(`Tier 1 authenticated module routes ${index + 1}/4`, async ({ modulePage }) => {
    await checkRoutes(modulePage, routes);
  });
}

test.afterEach(async ({ modulePage }, testInfo) => {
  await writeFailureArtifacts(
    modulePage,
    testInfo,
    externalRequestAttempts(modulePage.context()).length > 0,
  );
  assertNoExternalRequestAttempts(modulePage.context());
});
