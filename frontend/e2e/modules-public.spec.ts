import { test, expect } from './module-test';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  installLocalStackRequestGuard,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';
import { recordModuleCases } from './helpers/module-report';

const publicRoutes = [
  { key: 'login-mfa', path: '/login' },
  { key: 'password-reset', path: '/forgot-password' },
  { key: 'onboarding.synthetic', path: '/onboarding/SGS_MODULE_SYNTHETIC_INVALID' },
  { key: 'document-download', path: '/verify' },
  { key: 'validation-links', path: '/validar/SGS_MODULE_SYNTHETIC_INVALID' },
];

test('public authentication and document routes render without server failures', async ({
  page,
}) => {
  await installLocalStackRequestGuard(page);
  const results: Record<string, 'PASS' | 'FAIL'> = {};
  for (const route of publicRoutes) {
    try {
      const response = await page.goto(route.path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('body')).toBeVisible();
      results[route.key] = response && response.status() < 400 ? 'PASS' : 'FAIL';
    } catch {
      results[route.key] = 'FAIL';
    }
  }
  await recordModuleCases(results);
  expect(Object.values(results).filter((result) => result === 'FAIL')).toEqual([]);
  assertNoExternalRequestAttempts(page.context());
});

test.afterEach(async ({ page }, testInfo) => {
  await writeFailureArtifacts(page, testInfo, externalRequestAttempts(page.context()).length > 0);
  assertNoExternalRequestAttempts(page.context());
});
