const { createHash, createHmac, randomUUID } = require('node:crypto');
const { cookieHeader } = require('./cookie-header.cjs');

const apiBase = process.env.SGS_CI_API_URL;
const edgeBase = process.env.SGS_CI_EDGE_URL;
const appDomain = process.env.SGS_CI_APP_DOMAIN;
const apiDomain = process.env.SGS_CI_API_DOMAIN;
const appOrigin = process.env.APP_ORIGIN;
const companyId = process.env.LOADTEST_COMPANY_ID;
const siteId = process.env.LOADTEST_SITE_ID;
const userId = process.env.LOADTEST_USER_ID;

if (
  !apiBase ||
  !edgeBase ||
  !appDomain ||
  !apiDomain ||
  !appOrigin ||
  !companyId ||
  !siteId ||
  !userId
) {
  throw new Error('smoke configuration is incomplete');
}

let csrfToken = '';
let csrfCookie = '';
let accessToken = '';

function getSetCookieHeaders(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const value = headers.get('set-cookie');
  return value ? [value] : [];
}

function findSetCookie(headers, cookieName) {
  const expected = String(cookieName).toLowerCase() + '=';
  return getSetCookieHeaders(headers).find((cookie) =>
    cookie.trim().toLowerCase().startsWith(expected),
  ) || '';
}

function assertCookieFlags(response, cookieName, expectedHttpOnly, label) {
  const cookie = findSetCookie(response.headers, cookieName);
  if (!cookie) {
    throw new Error(label + ' did not set the expected cookie');
  }
  if (!/;\s*secure(?:;|$)/i.test(cookie)) {
    throw new Error(label + ' cookie is not Secure');
  }
  if (!/;\s*samesite=(?:strict|lax|none)(?:;|$)/i.test(cookie)) {
    throw new Error(label + ' cookie has no SameSite policy');
  }
  const actualHttpOnly = /;\s*httponly(?:;|$)/i.test(cookie);
  if (actualHttpOnly !== expectedHttpOnly) {
    throw new Error(label + ' cookie has an unexpected HttpOnly policy');
  }
}

function assertResponseHeaders(response, label) {
  const requiredHeaders = {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy':
      'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()',
  };

  for (const [name, expected] of Object.entries(requiredHeaders)) {
    if (response.headers.get(name) !== expected) {
      throw new Error(label + ' header ' + name + ' is missing or unexpected');
    }
  }

  const hsts = response.headers.get('strict-transport-security') || '';
  if (!/max-age=31536000(?:;\s*)?includeSubDomains/i.test(hsts)) {
    throw new Error(label + ' HSTS is missing or too short');
  }

  const csp = response.headers.get('content-security-policy') || '';
  if (!csp || /unsafe-eval/i.test(csp)) {
    throw new Error(label + ' CSP is missing or allows unsafe-eval');
  }

  for (const name of ['server', 'x-powered-by']) {
    if (response.headers.has(name)) {
      throw new Error(label + ' exposes forbidden header ' + name);
    }
  }
}

async function assertNoStackTrace(response, label) {
  const body = await response.text();
  if (/(?:TypeError|ReferenceError|SyntaxError|node_modules\/|webpack-internal|stack trace)/i.test(body)) {
    throw new Error(label + ' exposes a stack trace');
  }
}

async function edgeFetch(host, path, options = {}) {
  const headers = {
    Host: host,
    'CF-Connecting-IP': '172.29.100.11',
    'User-Agent': 'sgs-deploy-ci-header-check/1',
    ...(options.headers || {}),
  };
  return fetch(edgeBase + path, {
    ...options,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

function parseJson(raw) {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

async function assertDeploymentHeaders() {
  const homepage = await edgeFetch(appDomain, '/');
  if (homepage.status !== 200) {
    throw new Error('edge homepage returned HTTP ' + homepage.status);
  }
  assertResponseHeaders(homepage, 'edge homepage');
  await assertNoStackTrace(homepage, 'edge homepage');

  const apiHealth = await edgeFetch(apiDomain, '/health/ready', {
    headers: { Accept: 'application/json' },
  });
  if (apiHealth.status !== 200) {
    throw new Error('edge API readiness returned HTTP ' + apiHealth.status);
  }
  assertResponseHeaders(apiHealth, 'edge API');
  await assertNoStackTrace(apiHealth, 'edge API');

  const csrf = await edgeFetch(apiDomain, '/auth/csrf', {
    headers: {
      Accept: 'application/json',
      Origin: appOrigin,
    },
  });
  if (csrf.status !== 200) {
    throw new Error('edge API CSRF returned HTTP ' + csrf.status);
  }
  assertResponseHeaders(csrf, 'edge API CSRF');
  const csrfRaw = await csrf.text();
  if (/(?:TypeError|ReferenceError|SyntaxError|node_modules\/|webpack-internal|stack trace)/i.test(csrfRaw)) {
    throw new Error('edge API CSRF exposes a stack trace');
  }
  const csrfData = parseJson(csrfRaw);
  const csrfValue = String(csrfData.csrfToken || '').trim();
  const csrfCookie = cookieHeader(csrf.headers, 'csrf-token');
  if (!csrfValue || !csrfCookie) {
    throw new Error('edge API CSRF handshake was incomplete');
  }
  assertCookieFlags(csrf, 'csrf-token', false, 'edge API CSRF');

  const login = await edgeFetch(apiDomain, '/auth/login', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Origin: appOrigin,
      'content-type': 'application/json',
      'x-csrf-token': csrfValue,
      Cookie: csrfCookie,
    },
    body: {
      cpf: process.env.LOADTEST_ADMIN_CPF,
      password: process.env.LOADTEST_ADMIN_PASSWORD,
    },
  });
  if (![200, 201].includes(login.status)) {
    throw new Error('edge API login returned HTTP ' + login.status);
  }
  assertResponseHeaders(login, 'edge API login');
  const loginRaw = await login.text();
  if (/(?:TypeError|ReferenceError|SyntaxError|node_modules\/|webpack-internal|stack trace)/i.test(loginRaw)) {
    throw new Error('edge API login exposes a stack trace');
  }
  const loginData = parseJson(loginRaw);
  let authResponse = login;
  if (!findSetCookie(login.headers, 'refresh_token') && loginData.mfaEnrollRequired === true) {
    const manualEntryKey = String(loginData.manualEntryKey || '');
    const challengeToken = String(loginData.challengeToken || '');
    if (!manualEntryKey || !challengeToken) {
      throw new Error('edge API MFA bootstrap response was incomplete');
    }
    const activation = await edgeFetch(
      apiDomain,
      '/auth/login/mfa/bootstrap/activate',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Origin: appOrigin,
          'content-type': 'application/json',
          'x-csrf-token': csrfValue,
          Cookie: csrfCookie,
        },
        body: {
          challengeToken,
          code: totpCode(manualEntryKey),
        },
      },
    );
    if (![200, 201].includes(activation.status)) {
      throw new Error('edge API MFA bootstrap returned HTTP ' + activation.status);
    }
    assertResponseHeaders(activation, 'edge API MFA bootstrap');
    await assertNoStackTrace(activation, 'edge API MFA bootstrap');
    authResponse = activation;
  }
  assertCookieFlags(authResponse, 'refresh_token', true, 'edge API authentication');

  step('deployment site/API headers and cookie flags');
}

async function callApi(name, path, options = {}) {
  const headers = {
    Accept: 'application/json',
    Origin: appOrigin,
    'User-Agent': 'sgs-deploy-ci-smoke/1',
    ...(options.headers || {}),
  };

  if (csrfToken) headers['x-csrf-token'] = csrfToken;
  if (csrfCookie) headers.Cookie = csrfCookie;
  if (accessToken) headers.Authorization = 'Bearer ' + accessToken;

  const response = await fetch(apiBase + path, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const raw = await response.text();
  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = {};
  }
  return { response, data };
}

function requireStatus(name, result, statuses) {
  if (!statuses.includes(result.response.status)) {
    throw new Error(name + ' returned HTTP ' + result.response.status);
  }
}

function step(name) {
  console.log('PASS ' + name);
}

function decodeBase32(value) {
  const normalized = value.replace(/[\s=-]/g, '').toUpperCase();
  if (!normalized || /[^A-Z2-7]/.test(normalized)) {
    throw new Error('MFA enrollment returned an invalid TOTP key');
  }

  let bits = 0;
  let accumulator = 0;
  const bytes = [];
  for (const character of normalized) {
    accumulator = (accumulator << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >>> bits) & 0xff);
      accumulator &= (1 << bits) - 1;
    }
  }
  return Buffer.from(bytes);
}

function totpCode(secret, now = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000)));
  const digest = createHmac('sha1', decodeBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1000000).padStart(6, '0');
}

async function establishSession(loginResult) {
  if (typeof loginResult.data.accessToken === 'string' && loginResult.data.accessToken) {
    return loginResult.data.accessToken;
  }

  if (loginResult.data.mfaEnrollRequired !== true) {
    throw new Error('login did not establish a session or request bootstrap MFA');
  }

  const manualEntryKey = String(loginResult.data.manualEntryKey || '');
  const challengeToken = String(loginResult.data.challengeToken || '');
  if (!manualEntryKey || !challengeToken) {
    throw new Error('MFA bootstrap response was incomplete');
  }

  const activation = await callApi('MFA bootstrap activation', '/auth/login/mfa/bootstrap/activate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { challengeToken, code: totpCode(manualEntryKey) },
  });
  requireStatus('MFA bootstrap activation', activation, [200, 201]);
  const accessToken = String(activation.data.accessToken || '').trim();
  if (!accessToken) throw new Error('MFA bootstrap did not return an access token');
  step('MFA bootstrap');
  return accessToken;
}

function buildSyntheticPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Resources << >> /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ];
  let document = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(document, 'ascii'));
    document += (index + 1) + ' 0 obj\n' + objects[index] + '\nendobj\n';
  }
  const xrefOffset = Buffer.byteLength(document, 'ascii');
  document += 'xref\n0 5\n0000000000 65535 f \n';
  for (const offset of offsets.slice(1)) {
    document += String(offset).padStart(10, '0') + ' 00000 n \n';
  }
  document += 'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF\n';
  return Buffer.from(document, 'ascii');
}

async function main() {
  await assertDeploymentHeaders();

  const ready = await callApi('readiness', '/health/ready');
  requireStatus('readiness', ready, [200]);
  step('readiness');

  const csrf = await callApi('csrf', '/auth/csrf');
  requireStatus('csrf', csrf, [200]);
  csrfToken = String(csrf.data.csrfToken || '').trim();
  csrfCookie = cookieHeader(csrf.response.headers, 'csrf-token');
  if (!csrfToken || !csrfCookie) throw new Error('CSRF handshake was incomplete');
  step('csrf');

  const login = await callApi('login', '/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: {
      cpf: process.env.LOADTEST_ADMIN_CPF,
      password: process.env.LOADTEST_ADMIN_PASSWORD,
    },
  });
  requireStatus('login', login, [200, 201]);
  accessToken = await establishSession(login);
  step('login');

  const authHeaders = { 'x-company-id': companyId };
  const user = await callApi('authenticated user', '/auth/me', { headers: authHeaders });
  requireStatus('authenticated user', user, [200]);
  step('authenticated user');

  const suffix = randomUUID();
  const create = await callApi('APR create', '/aprs', {
    method: 'POST',
    headers: { ...authHeaders, 'content-type': 'application/json' },
    body: {
      numero: 'APR-CI-' + suffix,
      titulo: 'APR de validacao sintetica',
      data_inicio: '2026-12-04',
      data_fim: '2026-12-05',
      site_id: siteId,
      elaborador_id: userId,
      participants: [userId],
      risk_items: [{
        atividade: 'Atividade sintetica',
        agente_ambiental: 'Ruido',
        condicao_perigosa: 'Exposicao de teste',
        fonte_circunstancia: 'Ambiente descartavel',
        lesao: 'Sem dado real',
        probabilidade: 1,
        severidade: 1,
        medidas_prevencao: 'Fixture de CI',
        // A aprovação exige um responsável pela ação em cada item de risco.
        responsavel: 'Responsavel sintetico de CI',
      }],
    },
  });
  requireStatus('APR create', create, [201]);
  const aprId = String(create.data.id || '');
  if (!aprId) throw new Error('APR create returned no resource identifier');
  step('APR create');

  const signature = await callApi('APR signature', '/signatures', {
    method: 'POST',
    headers: { ...authHeaders, 'content-type': 'application/json' },
    body: {
      document_id: aprId,
      document_type: 'APR',
      signature_data: 'ci-synthetic-signature',
      type: 'drawn',
    },
  });
  requireStatus('APR signature', signature, [201]);
  step('APR signature');

  const approval = await callApi('APR approval', '/aprs/' + encodeURIComponent(aprId) + '/approve', {
    method: 'PATCH',
    headers: { ...authHeaders, 'content-type': 'application/json' },
    body: { reason: 'Validacao sintetica de CI' },
  });
  requireStatus('APR approval', approval, [200, 201]);
  step('APR approval');

  const pdf = await callApi('APR final PDF', '/aprs/' + encodeURIComponent(aprId) + '/generate-final-pdf', {
    method: 'POST',
    headers: authHeaders,
  });
  requireStatus('APR final PDF', pdf, [200, 201]);
  if (pdf.data.hasFinalPdf !== true) throw new Error('APR final PDF artifact was not confirmed');
  step('APR final PDF');

  const pdfBuffer = buildSyntheticPdf();
  const upload = await callApi('storage presign', '/storage/presigned-url', {
    method: 'POST',
    headers: { ...authHeaders, 'content-type': 'application/json' },
    body: {
      filename: 'sgs-ci-' + suffix + '.pdf',
      contentType: 'application/pdf',
      sizeBytes: pdfBuffer.length,
    },
  });
  requireStatus('storage presign', upload, [201]);
  const signedUrl = String(upload.data.uploadUrl || '');
  const quarantineKey = String(upload.data.fileKey || '');
  if (!signedUrl || !quarantineKey.startsWith('quarantine/' + companyId + '/')) {
    throw new Error('storage presign did not return a tenant quarantine target');
  }
  step('storage presign');

  let putResponse;
  try {
    putResponse = await fetch(signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: pdfBuffer,
      redirect: 'manual',
    });
  } catch (error) {
    throw new Error('signed upload failed with ' + (error instanceof Error ? error.name : 'unknown error'));
  }
  if (![200, 201, 204].includes(putResponse.status)) {
    throw new Error('signed upload returned HTTP ' + putResponse.status);
  }
  step('signed upload');

  const sha256 = createHash('sha256').update(pdfBuffer).digest('hex');
  const complete = await callApi('storage completion', '/storage/complete-upload', {
    method: 'POST',
    headers: { ...authHeaders, 'content-type': 'application/json' },
    body: {
      fileKey: quarantineKey,
      originalFilename: 'sgs-ci-' + suffix + '.pdf',
      sha256,
    },
  });
  requireStatus('storage completion', complete, [201]);
  if (complete.data.sha256Verified !== true ||
      !String(complete.data.fileKey || '').startsWith('documents/' + companyId + '/')) {
    throw new Error('storage completion did not confirm a verified promoted artifact');
  }
  step('storage completion');
}

main().catch((error) => {
  console.error('FAIL ' + (error instanceof Error ? error.message : 'unknown error'));
  process.exitCode = 1;
});
