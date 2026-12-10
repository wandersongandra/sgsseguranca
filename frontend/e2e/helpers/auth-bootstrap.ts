import { createHmac } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { expect, type Page, type Response } from '@playwright/test';
import { isLocalStackUrl } from './local-stack-guard';

type LoginPayload = {
  accessToken?: unknown;
  manualEntryKey?: unknown;
  mfaEnrollRequired?: unknown;
  mfaRequired?: unknown;
  user?: {
    company_id?: unknown;
    id?: unknown;
  };
};

export function requireRunnerEnv(name: string): string {
  const value = process.env[name];
  if (!value?.trim()) {
    throw new Error('Required synthetic runner environment variable is missing: ' + name);
  }
  return value;
}

export function requireLocalApiOrigin(): string {
  const value = requireRunnerEnv('NEXT_PUBLIC_API_URL');
  let apiUrl: URL;
  try {
    apiUrl = new URL(value);
  } catch {
    throw new Error('NEXT_PUBLIC_API_URL must be an absolute loopback URL.');
  }
  if (!isLocalStackUrl(apiUrl.origin)) {
    throw new Error('NEXT_PUBLIC_API_URL must resolve to the disposable local stack.');
  }
  return apiUrl.origin;
}

function isExpectedApiResponse(
  response: { url(): string; request(): { method(): string } },
  apiOrigin: string,
  path: string,
  method: string,
): boolean {
  const url = new URL(response.url());
  return (
    url.origin === apiOrigin &&
    url.pathname.endsWith(path) &&
    response.request().method() === method
  );
}

export async function navigateToAuthenticatedRoute(page: Page, path: string): Promise<void> {
  const apiOrigin = requireLocalApiOrigin();
  const sessionResponsePromise = page.waitForResponse(
    (response) => isExpectedApiResponse(response, apiOrigin, '/auth/me', 'GET'),
  );
  await page.goto(path);
  const sessionResponse = await sessionResponsePromise;
  expect(sessionResponse.status()).toBe(200);
  const session = (await sessionResponse.json()) as { user?: { id?: unknown } };
  expect(typeof session.user?.id).toBe('string');
}

function decodeBase32(value: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const character of value.toUpperCase().replace(/=+$/g, '').replace(/\s/g, '')) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error('MFA bootstrap returned an invalid synthetic seed.');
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

async function persistMfaSeed(seed: string): Promise<void> {
  if (!seed.trim()) throw new Error('MFA bootstrap did not return a per-run seed.');
  const path = requireRunnerEnv('SGS_FUNCTIONAL_MFA_SECRET_FILE');
  await writeFile(path, seed, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
}

async function readMfaSeed(): Promise<string> {
  const path = requireRunnerEnv('SGS_FUNCTIONAL_MFA_SECRET_FILE');
  try {
    const seed = (await readFile(path, 'utf8')).trim();
    if (!seed) throw new Error();
    return seed;
  } catch {
    throw new Error('The per-run MFA seed is unavailable in the disposable runner.');
  }
}

type LoginStep = { response: Response; payload: LoginPayload };

function expectCsrfHeaderSent(response: Response): void {
  expect(Boolean(response.request().headers()['x-csrf-token'])).toBe(true);
}

/** The password step must be answered by the local API with 200. */
async function readPasswordStep(response: Response, apiOrigin: string): Promise<LoginStep> {
  if (new URL(response.url()).origin !== apiOrigin) {
    throw new Error(
      `POST /auth/login returned status ${response.status()} from an unexpected origin.`,
    );
  }
  const payload = (await response.json()) as LoginPayload;
  if (response.status() !== 200) {
    throw new Error(
      `POST /auth/login status mismatch: expected 200, received ${response.status()}; ` +
        `mfaRequired=${payload.mfaRequired === true}; ` +
        `mfaEnrollRequired=${payload.mfaEnrollRequired === true}.`,
    );
  }
  expectCsrfHeaderSent(response);
  return { response, payload };
}

/** Types the current TOTP code and submits one MFA step, which answers 201. */
async function submitMfaCode(
  page: Page,
  apiOrigin: string,
  step: { seed: string; path: string; button: string },
): Promise<LoginStep> {
  await expect(page.getByLabel('Código MFA')).toBeVisible();
  await page.getByLabel('Código MFA').fill(totp(step.seed));
  const responsePromise = page.waitForResponse((candidate) =>
    isExpectedApiResponse(candidate, apiOrigin, step.path, 'POST'),
  );
  await page.getByRole('button', { name: step.button }).click();
  const response = await responsePromise;
  const payload = (await response.json()) as LoginPayload;
  if (response.status() !== 201) {
    throw new Error(
      `POST ${step.path} status mismatch: expected 201, received ${response.status()}.`,
    );
  }
  expectCsrfHeaderSent(response);
  return { response, payload };
}

/** Enrolls MFA on the first login, or verifies it on later ones, when asked to. */
async function completeMfaIfRequired(
  page: Page,
  apiOrigin: string,
  login: LoginStep,
): Promise<LoginStep> {
  if (login.payload.mfaEnrollRequired === true) {
    const seed =
      typeof login.payload.manualEntryKey === 'string' ? login.payload.manualEntryKey : '';
    await persistMfaSeed(seed);
    return submitMfaCode(page, apiOrigin, {
      seed,
      path: '/auth/login/mfa/bootstrap/activate',
      button: 'Ativar MFA e entrar',
    });
  }
  if (login.payload.mfaRequired === true) {
    return submitMfaCode(page, apiOrigin, {
      seed: await readMfaSeed(),
      path: '/auth/login/mfa/verify',
      button: 'Confirmar acesso',
    });
  }
  return login;
}

async function expectRefreshCookie(response: Response): Promise<void> {
  const setCookieHeaders = await response.headerValues('set-cookie');
  const refreshCookieHeader =
    setCookieHeaders.find((header) => header.startsWith('refresh_token=')) ?? '';
  expect(Boolean(refreshCookieHeader)).toBe(true);
  expect(/httponly/i.test(refreshCookieHeader)).toBe(true);
  expect(/path=\//i.test(refreshCookieHeader)).toBe(true);
  expect(/samesite=strict/i.test(refreshCookieHeader)).toBe(true);
  expect(/(?:^|;)\s*domain=/i.test(refreshCookieHeader)).toBe(false);
}

/** The CSRF bootstrap sets a readable csrf-token cookie and returns its token. */
async function readCsrfBootstrap(
  response: Response,
): Promise<{ csrfBootstrapCookie: string; csrfBootstrapToken: string }> {
  const csrfCookieHeaders = await response.headerValues('set-cookie');
  const csrfCookieHeader =
    csrfCookieHeaders.find(
      (header) =>
        header.startsWith('csrf-token=') &&
        Boolean(header.slice('csrf-token='.length).split(';', 1)[0]),
    ) ?? '';
  expect(Boolean(csrfCookieHeader)).toBe(true);
  const csrfBootstrapCookie = (csrfCookieHeader.split(';', 1)[0] ?? '').slice('csrf-token='.length);
  const csrfBootstrapPayload = (await response.json()) as {
    csrfToken?: unknown;
  };
  const csrfBootstrapToken =
    typeof csrfBootstrapPayload.csrfToken === 'string' ? csrfBootstrapPayload.csrfToken : '';
  expect(Boolean(csrfBootstrapCookie)).toBe(true);
  expect(Boolean(csrfBootstrapToken)).toBe(true);
  expect(/httponly/i.test(csrfCookieHeader)).toBe(false);
  expect(/(?:^|;)\s*domain=/i.test(csrfCookieHeader)).toBe(false);
  return { csrfBootstrapCookie, csrfBootstrapToken };
}

export async function browserUiLogin(
  page: Page,
  userCpf: string,
  userPassword: string,
): Promise<{
  csrfToken: string;
  csrfBootstrapToken: string;
  csrfBootstrapCookie: string;
  accessToken: string;
  user: { id: string; company_id: string };
}> {
  if (!userCpf.trim() || !userPassword.trim()) {
    throw new Error('Synthetic browser login credentials are required.');
  }
  const apiOrigin = requireLocalApiOrigin();

  await page.goto('/login');
  await page.getByLabel('CPF').fill(userCpf);
  await page.getByRole('textbox', { name: 'Senha' }).fill(userPassword);

  const csrfBootstrapResponsePromise = page.waitForResponse(
    (response) => isExpectedApiResponse(response, apiOrigin, '/auth/csrf', 'GET'),
  );
  const loginResponsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/auth/login') &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Acessar' }).click();
  const csrfBootstrapResponse = await csrfBootstrapResponsePromise;
  const login = await readPasswordStep(await loginResponsePromise, apiOrigin);
  const { response, payload } = await completeMfaIfRequired(page, apiOrigin, login);

  await expectRefreshCookie(response);
  const { csrfBootstrapCookie, csrfBootstrapToken } =
    await readCsrfBootstrap(csrfBootstrapResponse);

  await page.waitForURL((url) => url.pathname.startsWith('/dashboard'));
  expect(typeof payload.accessToken).toBe('string');
  expect(Boolean(payload.user?.company_id)).toBe(true);
  expect(Boolean(payload.user?.id)).toBe(true);
  return {
    csrfToken: String(response.request().headers()['x-csrf-token']),
    csrfBootstrapToken,
    csrfBootstrapCookie,
    accessToken: String(payload.accessToken),
    user: {
      id: String(payload.user?.id),
      company_id: String(payload.user?.company_id),
    },
  };
}

export async function persistRunnerAuthState(page: Page): Promise<void> {
  const currentUrl = new URL(page.url());
  if (currentUrl.pathname !== '/dashboard' && !currentUrl.pathname.startsWith('/dashboard/')) {
    return;
  }

  const refreshCookie = (await page.context().cookies()).find(
    (cookie) => cookie.name === 'refresh_token' && cookie.httpOnly,
  );
  if (!refreshCookie) {
    throw new Error('Authenticated H8 context lost its refresh cookie.');
  }

  // Refresh-token rotation invalidates the previous snapshot between isolated contexts.
  await page.context().storageState({
    path: requireRunnerEnv('SGS_FUNCTIONAL_AUTH_STATE_FILE'),
  });
}
