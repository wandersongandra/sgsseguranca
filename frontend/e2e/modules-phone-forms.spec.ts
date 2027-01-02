import { test, expect } from './module-test';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';
import { navigateToAuthenticatedRoute, requireLocalApiOrigin } from './helpers/auth-bootstrap';
import { recordModuleCases } from './helpers/module-report';

const FORMS = [
  'activities',
  'aprs',
  'arrs',
  'checklist-models',
  'checklists',
  'dds',
  'dids',
  'epis',
  'machines',
  'nonconformities',
  'photographic-reports',
  'pts',
  'risks',
  'sites',
  'tools',
  'trainings',
];

const ACTION = /^(salvar|criar|registrar|próximo)/i;

test.beforeEach(({ modulePage: page }) => page.setViewportSize({ width: 360, height: 740 }));

test('no celular, todo formulário cabe na tela e os botões são alcançáveis', async ({
  modulePage: page,
}) => {
  const problems: string[] = [];
  for (const form of FORMS) {
    await page.goto(`/dashboard/${form}/new`);
    const main = page.locator('main');
    await expect(main.getByRole('button', { name: ACTION }).first()).toBeVisible();

    const found = await main.evaluate((element) => {
      // Roda dentro da página, que não enxerga as constantes daqui.
      const action = /^(salvar|criar|registrar|próximo)/i;
      const list: string[] = [];
      if (element.scrollWidth > element.clientWidth + 1) list.push('rola de lado');
      for (const button of element.querySelectorAll('button')) {
        const name = button.innerText.trim();
        if (!action.test(name) || !button.offsetParent) continue;
        button.scrollIntoView({ block: 'center' });
        const box = button.getBoundingClientRect();
        if (box.left < 0 || box.right > innerWidth) list.push(`${name}: fora da tela`);
      }
      const field = element.querySelector<HTMLElement>('textarea, input[type=text]');
      field?.scrollIntoView({ block: 'center' });
      const box = field?.getBoundingClientRect();
      const top = box && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      if (field && top && !field.contains(top)) list.push('botões por cima do campo');
      return list;
    });
    problems.push(...found.map((problem) => `${form}: ${problem}`));
  }
  expect(problems).toEqual([]);
  await recordModuleCases({ 'phone.forms-reachable': 'PASS' });
});

test('no celular, o checklist criado do zero é escrito e salvo', async ({ modulePage: page }) => {
  await navigateToAuthenticatedRoute(page, '/dashboard/checklists/new');
  const save = page.getByRole('button', { name: 'Salvar Checklist' });
  await save.click();
  await expect(page.getByText('O item de verificação é obrigatório')).toBeVisible();

  await page.getByLabel('Texto do item 1').fill('Guarda-corpo firme');
  const saved = page.waitForResponse(
    (response) =>
      response.url() === `${requireLocalApiOrigin()}/checklists` &&
      response.request().method() === 'POST',
  );
  await save.click();
  const response = await saved;
  expect(response.status()).toBe(201);
  const { itens } = (await response.json()) as { itens: { item: string }[] };
  expect(itens.map(({ item }) => item)).toEqual(['Guarda-corpo firme']);
  await recordModuleCases({ 'phone.blank-checklist-saved': 'PASS' });
});

test.afterEach(async ({ modulePage: page }, testInfo) => {
  await writeFailureArtifacts(page, testInfo, externalRequestAttempts(page.context()).length > 0);
  assertNoExternalRequestAttempts(page.context());
});
