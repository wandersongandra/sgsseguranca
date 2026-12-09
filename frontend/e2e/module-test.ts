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
      try {
        await use(page);
      } finally {
        await context.close();
      }
    },
    { scope: 'worker' },
  ],
});

export { expect };
