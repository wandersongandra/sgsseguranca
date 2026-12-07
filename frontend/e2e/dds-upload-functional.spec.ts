import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import {
  browserUiLogin,
  persistRunnerAuthState,
  requireLocalApiOrigin,
  requireRunnerEnv,
} from './helpers/auth-bootstrap';
import { isLocalStackUrl } from './helpers/local-stack-guard';
import {
  assertNoExternalRequestAttempts,
  externalRequestAttempts,
  installLocalStackRequestGuard,
  sanitizeBrowserDiagnostic,
  writeFailureArtifacts,
} from './helpers/local-stack-guard';

const apiOrigin = requireLocalApiOrigin();
const appOrigin = new URL(requireRunnerEnv('PLAYWRIGHT_BASE_URL')).origin;
const cpf = requireRunnerEnv('SGS_FUNCTIONAL_ADMIN_CPF');
const password = requireRunnerEnv('SGS_FUNCTIONAL_ADMIN_PASSWORD');
const companyTwoAdminCpf = requireRunnerEnv('SGS_FUNCTIONAL_COMPANY_TWO_ADMIN_CPF');
const companyTwoAdminPassword = requireRunnerEnv('SGS_FUNCTIONAL_COMPANY_TWO_ADMIN_PASSWORD');
const collaboratorCpf = requireRunnerEnv('SGS_FUNCTIONAL_COLLABORATOR_CPF');
const collaboratorPassword = requireRunnerEnv('SGS_FUNCTIONAL_COLLABORATOR_PASSWORD');
const siteId = requireRunnerEnv('SGS_FUNCTIONAL_SITE_ID');
const fixturePath = requireRunnerEnv('SGS_FUNCTIONAL_VIDEO_PATH');
function decodeBase32(value: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const character of value.toUpperCase().replace(/=+$/g, '').replace(/\s/g, '')) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error('MFA enrollment returned an invalid base32 secret');
    bits += index.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

function totp(secret: string, now = Date.now()): string {
  const counter = BigInt(Math.floor(now / 30_000));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = createHmac('sha1', decodeBase32(secret)).update(message).digest();
  const offset = digest.readUInt8(digest.length - 1) & 0x0f;
  const code = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(code % 1_000_000).padStart(6, '0');
}

async function browserApi(
  page: import('@playwright/test').Page,
  input: {
    path: string;
    method?: string;
    csrf?: string;
    accessToken?: string;
    companyId?: string;
    body?: unknown;
    fileBase64?: string;
  },
) {
  return page.evaluate(
    async ({ api, request }) => {
      const headers: Record<string, string> = {};
      if (request.csrf) headers['x-csrf-token'] = request.csrf;
      if (request.accessToken) headers.Authorization = `Bearer ${request.accessToken}`;
      if (request.companyId) headers['x-company-id'] = request.companyId;
      let body: BodyInit | undefined;
      if (request.fileBase64) {
        const bytes = Uint8Array.from(atob(request.fileBase64), (character) =>
          character.charCodeAt(0),
        );
        const form = new FormData();
        form.append('file', new File([bytes], 'synthetic-safety-video.mp4', { type: 'video/mp4' }));
        body = form;
      } else if (request.body !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(request.body);
      }
      const response = await fetch(`${api}${request.path}`, {
        method: request.method || 'GET',
        credentials: 'include',
        headers,
        body,
        redirect: 'error',
      });
      const payload = await response.json().catch(() => null);
      return {
        status: response.status,
        payload,
        headers: Object.fromEntries(response.headers.entries()),
      };
    },
    { api: apiOrigin!, request: input },
  );
}

async function apiLogin(
  page: import('@playwright/test').Page,
  userCpf: string,
  userPassword: string,
) {
  const csrf = await browserApi(page, { path: '/auth/csrf' });
  expect(csrf.status).toBe(200);
  const csrfToken = csrf.payload?.csrfToken;
  expect(typeof csrfToken).toBe('string');

  let login = await browserApi(page, {
    path: '/auth/login',
    method: 'POST',
    csrf: csrfToken,
    body: { cpf: userCpf, password: userPassword },
  });
  expect(login.status).toBe(200);

  if (login.payload?.mfaEnrollRequired === true) {
    login = await browserApi(page, {
      path: '/auth/login/mfa/bootstrap/activate',
      method: 'POST',
      csrf: csrfToken,
      body: {
        challengeToken: login.payload.challengeToken,
        code: totp(String(login.payload.manualEntryKey || '')),
      },
    });
  } else if (login.payload?.mfaRequired === true) {
    throw new Error('synthetic user requires a pre-enrolled MFA secret');
  }

  expect(login.status).toBe(200);
  expect(typeof login.payload?.accessToken).toBe('string');
  expect(login.payload?.user?.company_id).toBeTruthy();
  expect(login.payload?.user?.id).toBeTruthy();
  return {
    csrfToken: String(csrfToken),
    accessToken: String(login.payload.accessToken),
    user: login.payload.user as { id: string; company_id: string },
  };
}

test('browser diagnostics omit URL queries and credential-like values', () => {
  expect(isLocalStackUrl('http://127.0.0.1:8088/login')).toBe(true);
  expect(isLocalStackUrl('http://127.0.0.1:8089/auth/csrf')).toBe(true);
  expect(isLocalStackUrl('http://127.0.0.1:9000/bucket/object')).toBe(true);
  expect(isLocalStackUrl('http://127.0.0.1:5432/')).toBe(false);
  expect(isLocalStackUrl('https://api.sgsseguranca.com.br/')).toBe(false);
  expect(isLocalStackUrl('data:text/plain,synthetic')).toBe(false);
  const diagnostic = sanitizeBrowserDiagnostic(
    'CORS blocked https://storage.example.invalid/bucket/object?signature=synthetic-value Bearer synthetic-token',
  );
  expect(diagnostic).toBe(
    'CORS blocked https://storage.example.invalid/bucket/object Bearer [REDACTED]',
  );
  expect(diagnostic).not.toContain('?');
});

test.use({
  storageState: { cookies: [], origins: [] },
  trace: 'retain-on-failure',
  screenshot: 'off',
  video: 'off',
});

test.afterEach(async ({ page }, testInfo) => {
  const blockedHosts = externalRequestAttempts(page.context());
  await writeFailureArtifacts(page, testInfo, blockedHosts.length > 0);
  await persistRunnerAuthState(page);
  assertNoExternalRequestAttempts(page.context());
});
test('browser UI login, CORS/CSRF, tenant DDS upload, storage integrity and deletion', async ({
  page,
  context,
}) => {
  await installLocalStackRequestGuard(page);
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    const failure = sanitizeBrowserDiagnostic(request.failure()?.errorText ?? 'unknown');
    console.error(
      `[browser-requestfailed] ${request.method()} ${url.origin}${url.pathname} ${failure}`,
    );
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      console.error(`[browser-console-error] ${sanitizeBrowserDiagnostic(message.text())}`);
    }
  });

  expect(apiOrigin).toBeTruthy();
  expect(cpf).toBeTruthy();
  expect(password).toBeTruthy();
  expect(companyTwoAdminCpf).toBeTruthy();
  expect(companyTwoAdminPassword).toBeTruthy();
  expect(collaboratorCpf).toBeTruthy();
  expect(collaboratorPassword).toBeTruthy();
  expect(siteId).toBeTruthy();
  expect(fixturePath).toBeTruthy();

  const preflights: Array<{ status: number; headers: Record<string, string>; url: string }> = [];
  const preflightRequestPaths: string[] = [];
  const pendingPreflightCaptures: Promise<void>[] = [];
  let uploadRequestDiagnostic:
    | Promise<{
        csrfHeaderPresent: boolean;
        csrfCookiePresent: boolean;
      }>
    | undefined;
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== apiOrigin || request.method() !== 'OPTIONS') {
      return;
    }

    preflightRequestPaths.push(url.pathname);
  });
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.origin !== apiOrigin ||
      !/^\/dds\/[^/]+\/videos$/.test(url.pathname) ||
      request.method() !== 'POST'
    ) {
      return;
    }

    uploadRequestDiagnostic = request.allHeaders().then((headers) => {
      const csrfHeader = headers['x-csrf-token'];
      const csrfCookie = (headers.cookie ?? '')
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('csrf-token='))
        ?.slice('csrf-token='.length);

      return {
        csrfHeaderPresent: Boolean(csrfHeader),
        csrfCookiePresent: Boolean(csrfCookie),
      };
    });
  });
  let browserSentEdgeKey = false;

  page.on('request', (request) => {
    if (request.url().startsWith(apiOrigin!) && request.headers()['x-loadtest-key']) {
      browserSentEdgeKey = true;
    }
  });
  context.on('response', (response) => {
    if (response.request().method() === 'OPTIONS' && response.url().startsWith(apiOrigin!)) {
      pendingPreflightCaptures.push(
        response.allHeaders().then((headers) => {
          preflights.push({
            status: response.status(),
            headers,
            url: response.url(),
          });
        }),
      );
    }
  });
  const admin = await browserUiLogin(page, cpf!, password!);
  const onboardingClose = page.getByRole('button', { name: 'Fechar modal' });
  await onboardingClose.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => undefined);
  if (await onboardingClose.isVisible()) {
    await onboardingClose.click();
  }
  const csrfRefresh = await browserApi(page, { path: '/auth/csrf' });
  expect(csrfRefresh.status).toBe(200);
  const csrfToken =
    typeof csrfRefresh.payload?.csrfToken === 'string' ? csrfRefresh.payload.csrfToken : '';
  expect(csrfToken).toBeTruthy();
  const accessToken = admin.accessToken;
  const user = admin.user;

  const cookies = await context.cookies(apiOrigin!);
  const refreshCookie = cookies.find((cookie) => cookie.name === 'refresh_token');
  const csrfCookie = cookies.find((cookie) => cookie.name === 'csrf-token');
  expect(refreshCookie?.httpOnly).toBe(true);
  expect(refreshCookie?.path).toBe('/');
  expect(refreshCookie?.domain).toBe('localhost');
  expect(refreshCookie?.sameSite).toBe('Strict');
  expect(refreshCookie?.secure).toBe(true);
  expect(csrfCookie?.httpOnly).toBe(false);
  expect(csrfCookie?.domain).toBe('localhost');
  expect(csrfCookie?.path).toBe('/');
  expect(csrfCookie?.sameSite).toBe('Strict');
  expect(csrfCookie?.secure).toBe(true);
  console.log('PASS browser login, host-only cookies, strict same-site and CSRF bootstrap');

  const created = await context.request.post(`${apiOrigin}/dds`, {
    headers: {
      origin: appOrigin,
      authorization: `Bearer ${accessToken}`,
      'x-csrf-token': csrfToken,
      'x-company-id': user.company_id,
    },
    data: {
      tema: 'DDS funcional sintético - Ciclo 35',
      conteudo: 'Registro criado exclusivamente no runner efêmero do GitHub Actions.',
      data: new Date().toISOString().slice(0, 10),
      site_id: siteId,
      facilitador_id: user.id,
    },
  });
  const createdPayload = (await created.json().catch(() => null)) as { id?: string } | null;
  console.error('[setup-api-response] POST /dds status=' + created.status());
  expect(created.status()).toBe(201);
  const ddsId = createdPayload?.id;
  expect(ddsId).toBeTruthy();
  if (!ddsId) throw new Error('DDS fixture creation returned no id.');

  const video = await readFile(fixturePath!);
  expect(video.subarray(4, 8).toString()).toBe('ftyp');
  const expectedHash = createHash('sha256').update(video).digest('hex');
  await page.goto(`/dashboard/dds/edit/${encodeURIComponent(ddsId)}?resume_videos=1`);
  await expect(page.getByRole('heading', { name: 'Vídeos governados' })).toBeVisible();
  const uploadResponsePromise = page.waitForResponse(
    (response) =>
      response.url().includes(`/dds/${ddsId}/videos`) && response.request().method() === 'POST',
  );
  const uploadButton = page.getByRole('button', { name: 'Adicionar vídeo' });
  await expect(uploadButton).toBeEnabled();
  const fileChooserPromise = page.waitForEvent('filechooser');
  await uploadButton.click();
  await (await fileChooserPromise).setFiles(fixturePath!);
  const uploadResponse = await uploadResponsePromise;
  const uploaded = await uploadResponse.json();
  expect(uploadResponse.status()).toBe(201);
  const uploadRequestHeaders = uploadResponse.request().headers();
  expect(uploadRequestHeaders['x-csrf-token']).toBeTruthy();
  const requestDiagnostic = await uploadRequestDiagnostic;
  console.error(
    '[browser-upload-diagnostic] csrf_header=' +
      Boolean(requestDiagnostic?.csrfHeaderPresent) +
      ' csrf_cookie=' +
      Boolean(requestDiagnostic?.csrfCookiePresent),
  );
  expect(requestDiagnostic?.csrfHeaderPresent).toBe(true);
  expect(requestDiagnostic?.csrfCookiePresent).toBe(true);
  // The UI may refresh CSRF after the initial bootstrap; the server validates
  // the current header-cookie pair before returning the successful upload.
  const attachment = uploaded?.attachment;
  expect(attachment?.company_id).toBe(user.company_id);
  expect(attachment?.document_id).toBe(ddsId);
  expect(attachment?.uploaded_by_id).toBe(user.id);
  expect(attachment?.size_bytes).toBe(video.byteLength);
  expect(attachment?.file_hash).toBe(expectedHash);
  expect(attachment?.availability).toBe('stored');
  console.log('PASS upload response, DDS/tenant/author association and SHA-256');

  await Promise.all(pendingPreflightCaptures);
  const normalizedPreflightPaths = preflightRequestPaths.map((path) =>
    path.replace(/^\/dds\/[^/]+(?=\/|$)/, '/dds/{id}'),
  );
  console.log(
    `BROWSER_PREFLIGHT_PATHS=${normalizedPreflightPaths.length ? normalizedPreflightPaths.join(',') : 'none'}`,
  );
  const uploadPath = `/dds/${ddsId}/videos`;
  const preflight = preflights.find((item) => new URL(item.url).pathname === uploadPath);
  expect(preflight, 'browser must issue an actual cross-origin upload preflight').toBeTruthy();
  expect(preflight?.status).toBe(204);
  expect(preflight?.headers['access-control-allow-origin']).toBe(appOrigin);
  expect(preflight?.headers['access-control-allow-credentials']).toBe('true');
  expect(preflight?.headers['access-control-allow-origin']).not.toBe('*');
  const allowedHeaders = preflight?.headers['access-control-allow-headers']?.toLowerCase() || '';
  expect(allowedHeaders).toContain('authorization');
  expect(allowedHeaders).toContain('x-csrf-token');
  expect(browserSentEdgeKey).toBe(false);

  const listed = await browserApi(page, {
    path: `/dds/${encodeURIComponent(ddsId)}/videos`,
    accessToken,
    companyId: user.company_id,
  });
  expect(listed.status).toBe(200);
  expect(listed.payload).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: attachment.id,
        company_id: user.company_id,
        document_id: ddsId,
      }),
    ]),
  );

  const access = await browserApi(page, {
    path: `/dds/${encodeURIComponent(ddsId)}/videos/${encodeURIComponent(attachment.id)}/access`,
    accessToken,
    companyId: user.company_id,
  });
  expect(access.status).toBe(200);
  expect(access.payload?.availability).toBe('ready');
  expect(typeof access.payload?.url).toBe('string');
  const browserStorageUrl = new URL(access.payload.url);
  expect(browserStorageUrl.hostname).toBe('s3mock-loadtest');
  browserStorageUrl.hostname = '127.0.0.1';
  browserStorageUrl.port = '9000';
  const downloadPage = await context.newPage();
  const download = await downloadPage.goto(browserStorageUrl.toString());
  expect(download?.status()).toBe(200);
  expect(
    createHash('sha256')
      .update(await download!.body())
      .digest('hex'),
  ).toBe(expectedHash);
  console.log('PASS storage download returned identical bytes');

  const deleteCsrf = await browserApi(page, { path: '/auth/csrf' });
  expect(deleteCsrf.status).toBe(200);
  const deleteCsrfToken =
    typeof deleteCsrf.payload?.csrfToken === 'string' ? deleteCsrf.payload.csrfToken : '';
  expect(deleteCsrfToken).toBeTruthy();
  const deleteCsrfCookieMatches = await page.evaluate(
    (token) => document.cookie.split(';').some((cookie) => cookie.trim() === `csrf-token=${token}`),
    deleteCsrfToken,
  );
  expect(deleteCsrfCookieMatches).toBe(true);

  const removed = await browserApi(page, {
    path: `/dds/${encodeURIComponent(ddsId)}/videos/${encodeURIComponent(attachment.id)}`,
    method: 'DELETE',
    csrf: deleteCsrfToken,
    accessToken,
    companyId: user.company_id,
  });
  expect(removed.status).toBe(200);
  expect(removed.payload?.attachments).toEqual([]);
  expect(removed.payload?.attachment?.removed_at).toBeTruthy();
  const afterDelete = await browserApi(page, {
    path: `/dds/${encodeURIComponent(ddsId)}/videos/${encodeURIComponent(attachment.id)}/access`,
    accessToken,
    companyId: user.company_id,
  });
  expect(afterDelete.status).toBe(404);
  const deletedObject = await downloadPage.goto(browserStorageUrl.toString()).catch(() => null);
  expect(deletedObject?.status()).toBe(404);
  await downloadPage.close();
  console.log('PASS authorized deletion removed the database attachment and stored object');

  const collaborator = await apiLogin(page, collaboratorCpf!, collaboratorPassword!);
  expect(collaborator.user.company_id).toBe(user.company_id);
  const deniedUpload = await browserApi(page, {
    path: `/dds/${encodeURIComponent(ddsId)}/videos`,
    method: 'POST',
    csrf: collaborator.csrfToken,
    accessToken: collaborator.accessToken,
    companyId: collaborator.user.company_id,
    fileBase64: Buffer.from('synthetic-denied-upload').toString('base64'),
  });
  expect(deniedUpload.status).toBe(403);

  const companyTwoAdmin = await apiLogin(page, companyTwoAdminCpf!, companyTwoAdminPassword!);
  expect(companyTwoAdmin.user.company_id).not.toBe(user.company_id);
  const crossTenantRead = await browserApi(page, {
    path: `/dds/${encodeURIComponent(ddsId)}/videos`,
    accessToken: companyTwoAdmin.accessToken,
    companyId: companyTwoAdmin.user.company_id,
  });
  expect([403, 404]).toContain(crossTenantRead.status);
  console.log('PASS role-based upload denial and cross-tenant DDS isolation');

  expect(preflights.length).toBeGreaterThan(0);
  console.log(`PASS browser observed ${preflights.length} CORS preflight response(s)`);
});
