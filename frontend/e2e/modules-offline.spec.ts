import type { Page } from '@playwright/test';
import { test, expect } from './module-test';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';
import { requireLocalApiOrigin, requireRunnerEnv } from './helpers/auth-bootstrap';
import { recordModuleCases } from './helpers/module-report';

/** Abre o painel e devolve um cliente da API com a sessão que ele recebeu. */
async function openSession(page: Page) {
  const api = requireLocalApiOrigin();
  const session = page.waitForRequest(
    (request) =>
      request.url() === `${api}/auth/me` && Boolean(request.headers().authorization),
  );
  await page.goto('/dashboard');
  const { authorization = '', 'x-company-id': companyId = '' } = (await session).headers();
  const csrf = await page.request.get(`${api}/auth/csrf`);
  const headers = {
    authorization,
    'x-company-id': companyId,
    'x-csrf-token': ((await csrf.json()) as { csrfToken: string }).csrfToken,
  };
  return {
    create: async (path: string, data: object) => {
      const response = await page.request.post(api + path, { headers, data });
      expect(response.status()).toBe(201);
      return (await response.json()) as { id: string };
    },
    countByTitle: async (path: string, title: string) => {
      const response = await page.request.get(api + path, {
        headers,
        params: { search: title, limit: 50 },
      });
      const { data } = (await response.json()) as { data: { titulo: string }[] };
      return data.filter(({ titulo }) => titulo === title).length;
    },
  };
}

test('o que foi salvo sem sinal chega ao servidor uma vez só', async ({ modulePage: page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  const session = await openSession(page);
  const siteId = requireRunnerEnv('LOADTEST_SITE_ID');
  const title = `SGS CI checklist sem sinal ${Date.now()}`;
  const model = await session.create('/checklists', {
    titulo: 'SGS CI modelo para o teste sem sinal',
    data: '2026-01-15',
    site_id: siteId,
    is_modelo: true,
    itens: [
      {
        item: 'Área isolada e sinalizada',
        tipo_resposta: 'sim_nao_na',
        obrigatorio: true,
        peso: 1,
      },
    ],
  });
  await page.goto(`/dashboard/checklists/fill/${model.id}`);
  await expect(page.getByText('Área isolada e sinalizada')).toBeVisible();
  await page.getByLabel('Título do Checklist').fill(title);
  await page.getByLabel('Obra ou setor do checklist').selectOption(siteId);

  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Salvar Checklist' }).click();
  await expect(page.getByText('Checklist salvo na fila offline')).toBeVisible();
  await expect(page.getByTitle('Sincronizar itens salvos offline')).toBeVisible();

  // O servidor grava e a resposta se perde: a fila tenta de novo sem duplicar.
  let attempts = 0;
  await page.route('**/checklists/fill-from-model/*', async (route) => {
    attempts += 1;
    if (attempts > 1) return route.continue();
    await route.fetch();
    return route.abort('connectionreset');
  });
  await page.context().setOffline(false);

  await expect(page.getByTitle('Sincronizar itens salvos offline')).toBeHidden({
    timeout: 60_000,
  });
  expect(attempts).toBeGreaterThan(1);
  expect(await session.countByTitle('/checklists', title)).toBe(1);
  await recordModuleCases({ 'offline.saved-once': 'PASS' });
});

test.afterEach(async ({ modulePage: page }, testInfo) => {
  await page.unrouteAll({ behavior: 'wait' });
  await page.context().setOffline(false);
  await writeFailureArtifacts(
    page,
    testInfo,
    externalRequestAttempts(page.context()).length > 0,
  );
  assertNoExternalRequestAttempts(page.context());
});
