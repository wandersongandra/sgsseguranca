/**
 * API fuzz sweep.
 *
 * Boots the real application with the production request pipeline (5 MB body
 * parsers, prototype-pollution guard and the global ValidationPipe) against
 * PostgreSQL with RLS and the non-privileged runtime role, discovers every
 * route the controllers expose (GET, POST, PUT, PATCH, DELETE, with or
 * without path parameters) and sends hostile input to each one:
 *
 * - path parameters: an unknown UUID, a malformed identifier, an injection
 *   string, a traversal sequence, a NUL byte and an oversized value;
 * - query strings, built from the properties each handler reads: injection
 *   strings, repeated keys, out-of-range numbers and NUL bytes;
 * - bodies (POST, PUT, PATCH), built from the properties of the body DTO:
 *   an empty object, an array, malformed JSON, objects and arrays where
 *   scalars are expected, an overflowing number, oversized strings, NUL bytes,
 *   prototype-pollution keys nested a dozen levels down and a few kilobytes
 *   of brackets nested thousands of levels deep;
 * - a malformed tenant header.
 *
 * Public routes are fuzzed anonymously. Protected routes are fuzzed as a
 * tenant administrator and, for path parameters, as a platform administrator;
 * each one is also called anonymously, which must answer 401.
 *
 * What it proves: no route answers 5xx or hangs on malformed input, no hostile
 * input reaches PostgreSQL as a failing statement, Object.prototype is never
 * polluted, no route with a body DTO accepts an object where the DTO expects
 * text, a number, a date or a boolean, and malformed input never ends the
 * caller's session.
 *
 * Output: api-fuzz-matrix.json and api-fuzz-matrix.md in MODULE_MATRIX_DIR
 * (route paths, variant names and status codes only; all data is synthetic).
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { computeConsentBodyHash } from '../../src/modules/consents/consents.service';
import { TestApp, type LoginSession } from '../helpers/test-app';
import {
  discoverEndpoints,
  type DiscoveredEndpoint,
  type HttpMethod,
} from './route-discovery';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

const REQUEST_TIMEOUT_MS = 30_000;
const TIMEOUT_STATUS = 599;
const MAX_RATE_LIMIT_RETRIES = 3;

/** Routes whose purpose is to end the caller's session. */
const SESSION_ENDING_ROUTES = new Set([
  'POST /auth/logout',
  'DELETE /sessions',
]);

const GENERIC_BODY_FIELDS = ['id', 'name', 'status', 'companyId', 'items'];
const GENERIC_QUERY_FIELDS = ['page', 'limit', 'search'];

const INJECTION = "' OR '1'='1' --";
/** Levels of nested arrays in the deep-nesting body: about 10 KB of brackets. */
const DEEP_NESTING_LEVELS = 5_000;
const NUL = 'a\u0000b';

type FuzzRequest = {
  variant: string;
  method: HttpMethod;
  url: string;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  checkPrototype?: boolean;
};

type Caller = 'anonymous' | 'admin' | 'superAdmin';

/** Os testes não têm provedor de IA: a rota que chega até ele responde isto. */
const AI_OFF_MESSAGE = 'Serviço de IA temporariamente indisponível.';

type Answer = { status: number; aiOff: boolean };

type FuzzResult = Answer & {
  module: string;
  method: HttpMethod;
  path: string;
  caller: Caller;
  variant: string;
  durationMs: number;
  databaseErrors: string[];
};

function fillPath(endpoint: DiscoveredEndpoint, value: string): string {
  const encoded = encodeURIComponent(value);
  return endpoint.path
    .split('/')
    .map((segment) => (segment.startsWith(':') ? encoded : segment))
    .join('/');
}

function query(fields: string[], value: (field: string) => string[]): string {
  const params = new URLSearchParams();
  for (const field of fields) {
    for (const item of value(field)) {
      params.append(field, item);
    }
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

function objectWith(fields: string[], value: () => unknown) {
  return Object.fromEntries(fields.map((field) => [field, value()]));
}

function deepPollution(depth: number): Record<string, unknown> {
  let node: Record<string, unknown> = JSON.parse(
    '{"__proto__":{"fuzzPolluted":"yes"},"constructor":{"prototype":{"fuzzPolluted":"yes"}}}',
  ) as Record<string, unknown>;
  for (let level = 0; level < depth; level += 1) {
    node = { nested: node };
  }
  return node;
}

/** The hostile requests for one endpoint, before caller headers are added. */
function buildRequests(endpoint: DiscoveredEndpoint): FuzzRequest[] {
  const requests: FuzzRequest[] = [];
  const { method } = endpoint;
  const neutralPath = fillPath(endpoint, randomUUID());
  const sendsBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
  const neutralBody = sendsBody ? {} : undefined;

  if (endpoint.params.length > 0) {
    const pathValues: Array<[string, string]> = [
      ['path-unknown-uuid', randomUUID()],
      ['path-malformed', 'nao-e-um-uuid'],
      ['path-injection', INJECTION],
      ['path-traversal', '../../etc/passwd'],
      ['path-nul-byte', NUL],
      ['path-oversized', 'x'.repeat(4096)],
    ];
    for (const [variant, value] of pathValues) {
      requests.push({
        variant,
        method,
        url: fillPath(endpoint, value),
        body: neutralBody,
      });
    }
  }

  const queryFields =
    endpoint.queryFields.length > 0
      ? endpoint.queryFields
      : GENERIC_QUERY_FIELDS;
  const queryValues: Array<[string, (field: string) => string[]]> = [
    ['query-injection', () => [INJECTION]],
    ['query-repeated-keys', () => ['a', 'b']],
    ['query-out-of-range', () => ['-99999999999999999999']],
    ['query-nul-byte', () => [NUL]],
  ];
  for (const [variant, value] of queryValues) {
    requests.push({
      variant,
      method,
      url: `${neutralPath}${query(queryFields, value)}`,
      body: neutralBody,
    });
  }

  if (sendsBody) {
    const fields = endpoint.bodyFields ?? GENERIC_BODY_FIELDS;
    const longString = 'A'.repeat(
      Math.min(200_000, Math.floor(4_000_000 / Math.max(fields.length, 1))),
    );
    const bodies: FuzzRequest[] = [
      { variant: 'body-empty-object', method, url: neutralPath, body: {} },
      { variant: 'body-array', method, url: neutralPath, body: [] },
      {
        variant: 'body-malformed-json',
        method,
        url: neutralPath,
        rawBody: '{"campo":',
      },
      {
        variant: 'body-object-values',
        method,
        url: neutralPath,
        body: objectWith(fields, () => ({ $gt: '' })),
      },
      {
        variant: 'body-array-values',
        method,
        url: neutralPath,
        body: objectWith(fields, () => [[1]]),
      },
      {
        variant: 'body-number-overflow',
        method,
        url: neutralPath,
        rawBody: `{${fields.map((field) => `${JSON.stringify(field)}:1e309`).join(',')}}`,
      },
      {
        variant: 'body-oversized-strings',
        method,
        url: neutralPath,
        body: objectWith(fields, () => longString),
      },
      {
        variant: 'body-nul-bytes',
        method,
        url: neutralPath,
        body: objectWith(fields, () => NUL),
      },
      {
        variant: 'body-injection-strings',
        method,
        url: neutralPath,
        body: objectWith(fields, () => INJECTION),
      },
      {
        variant: 'body-deep-prototype-pollution',
        method,
        url: neutralPath,
        rawBody: JSON.stringify(objectWith(fields, () => deepPollution(12))),
        checkPrototype: true,
      },
      {
        // Built as text: JSON.stringify itself overflows at this depth.
        variant: 'body-deep-nesting',
        method,
        url: neutralPath,
        rawBody: `{${JSON.stringify(fields[0] ?? 'campo')}:${'['.repeat(
          DEEP_NESTING_LEVELS,
        )}1${']'.repeat(DEEP_NESTING_LEVELS)}}`,
      },
    ];
    requests.push(...bodies);
  }

  requests.push({
    variant: 'header-malformed-tenant',
    method,
    url: neutralPath,
    body: neutralBody,
    headers: { 'x-company-id': 'nao-e-um-uuid' },
  });

  return requests;
}

describeE2E('API fuzz sweep', () => {
  let testApp: TestApp;
  let admin: LoginSession;
  let superAdmin: LoginSession;
  let csrf: Record<string, string>;
  let endpoints: DiscoveredEndpoint[] = [];
  const results: FuzzResult[] = [];
  const prototypePollution: string[] = [];
  const sessionLosses: string[] = [];
  let rateLimitResets = 0;
  let queryErrorSpy: jest.SpyInstance;

  function headersFor(caller: Caller): Record<string, string> {
    if (caller === 'admin') {
      return testApp.authHeaders(admin);
    }
    if (caller === 'superAdmin') {
      return testApp.authHeaders(superAdmin);
    }
    return {};
  }

  async function sendOnce(
    request: FuzzRequest,
    headers: Record<string, string>,
  ): Promise<Answer> {
    const agent = testApp.request();
    const method = request.method.toLowerCase() as
      'get' | 'post' | 'put' | 'patch' | 'delete';
    let call = agent[method](request.url)
      .set(headers)
      .timeout(REQUEST_TIMEOUT_MS);
    if (request.rawBody !== undefined) {
      call = call.set('Content-Type', 'application/json').send(request.rawBody);
    } else if (request.body !== undefined) {
      call = call.send(request.body as object);
    }
    try {
      const response = await call;
      const { message } = (response.body ?? {}) as { message?: unknown };
      return {
        status: response.status,
        aiOff: response.status === 503 && message === AI_OFF_MESSAGE,
      };
    } catch (error) {
      const status = (error as { status?: number }).status;
      return {
        status: typeof status === 'number' ? status : TIMEOUT_STATUS,
        aiOff: false,
      };
    }
  }

  // The rate limiters stay on: they are part of the product. A route that
  // allows a few requests per minute (per IP, user or tenant) would answer 429
  // to the rest of its variants, and the hostile 401/403s of the sweep trip
  // the forbidden-spike block of the single test IP. So a 429 clears that
  // state in Redis and asks again; a route still throttled after that (the AI
  // quota, kept elsewhere) is reported as 429.
  async function send(
    request: FuzzRequest,
    headers: Record<string, string>,
  ): Promise<Answer> {
    let answer: Answer = { status: 429, aiOff: false };
    for (let attempt = 0; attempt < MAX_RATE_LIMIT_RETRIES; attempt += 1) {
      answer = await sendOnce(request, headers);
      if (answer.status !== 429) {
        return answer;
      }
      rateLimitResets += 1;
      await testApp.resetRateLimitState();
    }
    return answer;
  }

  async function sessionIsValid(session: LoginSession): Promise<boolean> {
    const { status } = await send(
      { variant: 'session-check', method: 'GET', url: '/auth/me' },
      testApp.authHeaders(session),
    );
    return status === 200;
  }

  async function login(role: Role): Promise<LoginSession> {
    await testApp.resetRateLimitState();
    return testApp.loginAs(role, 'tenantA');
  }

  async function run(
    endpoint: DiscoveredEndpoint,
    caller: Caller,
    request: FuzzRequest,
  ): Promise<void> {
    const mutating = request.method !== 'GET';
    const headers = {
      ...(mutating ? csrf : {}),
      ...headersFor(caller),
      ...(request.headers ?? {}),
    };
    const before = queryErrorSpy.mock.calls.length;
    const startedAt = Date.now();
    const answer = await send(request, headers);
    const durationMs = Date.now() - startedAt;
    const databaseErrors = queryErrorSpy.mock.calls
      .slice(before)
      .map(([error]) =>
        (error instanceof Error ? error.message : String(error)).slice(0, 200),
      );

    if (request.checkPrototype) {
      const probe = {} as Record<string, unknown>;
      if (probe.fuzzPolluted !== undefined) {
        prototypePollution.push(
          `${endpoint.method} ${endpoint.path} (${request.variant})`,
        );
        delete (Object.prototype as Record<string, unknown>).fuzzPolluted;
      }
    }

    results.push({
      module: endpoint.module,
      method: endpoint.method,
      path: endpoint.path,
      caller,
      variant: request.variant,
      ...answer,
      durationMs,
      databaseErrors,
    });
  }

  beforeAll(async () => {
    testApp = await TestApp.create({ pipeline: 'production' });
    await testApp.resetDatabase();

    admin = await testApp.loginAs(Role.ADMIN_GERAL, 'tenantA');
    superAdmin = await testApp.loginAs(Role.SUPER_ADMIN, 'tenantA');
    csrf = await testApp.csrfHeaders();

    // AI routes sit behind the LGPD consent guard; record a synthetic consent
    // so the fuzz reaches their validation (same setup as the operability sweep).
    const consentBody =
      'Synthetic consent text used only by the API fuzz suite.';
    const privileged = new Client({
      connectionString:
        process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_ADMIN_URL,
    });
    await privileged.connect();
    try {
      await privileged.query(
        `INSERT INTO consent_versions
           (id, type, version_label, body_md, body_hash, summary, effective_at)
         VALUES ($1, 'ai_processing', 'api-fuzz-suite-1', $2, $3, NULL, NOW())`,
        [randomUUID(), consentBody, computeConsentBodyHash(consentBody)],
      );
    } finally {
      await privileged.end();
    }
    for (const session of [admin, superAdmin]) {
      const accepted = await testApp
        .request()
        .post('/users/me/consents')
        .set({ ...testApp.authHeaders(session), ...csrf })
        .send({ type: 'ai_processing' });
      expect(accepted.status).toBe(201);
    }

    // Local debugging aid; CI never sets it.
    const routeFilter = process.env.FUZZ_ROUTE_FILTER
      ? new RegExp(process.env.FUZZ_ROUTE_FILTER)
      : null;
    endpoints = discoverEndpoints(testApp.app).filter(
      (endpoint) =>
        !routeFilter || routeFilter.test(`${endpoint.method} ${endpoint.path}`),
    );

    // The spy calls through, so failed statements are still logged.
    queryErrorSpy = jest.spyOn(testApp.dataSource.logger, 'logQueryError');

    for (const endpoint of endpoints) {
      const key = `${endpoint.method} ${endpoint.path}`;
      const requests = buildRequests(endpoint);

      if (endpoint.isPublic) {
        for (const request of requests) {
          await run(endpoint, 'anonymous', request);
        }
        continue;
      }

      await run(endpoint, 'anonymous', {
        variant: 'anonymous',
        method: endpoint.method,
        url: fillPath(endpoint, randomUUID()),
        body:
          endpoint.method === 'GET' || endpoint.method === 'DELETE'
            ? undefined
            : {},
      });

      if (SESSION_ENDING_ROUTES.has(key)) {
        continue;
      }

      for (const request of requests) {
        await run(endpoint, 'admin', request);
      }
      for (const request of requests.filter((item) =>
        item.variant.startsWith('path-'),
      )) {
        await run(endpoint, 'superAdmin', request);
      }

      if (endpoint.method !== 'GET') {
        if (!(await sessionIsValid(admin))) {
          sessionLosses.push(`${key} (admin)`);
          admin = await login(Role.ADMIN_GERAL);
        }
        if (!(await sessionIsValid(superAdmin))) {
          sessionLosses.push(`${key} (superAdmin)`);
          superAdmin = await login(Role.SUPER_ADMIN);
        }
      }
    }
  }, 3_600_000);

  afterAll(async () => {
    try {
      const outDir =
        process.env.MODULE_MATRIX_DIR ??
        join(__dirname, '..', '..', 'test-results');
      mkdirSync(outDir, { recursive: true });
      writeFileSync(
        join(outDir, 'api-fuzz-matrix.json'),
        JSON.stringify(results, null, 2),
      );

      const byModule = new Map<string, FuzzResult[]>();
      for (const result of results) {
        byModule.set(result.module, [
          ...(byModule.get(result.module) ?? []),
          result,
        ]);
      }
      const lines = [
        '# API fuzz matrix',
        '',
        `Requests: ${results.length} across ${endpoints.length} endpoints in ${byModule.size} modules; rate-limiter resets: ${rateLimitResets}.`,
        '',
        '| Module | Endpoints | Requests | 2xx | 4xx | 429 | 5xx or timeout | Database errors |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
      ];
      for (const [name, items] of byModule) {
        const moduleEndpoints = new Set(
          items.map((item) => `${item.method} ${item.path}`),
        );
        lines.push(
          `| ${name} | ${moduleEndpoints.size} | ${items.length} | ${
            items.filter((item) => item.status >= 200 && item.status < 300)
              .length
          } | ${
            items.filter((item) => item.status >= 400 && item.status < 500)
              .length
          } | ${items.filter((item) => item.status === 429).length} | ${
            items.filter((item) => item.status >= 500).length
          } | ${items.filter((item) => item.databaseErrors.length > 0).length} |`,
        );
      }
      writeFileSync(
        join(outDir, 'api-fuzz-matrix.md'),
        `${lines.join('\n')}\n`,
      );
    } finally {
      queryErrorSpy?.mockRestore();
      await testApp?.close();
    }
  });

  it('discovers the input surface of the application', () => {
    if (process.env.FUZZ_ROUTE_FILTER) {
      expect(endpoints.length).toBeGreaterThan(0);
      return;
    }
    expect(endpoints.length).toBeGreaterThanOrEqual(300);
    expect(
      new Set(endpoints.map((item) => item.module)).size,
    ).toBeGreaterThanOrEqual(30);
  });

  it('never answers 5xx or times out on hostile input', () => {
    const failures = results
      .filter((result) => result.status >= 500 && !result.aiOff)
      .map(
        (result) =>
          `${result.method} ${result.path} ${result.caller} ${result.variant} -> ${result.status}`,
      );
    expect(failures).toEqual([]);
  });

  it('keeps hostile input away from failing database statements', () => {
    const failures = results
      .filter((result) => result.databaseErrors.length > 0)
      .map(
        (result) =>
          `${result.method} ${result.path} ${result.caller} ${result.variant}: ${[
            ...new Set(result.databaseErrors),
          ].join(' | ')}`,
      );
    expect(failures).toEqual([]);
  });

  it('never pollutes Object.prototype', () => {
    expect(prototypePollution).toEqual([]);
  });

  it('refuses objects where a body DTO expects text, a number, a date or a boolean', () => {
    // Without this, implicit conversion turns {"nome": {}} into
    // "[object Object]" and {"consent": {}} or {"consent": "false"} into true.
    const dtoRoutes = new Set(
      endpoints
        .filter((endpoint) => endpoint.bodyDto)
        .map((endpoint) => `${endpoint.method} ${endpoint.path}`),
    );
    const accepted = results
      .filter(
        (result) =>
          result.variant === 'body-object-values' &&
          result.status >= 200 &&
          result.status < 300 &&
          dtoRoutes.has(`${result.method} ${result.path}`),
      )
      .map(
        (result) =>
          `${result.method} ${result.path} ${result.caller} -> ${result.status}`,
      );
    expect(accepted).toEqual([]);
  });

  it('requires authentication on every protected route, for every method', () => {
    const open = results
      .filter(
        (result) => result.variant === 'anonymous' && result.status !== 401,
      )
      .map((result) => `${result.method} ${result.path} -> ${result.status}`);
    expect(open).toEqual([]);
  });

  it('keeps the caller session valid through malformed input', () => {
    expect(sessionLosses).toEqual([]);
  });
});
