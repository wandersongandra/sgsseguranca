import { createHash, createHmac } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const apiOrigin = process.env.SGS_FUNCTIONAL_API_ORIGIN;
const browserOrigin = new URL(process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3100').origin;
const cpf = process.env.SGS_FUNCTIONAL_ADMIN_CPF;
const password = process.env.SGS_FUNCTIONAL_ADMIN_PASSWORD;
const companyTwoAdminCpf = process.env.SGS_FUNCTIONAL_COMPANY_TWO_ADMIN_CPF;
const companyTwoAdminPassword = process.env.SGS_FUNCTIONAL_COMPANY_TWO_ADMIN_PASSWORD;
const collaboratorCpf = process.env.SGS_FUNCTIONAL_COLLABORATOR_CPF;
const collaboratorPassword = process.env.SGS_FUNCTIONAL_COLLABORATOR_PASSWORD;
const siteId = process.env.SGS_FUNCTIONAL_SITE_ID;
const fixturePath = process.env.SGS_FUNCTIONAL_VIDEO_PATH;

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

async function browserUiLogin(
  page: import('@playwright/test').Page,
  userCpf: string,
  userPassword: string,
) {
  await page.goto('/login');
  await page.getByLabel('CPF').fill(userCpf);
  await page.getByRole('textbox', { name: 'Senha' }).fill(userPassword);

  const csrfBootstrapResponsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/auth/csrf') &&
      response.request().method() === 'GET',
  );
  const loginResponsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/auth/login') &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Acessar' }).click();
  const csrfBootstrapResponse = await csrfBootstrapResponsePromise;
  let response = await loginResponsePromise;
  let payload = await response.json();
  expect(response.status()).toBe(200);
  expect(response.request().headers()['x-csrf-token']).toBeTruthy();

  if (payload?.mfaEnrollRequired === true) {
    await expect(page.getByLabel('Código MFA')).toBeVisible();
    await page.getByLabel('Código MFA').fill(totp(String(payload.manualEntryKey || '')));
    const activationResponsePromise = page.waitForResponse(
      (candidate) =>
        new URL(candidate.url()).pathname.endsWith('/auth/login/mfa/bootstrap/activate') &&
        candidate.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Ativar MFA e entrar' }).click();
    response = await activationResponsePromise;
    payload = await response.json();
    expect(response.status()).toBe(200);
    expect(response.request().headers()['x-csrf-token']).toBeTruthy();
  } else if (payload?.mfaRequired === true) {
    throw new Error('synthetic browser user requires a pre-enrolled MFA secret');
  }

  const setCookieHeaders = await response.headerValues('set-cookie');
  const refreshCookieHeader = setCookieHeaders.find((header) =>
    header.startsWith('refresh_token='),
  );
  expect(refreshCookieHeader).toMatch(/httponly/i);
  expect(refreshCookieHeader).toMatch(/path=\//i);
  expect(refreshCookieHeader).toMatch(/samesite=strict/i);
  expect(refreshCookieHeader).not.toMatch(/(?:^|;)\s*domain=/i);
  const csrfCookieHeaders = await csrfBootstrapResponse.headerValues('set-cookie');
  const csrfCookieHeader = csrfCookieHeaders.find(
    (header) =>
      header.startsWith('csrf-token=') &&
      Boolean(header.slice('csrf-token='.length).split(';', 1)[0]),
  );
  expect(csrfCookieHeader).toBeTruthy();
  const csrfBootstrapCookie = csrfCookieHeader?.split(';', 1)[0]?.slice('csrf-token='.length);
  const csrfBootstrapPayload = await csrfBootstrapResponse.json();
  const csrfBootstrapToken =
    typeof csrfBootstrapPayload?.csrfToken === 'string' ? csrfBootstrapPayload.csrfToken : '';
  expect(csrfBootstrapCookie).toBeTruthy();
  expect(csrfBootstrapToken).toBeTruthy();
  expect(csrfCookieHeader).not.toMatch(/httponly/i);
  expect(csrfCookieHeader).not.toMatch(/(?:^|;)\s*domain=/i);

  await page.waitForURL((url) => url.pathname.startsWith('/dashboard'));
  expect(typeof payload?.accessToken).toBe('string');
  expect(payload?.user?.company_id).toBeTruthy();
  expect(payload?.user?.id).toBeTruthy();
  return {
    csrfToken: String(response.request().headers()['x-csrf-token']),
    csrfBootstrapToken: String(csrfBootstrapToken),
    csrfBootstrapCookie: String(csrfBootstrapCookie),
    accessToken: String(payload.accessToken),
    user: payload.user as { id: string; company_id: string },
  };
}

function sanitizeBrowserDiagnostic(message: string, maxLength = 1000): string {
  return message
    .replace(/https?:\/\/[^\s<>"']+/gi, (value) => {
      try {
        const url = new URL(value);
        return `${url.origin}${url.pathname}`;
      } catch {
        return '[URL REDACTED]';
      }
    })
    .replace(/\?[^\s"']*/g, '')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(
      /\b(?:access[_-]?token|refresh[_-]?token|csrf[_-]?token|authorization|cookie|set-cookie|secret|password|api[_-]?key)["']?\s*[:=]\s*["']?[^\s,;"'}]+/gi,
      '[CREDENTIAL REDACTED]',
    )
    .replace(/\b\d{11}\b/g, '[IDENTIFIER REDACTED]')
    .slice(0, maxLength);
}

test('browser diagnostics omit URL queries and credential-like values', () => {
  const diagnostic = sanitizeBrowserDiagnostic(
    'CORS blocked https://storage.example.invalid/bucket/object?signature=synthetic-value Bearer synthetic-token',
  );
  expect(diagnostic).toBe(
    'CORS blocked https://storage.example.invalid/bucket/object Bearer [REDACTED]',
  );
  expect(diagnostic).not.toContain('?');
});

test.use({
  launchOptions: { args: ['--host-resolver-rules=MAP minio-loadtest 127.0.0.1'] },
  trace: 'retain-on-failure',
  screenshot: 'off',
  video: 'off',
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;

  const visibleText = await page
    .locator('body')
    .innerText({ timeout: 2500 })
    .catch(() => '[visible page text unavailable]');
  await writeFile(
    testInfo.outputPath('failure-visible-text.txt'),
    sanitizeBrowserDiagnostic(visibleText, 20_000),
    'utf8',
  );

  await page.evaluate(() => {
    const sanitize = (value: string) =>
      value
        .replace(/https?:\/\/[^\s<>"']+/gi, (candidate) => {
          try {
            const url = new URL(candidate);
            return `${url.origin}${url.pathname}`;
          } catch {
            return '[URL REDACTED]';
          }
        })
        .replace(/\?[^\s"']*/g, '')
        .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
        .replace(
          /\b(?:access[_-]?token|refresh[_-]?token|csrf[_-]?token|authorization|cookie|set-cookie|secret|password|api[_-]?key)["']?\s*[:=]\s*["']?[^\s,;"'}]+/gi,
          '[CREDENTIAL REDACTED]',
        )
        .replace(/\b\d{11}\b/g, '[IDENTIFIER REDACTED]');

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      node.textContent = sanitize(node.textContent ?? '');
    }

    for (const input of document.querySelectorAll('input, textarea')) {
      if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
        input.value = '';
      }
    }
  });
  await page.screenshot({ path: testInfo.outputPath('failure-screenshot.png'), fullPage: true });
});

test('browser UI login, CORS/CSRF, tenant DDS upload, storage integrity and deletion', async ({
  page,
  context,
}) => {
  let capturePageBootstrap = false;
  const authBootstrapRequested = new Map<string, number>();
  const authBootstrapResponded = new Map<string, number>();
  const authBootstrapFailed = new Map<string, number>();
  const authBootstrapPending = new Map<string, number>();
  const pageScriptResponses = new Map<string, number>();
  const authSessionPermissionStates: Array<{
    status: number;
    payloadParsed: boolean;
    canViewDds: boolean;
    canManageDds: boolean;
  }> = [];
  const incrementDiagnostic = (counts: Map<string, number>, key: string) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  const authRouteFamily = (pathname: string) => {
    if (pathname === '/auth/csrf') return 'csrf';
    if (pathname === '/auth/refresh') return 'refresh';
    if (pathname === '/auth/me') return 'session';
    return null;
  };
  const decrementAuthPending = (family: string) => {
    const current = authBootstrapPending.get(family) ?? 0;
    if (current <= 1) authBootstrapPending.delete(family);
    else authBootstrapPending.set(family, current - 1);
  };
  const diagnosticSnapshot = (counts: Map<string, number>) =>
    Object.fromEntries([...counts.entries()].sort(([left], [right]) => left.localeCompare(right)));

  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    const authFamily = url.origin === apiOrigin ? authRouteFamily(url.pathname) : null;
    if (capturePageBootstrap && authFamily) {
      incrementDiagnostic(authBootstrapFailed, `${request.method()} ${authFamily}`);
      decrementAuthPending(authFamily);
    }

    const failure = sanitizeBrowserDiagnostic(request.failure()?.errorText ?? 'unknown');
    const requestFamily =
      url.origin === apiOrigin
        ? authFamily || 'api'
        : url.origin === browserOrigin
          ? url.pathname.startsWith('/_next/static/')
            ? 'next-static'
            : 'frontend'
          : 'external';
    console.error(`[browser-requestfailed] ${request.resourceType()} ${requestFamily} ${failure}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      console.error(`[browser-console-error] ${sanitizeBrowserDiagnostic(message.text())}`);
    }
  });
  page.on('pageerror', (error) => {
    console.error(`[browser-page-error] name=${error.name || 'Error'}`);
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
  let ddsRequestDiagnostic:
    | Promise<{
        csrfHeaderPresent: boolean;
        csrfCookiePresent: boolean;
        csrfHeaderMatchesBootstrap: boolean;
        csrfCookieMatchesBootstrap: boolean;
      }>
    | undefined;
  let expectedCsrfHeader: string | undefined;
  let expectedCsrfCookie: string | undefined;
  page.on('request', (request) => {
    if (capturePageBootstrap) {
      const requestUrl = new URL(request.url());
      const family = requestUrl.origin === apiOrigin ? authRouteFamily(requestUrl.pathname) : null;
      if (family) {
        incrementDiagnostic(authBootstrapRequested, `${request.method()} ${family}`);
        incrementDiagnostic(authBootstrapPending, family);
      }
    }

    const url = new URL(request.url());
    if (url.origin !== apiOrigin || url.pathname !== '/dds' || request.method() !== 'POST') {
      return;
    }

    ddsRequestDiagnostic = request.allHeaders().then((headers) => {
      const csrfHeader = headers['x-csrf-token'];
      const csrfCookie = (headers.cookie ?? '')
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('csrf-token='))
        ?.slice('csrf-token='.length);

      return {
        csrfHeaderPresent: Boolean(csrfHeader),
        csrfCookiePresent: Boolean(csrfCookie),
        csrfHeaderMatchesBootstrap: Boolean(
          csrfHeader && expectedCsrfHeader && csrfHeader === expectedCsrfHeader,
        ),
        csrfCookieMatchesBootstrap: Boolean(
          csrfCookie && expectedCsrfCookie && csrfCookie === expectedCsrfCookie,
        ),
      };
    });
  });
  let browserSentEdgeKey = false;

  page.on('request', (request) => {
    if (request.url().startsWith(apiOrigin!) && request.headers()['x-loadtest-key']) {
      browserSentEdgeKey = true;
    }
  });
  page.on('response', async (response) => {
    const responseUrl = new URL(response.url());
    if (capturePageBootstrap) {
      const family =
        responseUrl.origin === apiOrigin ? authRouteFamily(responseUrl.pathname) : null;
      if (family) {
        incrementDiagnostic(
          authBootstrapResponded,
          `${response.request().method()} ${family}:${response.status()}`,
        );
        decrementAuthPending(family);
        if (family === 'session') {
          const session = await response.json().catch(() => null);
          const permissions = Array.isArray(session?.permissions) ? session.permissions : [];
          authSessionPermissionStates.push({
            status: response.status(),
            payloadParsed: Boolean(session),
            canViewDds: permissions.includes('can_view_dds'),
            canManageDds: permissions.includes('can_manage_dds'),
          });
        }
      }

      if (responseUrl.origin === browserOrigin && response.request().resourceType() === 'script') {
        const scriptFamily = responseUrl.pathname.startsWith('/_next/static/')
          ? 'next-static'
          : 'other-script';
        incrementDiagnostic(pageScriptResponses, `${scriptFamily}:${response.status()}`);
      }
    }

    if (responseUrl.origin === apiOrigin) {
      const segments = responseUrl.pathname.split('/').filter(Boolean);
      const root = segments[0] || 'root';
      const routeFamily =
        root === 'dds'
          ? segments.length === 1
            ? 'dds-collection'
            : segments.at(-1) === 'videos'
              ? 'dds-videos'
              : 'dds-record'
          : ['auth', 'companies', 'sites', 'users', 'permissions', 'profiles', 'roles'].includes(
                root,
              )
            ? root
            : 'other';
      console.error(
        `[browser-api-response] ${response.request().method()} ${routeFamily} status=${response.status()}`,
      );
    }

    if (responseUrl.origin === browserOrigin && response.status() >= 400) {
      const pageFamily = responseUrl.pathname.startsWith('/_next/static/')
        ? 'next-static'
        : responseUrl.pathname.startsWith('/_next/')
          ? 'next-internal'
          : responseUrl.pathname.startsWith('/dashboard/dds/edit/')
            ? 'dds-edit-document'
            : 'other';
      console.error(
        `[browser-page-resource] ${response.request().resourceType()} ${pageFamily} status=${response.status()}`,
      );
    }

    if (response.request().method() === 'OPTIONS' && response.url().startsWith(apiOrigin!)) {
      preflights.push({
        status: response.status(),
        headers: await response.allHeaders(),
        url: response.url(),
      });
    }
  });
  const admin = await browserUiLogin(page, cpf!, password!);
  const onboardingDialog = page.getByRole('dialog', { name: 'Primeiros passos' });
  await expect(onboardingDialog).toBeVisible();
  await onboardingDialog.getByRole('button', { name: 'Fechar modal' }).click();
  await expect(onboardingDialog).toBeHidden();
  console.log('PASS first-run onboarding dismissed');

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
  expectedCsrfHeader = csrfToken;
  expectedCsrfCookie = csrfCookie?.value;
  expect(refreshCookie?.httpOnly).toBe(true);
  expect(refreshCookie?.path).toBe('/');
  expect(refreshCookie?.domain).toBe('127.0.0.1');
  expect(refreshCookie?.sameSite).toBe('Strict');
  expect(refreshCookie?.secure).toBe(false);
  expect(csrfCookie?.httpOnly).toBe(false);
  expect(csrfCookie?.domain).toBe('127.0.0.1');
  expect(csrfCookie?.path).toBe('/');
  expect(csrfCookie?.sameSite).toBe('Strict');
  expect(csrfCookie?.secure).toBe(false);
  console.log('PASS browser login, host-only cookies, strict same-site and CSRF bootstrap');

  const created = await browserApi(page, {
    path: '/dds',
    method: 'POST',
    csrf: csrfToken,
    accessToken,
    companyId: user.company_id,
    body: {
      tema: 'DDS funcional sintético - Ciclo 35',
      conteudo: 'Registro criado exclusivamente no runner efêmero do GitHub Actions.',
      data: new Date().toISOString().slice(0, 10),
      site_id: siteId,
      facilitador_id: user.id,
    },
  });
  const requestDiagnostic = await ddsRequestDiagnostic;
  console.error(
    '[browser-api-diagnostic] POST /dds csrf_header=' +
      Boolean(requestDiagnostic?.csrfHeaderPresent) +
      ' csrf_cookie=' +
      Boolean(requestDiagnostic?.csrfCookiePresent) +
      ' csrf_header_matches_bootstrap=' +
      Boolean(requestDiagnostic?.csrfHeaderMatchesBootstrap) +
      ' csrf_cookie_matches_bootstrap=' +
      Boolean(requestDiagnostic?.csrfCookieMatchesBootstrap),
  );
  console.error('[browser-api-response] POST /dds status=' + created.status);
  expect(created.status).toBe(201);
  const ddsId = created.payload?.id;
  expect(ddsId).toBeTruthy();

  const video = await readFile(fixturePath!);
  expect(video.subarray(4, 8).toString()).toBe('ftyp');
  const expectedHash = createHash('sha256').update(video).digest('hex');
  capturePageBootstrap = true;
  const editPageResponse = await page.goto(
    `/dashboard/dds/edit/${encodeURIComponent(ddsId)}?resume_videos=1`,
  );
  console.error(
    `[browser-page-navigation] route=dds-edit status=${editPageResponse?.status() ?? 0}`,
  );
  const governedVideosHeading = page.getByRole('heading', { name: 'Vídeos governados' });
  const headingVisible = await governedVideosHeading
    .isVisible({ timeout: 10_000 })
    .catch(() => false);
  if (!headingVisible) {
    const pageDiagnostic = await page
      .evaluate(() => {
        const headings = Array.from(document.querySelectorAll('h1, h2, h3'));
        const bodyText = document.body.innerText;
        const scripts = Array.from(document.querySelectorAll('script[src]'));
        return {
          readyState: document.readyState,
          ddsEditRoute: /^\/dashboard\/dds\/edit\/[^/]+$/.test(location.pathname),
          titleIndicatesDds: document.title.includes('DDS'),
          ddsEditorFormPresent: Boolean(document.querySelector('.ds-form-page')),
          appDashboardShellPresent: Boolean(document.querySelector('.ds-dashboard-shell')),
          authLoadingIndicatorPresent: Boolean(document.querySelector('[class*="animate-spin"]')),
          ddsAccessUnavailableMessagePresent: bodyText.includes('Acesso ao DDS indisponível'),
          ddsManageBlockedMessagePresent: bodyText.includes(
            'Você não tem permissão para criar ou editar DDS neste tenant.',
          ),
          ddsReadOnlyMessagePresent: bodyText.includes(
            'Seu perfil possui acesso somente leitura neste módulo.',
          ),
          nextStaticScriptCount: scripts.filter((script) =>
            (script as HTMLScriptElement).src.includes('/_next/static/'),
          ).length,
          bodyChildTags: Array.from(document.body.children)
            .slice(0, 5)
            .map((element) => element.tagName),
          targetHeadingVisible: headings.some(
            (heading) =>
              heading.textContent?.trim() === 'Vídeos governados' &&
              heading.getClientRects().length > 0,
          ),
          headingCount: headings.length,
          mainCount: document.querySelectorAll('main').length,
          buttonCount: document.querySelectorAll('button').length,
          formCount: document.querySelectorAll('form').length,
          videoInputCount: document.querySelectorAll('input[type="file"][accept*="video/mp4"]')
            .length,
          alertCount: document.querySelectorAll('[role="alert"]').length,
          busyIndicatorCount: document.querySelectorAll('[aria-busy="true"], [data-loading="true"]')
            .length,
          permissionDeniedState: /Acesso (?:ao DDS indisponível|bloqueado)/.test(bodyText),
          loadingState: bodyText.includes('Carregando DDS'),
          notFoundState: /\b(?:404|not found|não encontrado)\b/i.test(bodyText),
          serverErrorState: /internal server error|application error/i.test(bodyText),
          bodyTextLength: bodyText.length,
        };
      })
      .catch(() => ({ pageStateAvailable: false }));
    console.error(`[browser-dds-page-state] ${JSON.stringify(pageDiagnostic)}`);
  }
  try {
    await expect(governedVideosHeading).toBeVisible();
  } catch (error) {
    const pageDiagnostic = await page
      .evaluate(() => {
        const targetHeading = Array.from(document.querySelectorAll<HTMLElement>('h1, h2, h3')).find(
          (heading) => heading.textContent?.trim() === 'Vídeos governados',
        );
        let current: HTMLElement | null = targetHeading ?? null;
        const headingAncestors: HTMLElement[] = [];
        while (current) {
          headingAncestors.push(current);
          current = current.parentElement;
        }
        const headingVisibility = {
          present: Boolean(targetHeading),
          rectCount: targetHeading?.getClientRects().length ?? 0,
          ariaHiddenInTree: headingAncestors.some(
            (element) => element.getAttribute('aria-hidden') === 'true',
          ),
          inertInTree: headingAncestors.some((element) => element.hasAttribute('inert')),
          hiddenInTree: headingAncestors.some((element) => element.hasAttribute('hidden')),
          displayNoneInTree: headingAncestors.some(
            (element) => getComputedStyle(element).display === 'none',
          ),
          visibilityHiddenInTree: headingAncestors.some((element) =>
            ['hidden', 'collapse'].includes(getComputedStyle(element).visibility),
          ),
          opacityZeroInTree: headingAncestors.some(
            (element) => getComputedStyle(element).opacity === '0',
          ),
          ariaLabelPresent: targetHeading?.hasAttribute('aria-label') ?? false,
          labelledByPresent: targetHeading?.hasAttribute('aria-labelledby') ?? false,
        };

        return {
          readyState: document.readyState,
          ddsEditRoute: /^\/dashboard\/dds\/edit\/[^/]+$/.test(location.pathname),
          titleIndicatesDds: document.title.includes('DDS'),
          ddsEditorFormPresent: Boolean(document.querySelector('.ds-form-page')),
          appDashboardShellPresent: Boolean(document.querySelector('.ds-dashboard-shell')),
          authLoadingIndicatorPresent: Boolean(document.querySelector('[class*="animate-spin"]')),
          sessionMissingMessagePresent: document.body.innerText.includes('Sessão não encontrada'),
          ddsAccessUnavailableMessagePresent: document.body.innerText.includes(
            'Acesso ao DDS indisponível',
          ),
          ddsManageBlockedMessagePresent: document.body.innerText.includes(
            'Você não tem permissão para criar ou editar DDS neste tenant.',
          ),
          ddsReadOnlyMessagePresent: document.body.innerText.includes(
            'Seu perfil possui acesso somente leitura neste módulo.',
          ),
          headingVisibility,
          videoFileInputPresent: Boolean(
            document.querySelector('input[type="file"][accept*="video/mp4"]'),
          ),
          dialogCount: document.querySelectorAll('[role="dialog"]').length,
          modalDialogCount: document.querySelectorAll('[role="dialog"][aria-modal="true"]').length,
          mainCount: document.querySelectorAll('main').length,
          headingCount: document.querySelectorAll('h1, h2, h3').length,
          externalScriptCount: document.querySelectorAll('script[src]').length,
          bodyTextLength: document.body.innerText.length,
        };
      })
      .catch(() => ({ pageStateAvailable: false }));
    console.error(
      `[browser-dds-final-state] ${JSON.stringify({
        page: pageDiagnostic,
        authRequested: diagnosticSnapshot(authBootstrapRequested),
        authResponded: diagnosticSnapshot(authBootstrapResponded),
        authFailed: diagnosticSnapshot(authBootstrapFailed),
        authPending: diagnosticSnapshot(authBootstrapPending),
        authSessionPermissions: authSessionPermissionStates,
        scripts: diagnosticSnapshot(pageScriptResponses),
      })}`,
    );
    throw error;
  }
  const uploadResponsePromise = page.waitForResponse(
    (response) =>
      response.url().includes(`/dds/${ddsId}/videos`) && response.request().method() === 'POST',
  );
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles(fixturePath!);
  const uploadResponse = await uploadResponsePromise;
  const uploaded = await uploadResponse.json();
  expect(uploadResponse.status()).toBe(201);
  const uploadRequestHeaders = uploadResponse.request().headers();
  expect(uploadRequestHeaders['x-csrf-token']).toBeTruthy();
  const attachment = uploaded?.attachment;
  expect(attachment?.company_id).toBe(user.company_id);
  expect(attachment?.document_id).toBe(ddsId);
  expect(attachment?.uploaded_by_id).toBe(user.id);
  expect(attachment?.size_bytes).toBe(video.byteLength);
  expect(attachment?.file_hash).toBe(expectedHash);
  expect(attachment?.availability).toBe('stored');
  console.log('PASS upload response, DDS/tenant/author association and SHA-256');

  const preflight = preflights.find((item) => item.url.endsWith(`/dds/${ddsId}/videos`));
  expect(preflight, 'browser must issue an actual cross-origin upload preflight').toBeTruthy();
  expect(preflight?.status).toBe(204);
  expect(preflight?.headers['access-control-allow-origin']).toBe('http://127.0.0.1:8088');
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
