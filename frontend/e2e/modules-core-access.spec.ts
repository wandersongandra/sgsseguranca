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

type UsersCall = { search: boolean; status: number; count: Promise<number> };

/**
 * One sanitized line for a failed run: the step reached, the user list calls
 * (status and result count only), the select options and where the page is.
 */
async function logAccessDiagnostics(
  page: import('@playwright/test').Page,
  stage: string,
  usersCalls: UsersCall[],
  stepUpStatus: number | null,
): Promise<void> {
  const counts = await Promise.all(usersCalls.map((call) => call.count));
  const statusSummary = (calls: UsersCall[]) =>
    Object.entries(
      calls.reduce<Record<string, number>>((acc, call) => {
        acc[String(call.status)] = (acc[String(call.status)] || 0) + 1;
        return acc;
      }, {}),
    )
      .map(([status, count]) => `${status}x${count}`)
      .join('_') || 'none';
  const searchCalls = usersCalls.filter((call) => call.search);
  const lastSearchIndex = usersCalls.lastIndexOf(searchCalls.at(-1) as UsersCall);
  const manager = page.getByRole('region', { name: 'Módulos por usuário' });
  const searchValueLength = await manager
    .getByLabel('Buscar usuário')
    .inputValue({ timeout: 1_000 })
    .then(
      (value) => value.length,
      () => -1,
    );
  const optionCount = await manager
    .getByLabel('Usuário', { exact: true })
    .locator('option')
    .count()
    .catch(() => -1);
  const errorToast = await page
    .getByText('Não foi possível carregar os usuários da empresa.')
    .isVisible()
    .catch(() => false);
  const pathname = (() => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return '';
    }
  })();
  const facts = [
    `stage=${stage}`,
    `usersGet=${usersCalls.length}`,
    `usersStatus=${statusSummary(usersCalls)}`,
    `usersSearchGet=${searchCalls.length}`,
    `usersSearchStatus=${statusSummary(searchCalls)}`,
    `lastSearchCount=${lastSearchIndex >= 0 ? counts[lastSearchIndex] : -1}`,
    `searchValueLength=${searchValueLength}`,
    `optionCount=${optionCount}`,
    `errorToast=${errorToast}`,
    `stepUpStatus=${stepUpStatus ?? 'none'}`,
    `onSettings=${pathname.startsWith('/dashboard/settings')}`,
    `onLogin=${pathname.startsWith('/login')}`,
  ];
  console.error(`[module-access-diagnostics] ${facts.join(' ')}`);
}

test('module access change accepts step-up from an MFA-enabled company admin', async ({
  modulePage,
}) => {
  const page = modulePage;
  const apiOrigin = new URL(requireRunnerEnv('NEXT_PUBLIC_API_URL')).origin;
  const usersCalls: UsersCall[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (
      url.origin === apiOrigin &&
      url.pathname.replace(/\/+$/, '') === '/users' &&
      response.request().method() === 'GET'
    ) {
      usersCalls.push({
        search: url.searchParams.has('search'),
        status: response.status(),
        count: response.json().then(
          (body: unknown) => {
            const data = (body as { data?: unknown } | null)?.data;
            return Array.isArray(data) ? data.length : -1;
          },
          () => -1,
        ),
      });
    }
  });
  let stage = 'start';
  let stepUpStatus: number | null = null;
  try {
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
    stage = 'goto';
    await page.goto('/dashboard/settings');
    const onboardingClose = page.getByRole('button', { name: 'Fechar modal' });
    const onboardingVisible = await onboardingClose
      .waitFor({ state: 'visible', timeout: 3_000 })
      .then(() => true)
      .catch(() => false);
    if (onboardingVisible) await onboardingClose.click();
    stage = 'heading';
    // Everything below is scoped to the module access section: the settings
    // page has other selects and checkboxes before it (LGPD request type).
    const manager = page.getByRole('region', { name: 'Módulos por usuário' });
    await expect(manager.getByRole('heading', { name: 'Módulos por usuário' })).toBeVisible();

    stage = 'company';
    await expect(manager.getByText('Empresa atual', { exact: true })).toBeVisible();
    stage = 'initial_users';
    const initialUsersResponse = await initialUsersResponsePromise;
    expect(initialUsersResponse.status()).toBe(200);
    const userSearch = manager.getByLabel('Buscar usuário');
    stage = 'search_enabled';
    await expect(userSearch).toBeEnabled();
    const searchTerm = 'SGS_LOADTEST_SYNTHETIC Worker A';
    stage = 'search_fill';
    await userSearch.fill(searchTerm);
    await expect(userSearch).toHaveValue(searchTerm);
    stage = 'search_result';
    const userSelect = manager.getByLabel('Usuário', { exact: true });
    const targetId = requireRunnerEnv('LOADTEST_WORKER_A_ID');
    await expect(
      userSelect.locator('option').filter({ hasText: 'SGS_LOADTEST_SYNTHETIC Worker A' }),
    ).toHaveCount(1);
    stage = 'select_user';
    await userSelect.selectOption(targetId);

    stage = 'toggle_module';
    const moduleCheckbox = manager.getByRole('checkbox').first();
    await expect(moduleCheckbox).toBeEnabled();
    if (await moduleCheckbox.isChecked()) await moduleCheckbox.uncheck();
    else await moduleCheckbox.check();

    const secret = (
      await readFile(requireRunnerEnv('SGS_FUNCTIONAL_MFA_SECRET_FILE'), 'utf8')
    ).trim();
    const code = generateTotpCode({ secret, time: new Date(Date.now() + 30_000) });
    stage = 'step_up';
    await manager.getByLabel('Método de confirmação').selectOption('mfa');
    await manager.getByPlaceholder('Código MFA').fill(code);
    const stepUpResponsePromise = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/auth/step-up/verify') &&
        response.request().method() === 'POST',
      { timeout: 20_000 },
    );
    await manager.getByRole('button', { name: 'Salvar módulos' }).click();
    const response = await stepUpResponsePromise;
    stepUpStatus = response.status();
    // POST /auth/step-up/verify answers 201 Created (Nest default for POST).
    const passed = response.status() === 200 || response.status() === 201;
    await recordModuleCases({ 'mfa.module-access-step-up': passed ? 'PASS' : 'FAIL' });
    expect([200, 201]).toContain(response.status());
    stage = 'saved_toast';
    await expect(page.getByText('Módulos do usuário atualizados com sucesso.')).toBeVisible();
  } catch (error) {
    await logAccessDiagnostics(page, stage, usersCalls, stepUpStatus);
    throw error;
  }
});

test.afterEach(async ({ modulePage }, testInfo) => {
  await writeFailureArtifacts(
    modulePage,
    testInfo,
    externalRequestAttempts(modulePage.context()).length > 0,
  );
  assertNoExternalRequestAttempts(modulePage.context());
});
