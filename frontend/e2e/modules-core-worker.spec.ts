import { test, expect } from './module-test';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';
import { recordModuleCases } from './helpers/module-report';

test('least-privileged worker cannot list tenant users', async ({ modulePage }) => {
  const page = modulePage;
  const apiOrigin = new URL(process.env.NEXT_PUBLIC_API_URL || '');
  let authorization = '';
  const onRequest = (request: import('@playwright/test').Request) => {
    if (!authorization && new URL(request.url()).origin === apiOrigin.origin) {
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

  const response = await page.request.get(`${apiOrigin.origin}/users`, {
    headers: { authorization },
    timeout: 20_000,
  });
  const passed = response.status() === 403;
  await recordModuleCases({ 'rbac.worker-user-list-denied': passed ? 'PASS' : 'FAIL' });
  expect(response.status()).toBe(403);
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
