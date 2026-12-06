import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import { persistRunnerAuthState } from './helpers/auth-bootstrap';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  installLocalStackRequestGuard,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';

async function installAxe(page: Page) {
  await page.addScriptTag({
    content: fs.readFileSync('node_modules/axe-core/axe.min.js', 'utf8'),
  });
}

async function assertAxe(page: Page, routeName: string) {
  await installAxe(page);
  const result = await page.evaluate(async () => {
    const axeApi = (
      globalThis as typeof globalThis & {
        axe: { run: () => Promise<{ violations: Array<{ id: string; impact: string | null }> }> };
      }
    ).axe;
    return axeApi.run();
  });
  const seriousOrCritical = result.violations.filter(
    (item) => item.impact === 'serious' || item.impact === 'critical',
  );
  console.log(
    `AXE_ROUTE=${routeName} AXE_VIOLATIONS=${result.violations.length} AXE_SERIOUS_CRITICAL=${seriousOrCritical.length}`,
  );
  expect(seriousOrCritical, `${routeName}: serious/critical Axe violations`).toEqual([]);
}

test.describe('DDS - Axe autenticado no ambiente sintético', () => {
  test.beforeEach(async ({ page }) => {
    await installLocalStackRequestGuard(page);
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/dashboard(?:\/)?$/);
  });

  test.afterEach(async ({ page }, testInfo) => {
    const blockedHosts = externalRequestAttempts(page.context());
    await writeFailureArtifacts(page, testInfo, blockedHosts.length > 0);
    assertNoExternalRequestAttempts(page.context());
    if (testInfo.status === 'passed' && testInfo.expectedStatus === 'passed') {
      await persistRunnerAuthState(page);
    }
  });
  test('não apresenta violações serious/critical no cockpit, lista e formulário DDS', async ({
    page,
  }) => {
    await expect(page).toHaveURL(/\/dashboard(?:\/)?$/);

    await page.goto('/dashboard');
    await expect(page).toHaveTitle(/dashboard|sgs/i);
    await assertAxe(page, 'dashboard');

    await page.goto('/dashboard/dds');
    await expect(page.getByText('Cockpit DDS', { exact: true })).toBeVisible();
    const onboardingClose = page.getByRole('button', { name: 'Fechar modal' });
    await onboardingClose
      .waitFor({ state: 'visible', timeout: 3_000 })
      .then(() => onboardingClose.click())
      .catch(() => undefined);
    await assertAxe(page, 'dds-list');

    await page.goto('/dashboard/dds/new');
    await expect(page.getByLabel('Tema do DDS')).toBeVisible();
    await assertAxe(page, 'dds-form');
  });
});
