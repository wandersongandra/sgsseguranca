import { test as base, expect, type Page } from '@playwright/test';
import { installLocalStackRequestGuard } from './helpers/local-stack-guard';
import { requireRunnerEnv } from './helpers/auth-bootstrap';

const stateByProject: Record<string, string> = {
  'module-admin': 'SGS_MODULE_ADMIN_STATE_FILE',
  'module-tst': 'SGS_MODULE_TST_STATE_FILE',
  'module-worker': 'SGS_MODULE_WORKER_STATE_FILE',
};

export const test = base.extend<{}, { modulePage: Page }>({
  modulePage: [
    async ({ browser }, use, workerInfo) => {
      const stateName = stateByProject[workerInfo.project.name];
      if (!stateName) throw new Error('Unknown synthetic module test project.');
      const context = await browser.newContext({
        baseURL: requireRunnerEnv('PLAYWRIGHT_BASE_URL'),
        storageState: requireRunnerEnv(stateName),
        ignoreHTTPSErrors: true,
        serviceWorkers: 'block',
        viewport: { width: 375, height: 812 },
        locale: 'pt-BR',
        colorScheme: 'light',
      });
      const page = await context.newPage();
      await installLocalStackRequestGuard(page);
      await use(page);
      // Every refresh rotates the refresh token, and replaying a rotated one
      // makes the API revoke all of the user's sessions. Playwright starts a
      // new worker after a failed test; saving the session this worker ended
      // with lets the next one continue it instead of replaying the token the
      // global setup captured.
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
      await context.storageState({ path: requireRunnerEnv(stateName) }).catch(() => undefined);
      await context.close();
    },
    { scope: 'worker' },
  ],
});

export { expect };
