import { readFile } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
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
    role: 'company admin',
  },
  {
    cpf: 'SGS_MODULE_TST_CPF',
    password: 'SGS_MODULE_TST_PASSWORD',
    state: 'SGS_MODULE_TST_STATE_FILE',
    role: 'TST',
  },
  {
    cpf: 'SGS_MODULE_WORKER_CPF',
    password: 'SGS_MODULE_WORKER_PASSWORD',
    state: 'SGS_MODULE_WORKER_STATE_FILE',
    role: 'worker',
  },
] as const;

const credentialPattern = new RegExp(
  String.raw`\b[\w-]*(?:token|secret|password|key|credential|authorization|session)[\w-]*["']?` +
    String.raw`\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s]+)`,
  'gi',
);
const cookiePattern = /\b[\w-]*cookie["']?\s*[:=]\s*[^\r\n]*/gi;

function sanitizeSetupDiagnostic(message: string): string {
  return message
    .replace(/[A-Za-z][A-Za-z\d+.-]*:\/\/[^\s<>"']+/gi, '[URL REDACTED]')
    .replace(/\?[^\s"']*/g, '')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+\S+/gi, 'Basic [REDACTED]')
    .replace(cookiePattern, '[COOKIE REDACTED]')
    .replace(credentialPattern, '[CREDENTIAL REDACTED]')
    .replace(/\b\d{11}\b/g, '[IDENTIFIER REDACTED]')
    .replace(
      /\b(?:\+?55[\s.-]?)?(?:\(?\d{2}\)?[\s.-]?)?\d{4,5}[\s.-]?\d{4}\b/g,
      '[PHONE REDACTED]',
    )
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL REDACTED]')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[ID REDACTED]')
    .replace(/\b[A-Za-z0-9+/_=-]{32,}\b/g, '[VALUE REDACTED]')
    .replace(/\b[A-Z]:\\Users\\[^\\\s]+/gi, '[USER PATH REDACTED]')
    .replace(/\s+/g, ' ')
    .slice(0, 400);
}

/**
 * The first dashboard visit of a synthetic user opens the onboarding tour, a
 * modal dialog that hides the rest of the page from assistive technology.
 * Close it once, as a returning user would have, before saving the session.
 */
async function dismissOnboardingTour(page: Page): Promise<void> {
  const tour = page.getByRole('dialog').filter({ hasText: 'Primeiros passos' });
  const shown = await tour
    .waitFor({ state: 'visible', timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return;
  await tour.getByRole('button', { name: 'Fechar modal' }).first().click();
  await tour.waitFor({ state: 'hidden', timeout: 5_000 });
}

export default async function globalSetup(): Promise<void> {
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let stage = 'browser launch';
  try {
    browser = await chromium.launch();
    for (const account of accounts) {
      stage = `${account.role} login`;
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
        stage = `${account.role} onboarding`;
        await dismissOnboardingTour(page);
        assertNoExternalRequestAttempts(context);
        await context.storageState({ path: requireRunnerEnv(account.state) });
      } finally {
        await context.close();
      }
    }

    stage = 'synthetic MFA seed validation';
    const seed = await readFile(requireRunnerEnv('SGS_FUNCTIONAL_MFA_SECRET_FILE'), 'utf8');
    if (!seed.trim()) throw new Error('Synthetic MFA setup did not produce a seed.');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown setup error.';
    const safeMessage = sanitizeSetupDiagnostic(message);
    console.error(`[module-global-setup] ${stage} failed: ${safeMessage}`);
    throw new Error(`Module browser setup failed during ${stage}.`);
  } finally {
    await browser?.close();
  }
}
