import { readFile } from 'node:fs/promises';
import { test, expect } from './module-test';
import { generateTotpCode } from './helpers/module-totp';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';
import { recordModuleCases } from './helpers/module-report';
import { requireRunnerEnv } from './helpers/auth-bootstrap';

test('module access change accepts step-up from an MFA-enabled company admin', async ({
  modulePage,
}) => {
  const page = modulePage;
  const apiOrigin = new URL(requireRunnerEnv('NEXT_PUBLIC_API_URL')).origin;
  const initialUsersResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.origin === apiOrigin &&
      url.pathname.replace(/\/+$/, '') === '/users' &&
      response.request().method() === 'GET' &&
      url.searchParams.get('page') === '1' &&
      url.searchParams.get('limit') === '25' &&
      !url.searchParams.has('search')
    );
  });
  await page.goto('/dashboard/settings');
  const onboardingClose = page.getByRole('button', { name: 'Fechar modal' });
  const onboardingVisible = await onboardingClose
    .waitFor({ state: 'visible', timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  if (onboardingVisible) await onboardingClose.click();
  await expect(page.getByRole('heading', { name: 'Módulos por usuário' })).toBeVisible();

  await expect(page.getByText('Empresa atual', { exact: true })).toBeVisible();
  const initialUsersResponse = await initialUsersResponsePromise;
  expect(initialUsersResponse.status()).toBe(200);
  const userSearch = page.getByPlaceholder('Nome, CPF ou e-mail');
  await expect(userSearch).toBeEnabled();
  const searchTerm = 'SGS_LOADTEST_SYNTHETIC Worker A';
  await userSearch.fill(searchTerm);
  await expect(userSearch).toHaveValue(searchTerm);
  const userSelect = page.locator('select').first();
  const targetId = requireRunnerEnv('LOADTEST_WORKER_A_ID');
  await expect(
    userSelect.locator('option').filter({ hasText: 'SGS_LOADTEST_SYNTHETIC Worker A' }),
  ).toHaveCount(1);
  await userSelect.selectOption(targetId);

  const moduleCheckbox = page.locator('input[type="checkbox"]').first();
  await expect(moduleCheckbox).toBeEnabled();
  if (await moduleCheckbox.isChecked()) await moduleCheckbox.uncheck();
  else await moduleCheckbox.check();

  const secret = (
    await readFile(requireRunnerEnv('SGS_FUNCTIONAL_MFA_SECRET_FILE'), 'utf8')
  ).trim();
  const code = generateTotpCode({ secret, time: new Date(Date.now() + 30_000) });
  await page.getByLabel('Método de confirmação').selectOption('mfa');
  await page.getByPlaceholder('Código MFA').fill(code);
  const stepUpResponsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/auth/step-up/verify') &&
      response.request().method() === 'POST',
    { timeout: 20_000 },
  );
  await page.getByRole('button', { name: 'Salvar módulos' }).click();
  const response = await stepUpResponsePromise;
  const passed = response.status() === 200;
  await recordModuleCases({ 'mfa.module-access-step-up': passed ? 'PASS' : 'FAIL' });
  expect(response.status()).toBe(200);
  await expect(page.getByText('Módulos do usuário atualizados com sucesso.')).toBeVisible();
});

test.afterEach(async ({ modulePage }, testInfo) => {
  await writeFailureArtifacts(
    modulePage,
    testInfo,
    externalRequestAttempts(modulePage.context()).length > 0,
  );
  assertNoExternalRequestAttempts(modulePage.context());
});
