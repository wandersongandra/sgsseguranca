import { expect, test } from '@playwright/test';
import { browserUiLogin, requireRunnerEnv } from './helpers/auth-bootstrap';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  installLocalStackRequestGuard,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';

const adminCpf = requireRunnerEnv('SGS_FUNCTIONAL_ADMIN_CPF');
const adminPassword = requireRunnerEnv('SGS_FUNCTIONAL_ADMIN_PASSWORD');

test('autentica o administrador sintético pelo fluxo real e inicializa MFA', async ({ page }) => {
  await installLocalStackRequestGuard(page);
  await browserUiLogin(page, adminCpf, adminPassword);
  await page.context().storageState({
    path: requireRunnerEnv('SGS_FUNCTIONAL_AUTH_STATE_FILE'),
  });
  await expect(page).toHaveURL(/\/dashboard(?:\/|$)/);
});

test.afterEach(async ({ page }, testInfo) => {
  const blockedHosts = externalRequestAttempts(page.context());
  await writeFailureArtifacts(page, testInfo, blockedHosts.length > 0);
  assertNoExternalRequestAttempts(page.context());
});
