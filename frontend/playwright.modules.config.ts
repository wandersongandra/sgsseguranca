import { defineConfig } from '@playwright/test';
import { requireLocalApiOrigin, requireRunnerEnv } from './e2e/helpers/auth-bootstrap';
import { isLocalStackUrl } from './e2e/helpers/local-stack-guard';

const baseURL = requireRunnerEnv('PLAYWRIGHT_BASE_URL');
requireLocalApiOrigin();
if (!isLocalStackUrl(baseURL)) {
  throw new Error('PLAYWRIGHT_BASE_URL must point to the disposable loopback stack.');
}

export default defineConfig({
  globalSetup: './e2e/modules-global-setup.ts',
  testDir: './e2e',
  testMatch: ['**/modules-*.spec.ts'],
  outputDir: process.env.MODULE_ARTIFACTS_DIR || './test-results/modules',
  timeout: 24 * 60 * 1000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 1,
  retries: 0,
  reporter: [['./e2e/reporters/safe-module-reporter.cjs']],
  use: {
    baseURL,
    browserName: 'chromium',
    launchOptions: {
      args: ['--host-resolver-rules=MAP localhost 127.0.0.1'],
    },
    ignoreHTTPSErrors: true,
    serviceWorkers: 'block',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    locale: 'pt-BR',
    colorScheme: 'light',
  },
  projects: [
    {
      name: 'module-admin',
      testMatch: ['**/modules-smoke.spec.ts', '**/modules-core-access.spec.ts'],
    },
    {
      name: 'module-tst',
      testMatch: ['**/modules-core-tst.spec.ts', '**/modules-offline.spec.ts', '**/modules-phone-forms.spec.ts'],
    },
    {
      name: 'module-worker',
      testMatch: ['**/modules-core-worker.spec.ts'],
    },
    {
      name: 'module-public',
      testMatch: ['**/modules-public.spec.ts'],
      use: { storageState: { cookies: [], origins: [] } },
    },
  ],
});
