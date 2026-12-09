import { test, expect } from './module-test';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';
import { recordModuleCases } from './helpers/module-report';
import { requireRunnerEnv } from './helpers/auth-bootstrap';

type RouteCase = { key: string; path: string };

async function checkRoutes(page: import('@playwright/test').Page, routes: RouteCase[]) {
  const apiOrigin = new URL(requireRunnerEnv('NEXT_PUBLIC_API_URL')).origin;
  const results: Record<string, 'PASS' | 'FAIL'> = {};
  let pageErrors = 0;
  let apiErrors = 0;
  const onPageError = () => {
    pageErrors += 1;
  };
  const onResponse = (response: import('@playwright/test').Response) => {
    try {
      if (
        new URL(response.url()).origin === apiOrigin &&
        (response.status() >= 500 || response.status() === 429)
      ) {
        apiErrors += 1;
      }
    } catch {
      apiErrors += 1;
    }
  };
  page.on('pageerror', onPageError);
  page.on('response', onResponse);

  for (const route of routes) {
    const previousPageErrors = pageErrors;
    const previousApiErrors = apiErrors;
    try {
      const sessionPromise = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname.endsWith('/auth/me') &&
          response.request().method() === 'GET',
        { timeout: 20_000 },
      );
      const navigation = await page.goto(route.path, { waitUntil: 'domcontentloaded' });
      const session = await sessionPromise;
      await expect(page.locator('body')).toBeVisible();
      await page.waitForTimeout(250);
      const requestedPath = new URL(route.path, page.url()).pathname.replace(/\/$/, '') || '/';
      const finalPath = new URL(page.url()).pathname.replace(/\/$/, '') || '/';
      results[route.key] =
        Boolean(navigation && navigation.status() < 400) &&
        session.status() === 200 &&
        finalPath === requestedPath &&
        pageErrors === previousPageErrors &&
        apiErrors === previousApiErrors
          ? 'PASS'
          : 'FAIL';
    } catch {
      results[route.key] = 'FAIL';
    }
  }

  page.off('pageerror', onPageError);
  page.off('response', onResponse);
  await recordModuleCases(results);
  expect(
    Object.entries(results)
      .filter(([, result]) => result === 'FAIL')
      .map(([key]) => key),
  ).toEqual([]);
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
  { key: 'documentos.new', path: '/dashboard/documentos/novo' },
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
  { key: 'import', path: '/dashboard/import' },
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
