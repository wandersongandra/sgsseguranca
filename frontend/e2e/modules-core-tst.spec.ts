import { test, expect } from './module-test';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';
import { recordModuleCases } from './helpers/module-report';
import { requireRunnerEnv } from './helpers/auth-bootstrap';

test('TST cannot read a user from another tenant', async ({ modulePage }) => {
  const page = modulePage;
  const apiOrigin = new URL(requireRunnerEnv('NEXT_PUBLIC_API_URL')).origin;
  let authorization = '';
  const onRequest = (request: import('@playwright/test').Request) => {
    if (!authorization && new URL(request.url()).origin === apiOrigin) {
      const value = request.headers()['authorization'] || '';
      if (value.startsWith('Bearer ')) authorization = value;
    }
  };
  page.on('request', onRequest);
  const sessionResponsePromise = page.waitForResponse(
    (response) => new URL(response.url()).pathname.endsWith('/auth/me'),
    { timeout: 20_000 },
  );
  await page.goto('/dashboard');
  const sessionResponse = await sessionResponsePromise;
  expect(sessionResponse.status()).toBe(200);
  expect(authorization.startsWith('Bearer ')).toBe(true);

  const response = await page.request.get(
    `${apiOrigin}/users/${requireRunnerEnv('LOADTEST_COMPANY_TWO_ADMIN_ID')}`,
    { headers: { authorization }, timeout: 20_000 },
  );
  const passed = [403, 404].includes(response.status());
  await recordModuleCases({ 'rbac.tst-cross-tenant-user-read': passed ? 'PASS' : 'FAIL' });
  expect(passed).toBe(true);
  page.off('request', onRequest);
});

test.afterEach(async ({ modulePage }, testInfo) => {
  await writeFailureArtifacts(
    modulePage,
    testInfo,
    externalRequestAttempts(modulePage.context()).length > 0,
  );
  assertNoExternalRequestAttempts(modulePage.context());
});
