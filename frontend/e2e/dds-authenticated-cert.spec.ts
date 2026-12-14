import { expect, test } from '@playwright/test';
import { navigateToAuthenticatedRoute, persistRunnerAuthState } from './helpers/auth-bootstrap';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  installLocalStackRequestGuard,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';

const siteId = '00000000-0000-4000-8000-000000000002';
test.describe('DDS - certificação autenticada no ambiente sintético', () => {
  test.beforeEach(async ({ page }) => {
    await installLocalStackRequestGuard(page);
    await navigateToAuthenticatedRoute(page, '/dashboard');
    await expect(page).toHaveURL(/\/dashboard(?:\/)?$/);
  });

  test.afterEach(async ({ page }, testInfo) => {
    const blockedHosts = externalRequestAttempts(page.context());
    await writeFailureArtifacts(page, testInfo, blockedHosts.length > 0);
    await persistRunnerAuthState(page);
    assertNoExternalRequestAttempts(page.context());
  });
  test('abre o Cockpit DDS e cria um registro governado', async ({ page }) => {
    await expect(page).toHaveURL(/\/dashboard(?:\/)?$/);
    await navigateToAuthenticatedRoute(page, '/dashboard/dds');
    await expect(page.getByText('Cockpit DDS', { exact: true })).toBeVisible();
    const onboardingClose = page.getByRole('button', { name: 'Fechar modal' });
    await onboardingClose
      .waitFor({ state: 'visible', timeout: 3_000 })
      .then(() => onboardingClose.click())
      .catch(() => undefined);
    await page.getByRole('link', { name: 'Novo DDS' }).first().click();
    await expect(page).toHaveURL(/\/dashboard\/dds\/new/);
    await expect(page.getByLabel('Tema do DDS')).toBeVisible();

    await page.getByLabel('Tema do DDS').fill('DDS certificação runtime 2026-08-16');
    await page
      .getByLabel('Conteúdo do DDS')
      .fill('Registro sintético para prova autenticada, tenant, site e governança.');
    await page.getByLabel('Data do DDS').fill('2026-08-16');
    await page.getByLabel('Site ou unidade do DDS').selectOption(siteId);
    await page.locator('#dds-facilitador-id').selectOption({ index: 1 });
    await page
      .getByRole('button', { name: /capturar assinatura e incluir no DDS/i })
      .first()
      .click();
    await page.getByRole('button', { name: 'Digital', exact: true }).click();
    const signatureCanvas = page.locator('canvas').last();
    await expect(signatureCanvas).toBeVisible();
    const canvasBox = await signatureCanvas.boundingBox();
    if (!canvasBox) throw new Error('canvas de assinatura indisponível');
    await page.mouse.move(canvasBox.x + 30, canvasBox.y + canvasBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      canvasBox.x + canvasBox.width - 30,
      canvasBox.y + canvasBox.height / 2 + 8,
      {
        steps: 4,
      },
    );
    await page.mouse.up();
    await page.getByRole('button', { name: 'Confirmar assinatura' }).click();
    await page.getByRole('button', { name: 'Salvar DDS' }).click();

    await expect(page).toHaveURL(/\/dashboard\/dds\/edit\//, { timeout: 30_000 });
  });

  test('mantém navegação essencial operável por teclado em mobile', async ({ page }) => {
    await expect(page).toHaveURL(/\/dashboard(?:\/)?$/);
    await navigateToAuthenticatedRoute(page, '/dashboard/dds');
    await expect(page.getByText('Cockpit DDS', { exact: true })).toBeVisible();
    const onboardingClose = page.getByRole('button', { name: 'Fechar modal' });
    await onboardingClose
      .waitFor({ state: 'visible', timeout: 3_000 })
      .then(() => onboardingClose.click())
      .catch(() => undefined);

    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toBeVisible();
  });
});
