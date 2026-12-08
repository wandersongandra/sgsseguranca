import { defineConfig } from '@playwright/test';
import { requireLocalApiOrigin, requireRunnerEnv } from './e2e/helpers/auth-bootstrap';
import { isLocalStackUrl } from './e2e/helpers/local-stack-guard';

const baseURL = requireRunnerEnv('PLAYWRIGHT_BASE_URL');
requireLocalApiOrigin();
if (!isLocalStackUrl(baseURL)) {
  throw new Error('PLAYWRIGHT_BASE_URL must point to the disposable local stack.');
}

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL,
    browserName: 'chromium',
    ignoreHTTPSErrors: true,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'off',
    video: 'off',
    locale: 'pt-BR',
    colorScheme: 'light',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: 'auth-bootstrap',
      testMatch: ['**/auth-bootstrap.setup.ts'],
    },
    {
      name: 'h8-browser',
      testMatch: [
        '**/dds-authenticated-cert.spec.ts',
        '**/dds-axe-authenticated.spec.ts',
        '**/dds-upload-functional.spec.ts',
        '**/pt-authenticated-visual.spec.ts',
      ],
      use: {
        storageState: requireRunnerEnv('SGS_FUNCTIONAL_AUTH_STATE_FILE'),
      },
    },
  ],
});
