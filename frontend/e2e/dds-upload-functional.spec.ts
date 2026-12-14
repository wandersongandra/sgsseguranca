import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import {
  browserUiLogin,
  navigateToAuthenticatedRoute,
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

function normalizeApiDiagnosticPath(path: string): string {
  const pathname = new URL(path, 'http://diagnostic.invalid').pathname;
  return pathname
    .replace(/\/dds\/[^/]+(?=\/|$)/g, '/dds/:ddsId')
    .replace(/\/videos\/[^/]+(?=\/|$)/g, '/videos/:videoId');
}

function normalizeSignedObjectPath(signedUrl: string): string {
  try {
    return new URL(signedUrl).pathname === '/' ? '/' : '/:bucket/:objectKey';
  } catch {
    return '/:invalid-storage-path';
  }
}

function classifyFailureResponder(
  payload: unknown,
  headers: Record<string, string>,
): 'API' | 'Caddy' | 'storage double' | 'unknown' {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const body = payload as Record<string, unknown>;
    if (
      typeof body.statusCode === 'number' &&
      Number.isInteger(body.statusCode) &&
      (typeof body.error === 'string' || typeof body.message === 'string')
    ) {
      return 'API';
    }
  }

  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value.toLowerCase()]),
  );
  if (
    Object.keys(normalizedHeaders).some(
      (name) =>
        name.startsWith('x-amz-') || name.startsWith('x-minio-') || name.startsWith('x-s3mock-'),
    )
  ) {
    return 'storage double';
  }
  if (normalizedHeaders.server?.includes('caddy')) return 'Caddy';
  return 'unknown';
}

function apiFailureDiagnostic(
  status: number,
  payload: unknown,
  context: { method: string; path: string; headers: Record<string, string> },
): string {
  const prefix = [
    'method=' + context.method.toUpperCase(),
    'path=' + normalizeApiDiagnosticPath(context.path),
    'responder=' + classifyFailureResponder(payload, context.headers),
  ].join('; ');

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return prefix + '; HTTP ' + status + '; API status unavailable; error_class=unstructured';
  }

  const body = payload as Record<string, unknown>;
  const message = [body.error, body.message]
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  const apiStatus =
    typeof body.statusCode === 'number' && Number.isInteger(body.statusCode)
      ? body.statusCode
      : 'unavailable';
  const errorClass = /csrf/.test(message)
    ? 'csrf'
    : status === 401 || apiStatus === 401 || /unauthorized/.test(message)
      ? 'unauthorized'
      : status === 403 || apiStatus === 403 || /forbidden/.test(message)
        ? 'forbidden'
        : status === 404 || apiStatus === 404 || /not found/.test(message)
          ? 'not_found'
          : 'other';
  const apiErrorKind = /cannot delete/.test(message)
    ? 'route_not_found'
    : /objeto de storage não encontrado para o recurso autorizado/.test(message)
      ? 'storage_binding_not_found'
      : /vídeo anexado não encontrado para o documento solicitado/.test(message)
        ? 'attachment_not_found'
        : /dds com id .* não encontrado/.test(message)
          ? 'document_not_found'
          : 'unclassified';

  return (
    prefix +
    '; HTTP ' +
    status +
    '; API status ' +
    apiStatus +
    '; error_class=' +
    errorClass +
    '; api_error_kind=' +
    apiErrorKind
  );
}

function signedStorageFailureDiagnostic(
  status: number,
  signedUrl: string,
  payload: unknown,
  headers: Record<string, string>,
): string {
  return [
    'method=GET',
    'path=' + normalizeSignedObjectPath(signedUrl),
    'responder=' + classifyFailureResponder(payload, headers),
    'HTTP ' + status,
    'error_class=' + (status === 404 ? 'not_found' : 'other'),
  ].join('; ');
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

test('API failure diagnostics expose request context without values', () => {
  const sentinel = 'synthetic-secret-must-not-appear';
  const diagnostic = apiFailureDiagnostic(
    404,
    {
      statusCode: 404,
      error: 'Not Found',
      message: sentinel,
    },
    {
      method: 'delete',
      path: '/dds/synthetic-dds-id/videos/synthetic-attachment-id?token=synthetic-secret',
      headers: { server: 'Caddy' },
    },
  );

  expect(diagnostic).toBe(
    'method=DELETE; path=/dds/:ddsId/videos/:videoId; responder=API; HTTP 404; API status 404; error_class=not_found; api_error_kind=unclassified',
  );
  expect(diagnostic).not.toContain(sentinel);
  expect(diagnostic).not.toContain('synthetic-dds-id');
  expect(diagnostic).not.toContain('synthetic-attachment-id');
  expect(diagnostic).not.toContain('?');

  const storageFailure = apiFailureDiagnostic(
    404,
    {
      statusCode: 404,
      message: 'Objeto de storage não encontrado para o recurso autorizado.',
    },
    {
      method: 'DELETE',
      path: '/dds/synthetic-dds-id/videos/synthetic-attachment-id',
      headers: {},
    },
  );
  expect(storageFailure).toContain('api_error_kind=storage_binding_not_found');
  expect(storageFailure).not.toContain('synthetic-dds-id');
  expect(storageFailure).not.toContain('synthetic-attachment-id');
});

test('failure diagnostics identify proxy and storage-double responses from headers', () => {
  expect(classifyFailureResponder(null, { server: 'Caddy' })).toBe('Caddy');
  expect(classifyFailureResponder(null, { 'x-amz-request-id': 'synthetic-request-id' })).toBe(
    'storage double',
  );
});

test('signed storage diagnostics omit query strings and object identifiers', () => {
  const diagnostic = signedStorageFailureDiagnostic(
    404,
    'http://localhost:9000/private-bucket/tenant-42/dds-17/video-3.mp4?X-Amz-Signature=synthetic-signature',
    null,
    { 'x-s3mock-error': 'NoSuchKey' },
  );

  expect(diagnostic).toBe(
    'method=GET; path=/:bucket/:objectKey; responder=storage double; HTTP 404; error_class=not_found',
  );
  expect(diagnostic).not.toContain('synthetic-signature');
  expect(diagnostic).not.toContain('tenant-42');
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
test('browser UI login, CORS/CSRF, tenant DDS upload, storage metadata integrity and deletion', async ({
  page,
  context,
  request,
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

  let uploadRequestDiagnostic:
    | Promise<{
        csrfHeaderPresent: boolean;
        csrfCookiePresent: boolean;
      }>
    | undefined;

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
  await navigateToAuthenticatedRoute(
    page,
    `/dashboard/dds/edit/${encodeURIComponent(ddsId)}?resume_videos=1`,
  );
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
  await expect(page.getByText(attachment.original_name, { exact: true })).toBeVisible();
  console.log('PASS upload response, visible UI item, DDS/tenant/author association and SHA-256');

  const uploadPath = '/dds/' + encodeURIComponent(ddsId) + '/videos';
  const preflightRequestHeaders = ['authorization', 'x-csrf-token', 'x-company-id'];
  const preflightHeaders = {
    origin: appOrigin,
    'access-control-request-method': 'POST',
    'access-control-request-headers': preflightRequestHeaders.join(', '),
  };
  const allowedPreflight = await request.fetch(apiOrigin + uploadPath, {
    method: 'OPTIONS',
    headers: preflightHeaders,
  });
  expect(allowedPreflight.status()).toBe(204);
  const allowedCorsHeaders = await allowedPreflight.headers();
  expect(allowedCorsHeaders['access-control-allow-origin']).toBe(appOrigin);
  expect(allowedCorsHeaders['access-control-allow-credentials']).toBe('true');
  const allowedMethods = (allowedCorsHeaders['access-control-allow-methods'] ?? '')
    .split(',')
    .map((method) => method.trim().toLowerCase());
  expect(allowedMethods).toContain('post');
  const allowedHeaders = (allowedCorsHeaders['access-control-allow-headers'] ?? '')
    .split(',')
    .map((header) => header.trim().toLowerCase());
  expect(allowedHeaders).toEqual(expect.arrayContaining(preflightRequestHeaders));

  const deniedPreflight = await request.fetch(apiOrigin + uploadPath, {
    method: 'OPTIONS',
    headers: {
      ...preflightHeaders,
      origin: 'https://evil.example.test',
    },
  });
  const deniedCorsHeaders = await deniedPreflight.headers();
  expect(deniedCorsHeaders['access-control-allow-origin']).toBeUndefined();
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
  const signedUrl = access.payload.url;
  const browserStorageUrl = new URL(signedUrl);
  expect(browserStorageUrl.origin).toBe('http://localhost:9000');
  const download = await request.get(signedUrl).catch(() => null);
  if (!download) {
    throw new Error(
      'method=GET; path=/:bucket/:objectKey; responder=unknown; transport_error',
    );
  }
  const downloadHeaders = await download.headers();
  if (download.status() !== 200) {
    let payload: unknown = null;
    if (downloadHeaders['content-type']?.includes('json')) {
      payload = await download.json().catch(() => null);
    }
    throw new Error(
      'Signed storage download failed (' +
        signedStorageFailureDiagnostic(
          download.status(),
          signedUrl,
          payload,
          downloadHeaders,
        ) +
        ')',
    );
  }
  expect(
    createHash('sha256')
      .update(await download.body())
      .digest('hex'),
  ).toBe(expectedHash);

  const deleteCsrf = await browserApi(page, { path: '/auth/csrf' });
  expect(deleteCsrf.status).toBe(200);
  const deleteCsrfToken =
    typeof deleteCsrf.payload?.csrfToken === 'string' ? deleteCsrf.payload.csrfToken : '';
  expect(deleteCsrfToken).toBeTruthy();
  const deleteCsrfCookiePresent = (await page.context().cookies(apiOrigin)).some(
    (cookie) => cookie.name === 'csrf-token',
  );
  expect(deleteCsrfCookiePresent).toBe(true);

  const deletePath =
    '/dds/' + encodeURIComponent(ddsId) + '/videos/' + encodeURIComponent(attachment.id);
  const removed = await browserApi(page, {
    path: deletePath,
    method: 'DELETE',
    csrf: deleteCsrfToken,
    accessToken,
    companyId: user.company_id,
  });
  const deleteFailure = apiFailureDiagnostic(removed.status, removed.payload, {
    method: 'DELETE',
    path: deletePath,
    headers: removed.headers,
  });
  expect(removed.status, 'DELETE attachment failed (' + deleteFailure + ')').toBe(200);
  expect(removed.payload?.attachments).toEqual([]);
  expect(removed.payload?.attachment?.removed_at).toBeTruthy();
  const afterDelete = await browserApi(page, {
    path: `/dds/${encodeURIComponent(ddsId)}/videos/${encodeURIComponent(attachment.id)}/access`,
    accessToken,
    companyId: user.company_id,
  });
  expect(afterDelete.status).toBe(404);
  const deletedObject = await request.get(signedUrl).catch(() => null);
  if (!deletedObject) {
    throw new Error(
      'method=GET; path=/:bucket/:objectKey; responder=unknown; transport_error after deletion',
    );
  }
  if (deletedObject.status() !== 404) {
    const headers = await deletedObject.headers();
    let payload: unknown = null;
    if (headers['content-type']?.includes('json')) {
      payload = await deletedObject.json().catch(() => null);
    }
    throw new Error(
      'Deleted object remained accessible (' +
        signedStorageFailureDiagnostic(
          deletedObject.status(),
          signedUrl,
          payload,
          headers,
        ) +
        ')',
    );
  }
  console.log('PASS authorized deletion removed the database attachment and invalidated API access');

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
});
