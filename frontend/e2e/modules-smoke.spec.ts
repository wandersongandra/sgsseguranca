import type { Locator, Page, Response } from '@playwright/test';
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
async function openDialogKinds(page: Page): Promise<string[]> {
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
async function profileDiagnostics(page: Page): Promise<string[]> {
  const count = async (locator: Locator) => {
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

function currentPathname(page: Page): string {
  try {
    return new URL(page.url()).pathname.replace(/\/$/, '') || '/';
  } catch {
    return '';
  }
}

type RefreshRequestFacts = {
  hasRefreshTokenCookie: boolean;
  hasRefreshCsrfCookie: boolean;
  hasRefreshCsrfHeader: boolean;
  hasNonEmptyRefreshTokenCookie: boolean;
  hasNonEmptyRefreshCsrfCookie: boolean;
  hasMatchingRefreshCsrfHeader: boolean;
};

/** Which refresh credentials a request carried: presence only, never values. */
async function readRefreshRequestFacts(response: Response): Promise<RefreshRequestFacts> {
  try {
    const headers = await response.request().allHeaders();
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
  } catch {
    return {
      hasRefreshTokenCookie: false,
      hasRefreshCsrfCookie: false,
      hasRefreshCsrfHeader: false,
      hasNonEmptyRefreshTokenCookie: false,
      hasNonEmptyRefreshCsrfCookie: false,
      hasMatchingRefreshCsrfHeader: false,
    };
  }
}

function summarizeRefreshRequests(facts: RefreshRequestFacts[]) {
  const countWith = (key: keyof RefreshRequestFacts) => facts.filter((item) => item[key]).length;
  return {
    total: facts.length,
    withRefreshTokenCookie: countWith('hasRefreshTokenCookie'),
    withRefreshCsrfCookie: countWith('hasRefreshCsrfCookie'),
    withRefreshCsrfHeader: countWith('hasRefreshCsrfHeader'),
    withNonEmptyRefreshTokenCookie: countWith('hasNonEmptyRefreshTokenCookie'),
    withNonEmptyRefreshCsrfCookie: countWith('hasNonEmptyRefreshCsrfCookie'),
    withMatchingRefreshCsrfHeader: countWith('hasMatchingRefreshCsrfHeader'),
  };
}

type AuthEndpoint = 'csrf' | 'refresh' | 'me';

const authEndpoints: Array<{ endpoint: AuthEndpoint; path: string; method: string }> = [
  { endpoint: 'csrf', path: '/auth/csrf', method: 'GET' },
  { endpoint: 'refresh', path: '/auth/refresh', method: 'POST' },
  { endpoint: 'me', path: '/auth/me', method: 'GET' },
];

/** Auth calls (csrf, refresh, me) and API errors seen while the routes load. */
function createApiCallRecorder(apiOrigin: string) {
  const calls = {
    authEndpointStatuses: { csrf: [] as number[], refresh: [] as number[], me: [] as number[] },
    apiErrorStatuses: [] as number[],
    refreshFailureKinds: [] as Promise<string>[],
    refreshRequestMetadata: [] as Promise<RefreshRequestFacts>[],
    // Per-route view of the same calls, reported for failed routes only.
    routeAuthCalls: [] as string[],
    routeRefreshFailureKinds: [] as Promise<string>[],
  };
  const recordRefresh = (response: Response) => {
    if (response.status() >= 400) {
      const kind = response.json().then(
        (body: unknown) => classifyRefreshFailure(response.status(), body),
        () => classifyRefreshFailure(response.status()),
      );
      calls.refreshFailureKinds.push(kind);
      calls.routeRefreshFailureKinds.push(kind);
    }
    calls.refreshRequestMetadata.push(readRefreshRequestFacts(response));
  };
  const onResponse = (response: Response) => {
    try {
      const responseUrl = new URL(response.url());
      if (responseUrl.origin !== apiOrigin) return;

      const pathname = responseUrl.pathname.replace(/\/+$/, '') || '/';
      const method = response.request().method();
      const endpoint = authEndpoints.find(
        (candidate) => candidate.path === pathname && candidate.method === method,
      )?.endpoint;
      if (endpoint) {
        calls.authEndpointStatuses[endpoint].push(response.status());
        calls.routeAuthCalls.push(`${endpoint}${response.status()}`);
        if (endpoint === 'refresh') recordRefresh(response);
      }

      if (response.status() >= 500 || response.status() === 429) {
        calls.apiErrorStatuses.push(response.status());
      }
    } catch {
      calls.apiErrorStatuses.push(-1);
    }
  };
  const startRoute = () => {
    calls.routeAuthCalls = [];
    calls.routeRefreshFailureKinds = [];
  };
  return { calls, onResponse, startRoute };
}

type RouteVisit = {
  navigated: boolean;
  navigationStatus: number | null;
  finalPathMatched: boolean | null;
  authenticatedProfileVisible: boolean;
};

function expectedPathOf(route: RouteCase): string {
  return (
    new URL(
      route.expectedPath ?? route.path,
      requireRunnerEnv('PLAYWRIGHT_BASE_URL'),
    ).pathname.replace(/\/$/, '') || '/'
  );
}

function passes(check: Promise<unknown>): Promise<boolean> {
  return check.then(
    () => true,
    () => false,
  );
}

/**
 * Loads one route and records what it showed. `visit` is filled step by
 * step, so a navigation that throws still leaves what was seen before it.
 */
async function visitRoute(
  page: Page,
  path: string,
  expectedPath: string,
  visit: RouteVisit,
): Promise<void> {
  // Each hard navigation can issue two refresh requests; keep below the 20/min throttle.
  const delayMs = Math.max(0, lastRouteNavigationAt + ROUTE_NAVIGATION_INTERVAL_MS - Date.now());
  if (delayMs > 0) await page.waitForTimeout(delayMs);
  lastRouteNavigationAt = Date.now();
  const navigation = await page.goto(path, { waitUntil: 'domcontentloaded' });
  visit.navigated = Boolean(navigation);
  visit.navigationStatus = navigation?.status() ?? null;
  await expect(page.locator('body')).toBeVisible();
  visit.finalPathMatched = false;
  visit.finalPathMatched = await passes(
    page.waitForURL((url) => (url.pathname.replace(/\/$/, '') || '/') === expectedPath, {
      timeout: 5_000,
    }),
  );
  visit.authenticatedProfileVisible = await passes(
    expect(page.getByRole('button', { name: /^Perfil de / })).toBeVisible({ timeout: 5_000 }),
  );
  await page.waitForTimeout(250);
}

function routePassed(visit: RouteVisit, pageErrors: number, apiErrors: number): boolean {
  return (
    visit.navigated &&
    visit.navigationStatus !== null &&
    visit.navigationStatus < 400 &&
    visit.authenticatedProfileVisible &&
    visit.finalPathMatched === true &&
    pageErrors === 0 &&
    apiErrors === 0
  );
}

/** `500x2_429x1`: statuses in order of first appearance. */
function summarizeStatuses(statuses: number[]): string {
  const statusCounts = new Map<number, number>();
  for (const status of statuses) {
    statusCounts.set(status, (statusCounts.get(status) || 0) + 1);
  }
  return [...statusCounts.entries()].map(([status, count]) => `${status}x${count}`).join('_');
}

type RouteFailure = RouteVisit & {
  caughtRouteError: boolean;
  pageErrors: number;
  apiErrorStatuses: number[];
  authCalls: string[];
  refreshFailureKinds: Promise<string>[];
};

function visitFailureReasons(failure: RouteFailure): string[] {
  const reasons: string[] = [];
  if (failure.navigationStatus === null) reasons.push('navigation_missing');
  else if (failure.navigationStatus >= 400) {
    reasons.push(`navigation_http_${failure.navigationStatus}`);
  }
  if (!failure.authenticatedProfileVisible) reasons.push('auth_profile_missing');
  if (failure.finalPathMatched === false) reasons.push('final_path_mismatch');
  if (failure.pageErrors > 0) reasons.push(`page_errors_${failure.pageErrors}`);
  if (failure.apiErrorStatuses.length > 0) {
    reasons.push(`api_error_statuses_${summarizeStatuses(failure.apiErrorStatuses)}`);
  }
  if (failure.caughtRouteError) reasons.push('route_exception');
  return reasons;
}

async function routeFailureReasons(
  page: Page,
  expectedPath: string,
  failure: RouteFailure,
): Promise<string> {
  const reasons = visitFailureReasons(failure);
  // Where the page ended up (path only) and which auth calls this route
  // made, so a lost session is told apart from a slow page.
  const endedAtPath = currentPathname(page);
  if (endedAtPath !== expectedPath) {
    reasons.push(endedAtPath.startsWith('/login') ? 'ended_at_login' : 'ended_at_other');
  }
  const authCalls = summarizeCalls(failure.authCalls);
  if (authCalls) reasons.push(`auth_${authCalls}`);
  if (!failure.authenticatedProfileVisible && !failure.caughtRouteError) {
    reasons.push(...(await profileDiagnostics(page)));
  }
  const routeKinds = await Promise.all(failure.refreshFailureKinds);
  for (const [kind, count] of Object.entries(countValues(routeKinds))) {
    reasons.push(`refresh_${kind}x${count}`);
  }
  return reasons.join(',') || 'unclassified';
}

async function checkRoutes(page: Page, routes: RouteCase[]) {
  const recorder = createApiCallRecorder(new URL(requireRunnerEnv('NEXT_PUBLIC_API_URL')).origin);
  const { calls } = recorder;
  const results: Record<string, 'PASS' | 'FAIL'> = {};
  const routeDiagnostics: Record<string, string> = {};
  let pageErrors = 0;
  const onPageError = () => {
    pageErrors += 1;
  };
  page.on('pageerror', onPageError);
  page.on('response', recorder.onResponse);

  for (const route of routes) {
    recorder.startRoute();
    const previousPageErrors = pageErrors;
    const previousApiErrors = calls.apiErrorStatuses.length;
    const expectedPath = expectedPathOf(route);
    const visit: RouteVisit = {
      navigated: false,
      navigationStatus: null,
      finalPathMatched: null,
      authenticatedProfileVisible: false,
    };
    let caughtRouteError = false;
    try {
      await visitRoute(page, route.path, expectedPath, visit);
      results[route.key] = routePassed(
        visit,
        pageErrors - previousPageErrors,
        calls.apiErrorStatuses.length - previousApiErrors,
      )
        ? 'PASS'
        : 'FAIL';
    } catch {
      results[route.key] = 'FAIL';
      caughtRouteError = true;
    }

    if (results[route.key] === 'FAIL') {
      routeDiagnostics[route.key] = await routeFailureReasons(page, expectedPath, {
        ...visit,
        caughtRouteError,
        pageErrors: pageErrors - previousPageErrors,
        apiErrorStatuses: calls.apiErrorStatuses.slice(previousApiErrors),
        authCalls: calls.routeAuthCalls,
        refreshFailureKinds: calls.routeRefreshFailureKinds,
      });
    }
  }

  page.off('pageerror', onPageError);
  page.off('response', recorder.onResponse);
  const refreshFailureKindValues = await Promise.all(calls.refreshFailureKinds);
  const refreshRequestFacts = await Promise.all(calls.refreshRequestMetadata);
  await recordModuleCases(results);
  await recordModuleRouteDiagnostics({
    routeFailures: routeDiagnostics,
    authEndpointStatuses: {
      csrf: countStatuses(calls.authEndpointStatuses.csrf),
      refresh: countStatuses(calls.authEndpointStatuses.refresh),
      me: countStatuses(calls.authEndpointStatuses.me),
    },
    refreshFailureKinds: countValues(refreshFailureKindValues),
    refreshRequestMetadata: summarizeRefreshRequests(refreshRequestFacts),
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
