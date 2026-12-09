import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { browserUiLogin, requireRunnerEnv } from './helpers/auth-bootstrap';
import {
  assertNoExternalRequestAttempts,
  installLocalStackRequestGuard,
} from './helpers/local-stack-guard';

const accounts = [
  {
    cpf: 'SGS_FUNCTIONAL_ADMIN_CPF',
    password: 'SGS_FUNCTIONAL_ADMIN_PASSWORD',
    state: 'SGS_MODULE_ADMIN_STATE_FILE',
  },
  {
    cpf: 'SGS_MODULE_TST_CPF',
    password: 'SGS_MODULE_TST_PASSWORD',
    state: 'SGS_MODULE_TST_STATE_FILE',
  },
  {
    cpf: 'SGS_MODULE_WORKER_CPF',
    password: 'SGS_MODULE_WORKER_PASSWORD',
    state: 'SGS_MODULE_WORKER_STATE_FILE',
  },
] as const;

export default async function globalSetup(): Promise<void> {
  const browser = await chromium.launch();
  try {
    for (const account of accounts) {
      const context = await browser.newContext({
        baseURL: requireRunnerEnv('PLAYWRIGHT_BASE_URL'),
        ignoreHTTPSErrors: true,
        serviceWorkers: 'block',
      });
      try {
        const page = await context.newPage();
        await installLocalStackRequestGuard(page);
        await browserUiLogin(
          page,
          requireRunnerEnv(account.cpf),
          requireRunnerEnv(account.password),
        );
        assertNoExternalRequestAttempts(context);
        await context.storageState({ path: requireRunnerEnv(account.state) });
      } finally {
        await context.close();
      }
    }

    const seed = await readFile(requireRunnerEnv('SGS_FUNCTIONAL_MFA_SECRET_FILE'), 'utf8');
    if (!seed.trim()) throw new Error('Synthetic MFA setup did not produce a seed.');
  } finally {
    await browser.close();
  }
}
