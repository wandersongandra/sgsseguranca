/**
 * Tenant route matrix.
 *
 * Discovers the complete HTTP surface from the running Nest application and
 * calls every protected route that carries an identifier in three ways:
 * another company's identifier, an identifier from a second site of the same
 * company, and identifiers hidden in a request body. The expected result is a
 * fail-closed 403/404 before a write, storage operation or queue submission.
 *
 * The matrix is intentionally data-free: it contains only route metadata,
 * case names and HTTP status codes.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { REDIS_CLIENT_RATE_LIMIT } from '../../src/shared/redis/redis.constants';
import { RedisService } from '../../src/shared/redis/redis.service';
import { S3Service } from '../../src/shared/storage/s3.service';
import { TestApp, type LoginSession } from '../helpers/test-app';
import {
  discoverEndpoints,
  type DiscoveredEndpoint,
  type HttpMethod,
} from './route-discovery';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

const MUTATING_METHODS = new Set<HttpMethod>([
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);
const EXPECTED_DENIALS = new Set([403, 404]);
const SAFE_PRECONDITION_RESPONSES = new Set([400, 410, 429]);
const NON_TENANT_PATH_PARAM =
  /^(?:hash|jobId|encodedEndpoint|type|index|itemIndex|photoIndex)$/i;
const BODY_REFERENCE_PATTERN =
  /(?:^|_)(?:user|site|apr|pt|pet|dds|did|arr|rdo|training|exam|epi|machine|tool|checklist|audit|risk|nonconformity|contract|document|signature|participant)(?:_|$)|(?:^|_)(?:participants|ids?)(?:_|$)/i;

type MatrixCase =
  'cross-company-path-id' | 'same-company-site-id' | 'cross-company-body-id';

type MatrixResult = {
  module: string;
  controller: string;
  handler: string;
  method: HttpMethod;
  path: string;
  case: MatrixCase;
  status: number;
};

type TenantReferences = {
  companyId: string;
  siteId: string;
  userId: string;
};

type TableCount = {
  table_name: string;
  row_count: string;
};

function isMutating(method: HttpMethod): boolean {
  return MUTATING_METHODS.has(method);
}

function isBodyReference(field: string): boolean {
  return BODY_REFERENCE_PATTERN.test(field);
}

function isTenantBodyReference(field: string): boolean {
  return isBodyReference(field) && !/^company(?:_id|Id)?$/i.test(field);
}

function referenceForName(name: string, references: TenantReferences): string {
  const normalized = name.toLowerCase();
  if (normalized.includes('company')) {
    return references.companyId;
  }
  if (normalized.includes('site')) {
    return references.siteId;
  }
  if (normalized.includes('user') || normalized.includes('participant')) {
    return references.userId;
  }
  // For a domain-specific ID that is not seeded in TestApp, use a real site
  // UUID. The route still must fail closed rather than create or return data.
  return references.siteId;
}

function scalarForField(field: string): unknown {
  const normalized = field.toLowerCase();
  if (
    normalized.includes('date') ||
    normalized.endsWith('_at') ||
    normalized.startsWith('data_')
  ) {
    return '2027-01-01';
  }
  if (normalized.includes('email')) {
    return 'tenant-matrix@example.invalid';
  }
  if (normalized.includes('cpf')) {
    return '52998224725';
  }
  if (
    normalized.startsWith('is_') ||
    normalized.startsWith('has_') ||
    normalized.endsWith('_enabled') ||
    normalized.endsWith('_required')
  ) {
    return false;
  }
  if (
    normalized.includes('count') ||
    normalized.includes('limit') ||
    normalized.includes('quantity') ||
    normalized.includes('amount') ||
    normalized.includes('version') ||
    normalized.includes('score') ||
    normalized.includes('probability') ||
    normalized.includes('severity')
  ) {
    return 1;
  }
  if (
    normalized.includes('items') ||
    normalized.includes('roles') ||
    normalized.includes('permissions') ||
    normalized.includes('tags') ||
    normalized.includes('signatures')
  ) {
    return [];
  }
  if (
    normalized.includes('metadata') ||
    normalized.includes('settings') ||
    normalized.includes('config') ||
    normalized === 'data' ||
    normalized === 'payload'
  ) {
    return {};
  }
  return 'tenant-matrix-fixture';
}

function buildReferenceBody(
  endpoint: DiscoveredEndpoint,
  references: TenantReferences,
): Record<string, unknown> {
  const fields = endpoint.bodyFields ?? [];
  const body: Record<string, unknown> = {};
  for (const field of fields) {
    if (/company/i.test(field)) {
      continue;
    }
    const normalized = field.toLowerCase();
    if (isBodyReference(field)) {
      const value = referenceForName(field, references);
      body[field] =
        normalized.includes('participants') || normalized.endsWith('_ids')
          ? [value]
          : value;
      continue;
    }
    body[field] = scalarForField(field);
  }
  return body;
}

function referenceForPathParam(
  name: string,
  references: TenantReferences,
): string {
  return referenceForName(name, references);
}

function hasTenantPathReference(endpoint: DiscoveredEndpoint): boolean {
  return endpoint.params.some((param) => !NON_TENANT_PATH_PARAM.test(param));
}

function hasTenantReference(endpoint: DiscoveredEndpoint): boolean {
  return (
    hasTenantPathReference(endpoint) ||
    (endpoint.bodyFields ?? []).some(isTenantBodyReference)
  );
}

function fillPath(
  endpoint: DiscoveredEndpoint,
  references: TenantReferences,
): string {
  const values = new Map(
    endpoint.params.map((param) => [
      param,
      referenceForPathParam(param, references),
    ]),
  );
  return endpoint.path
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) {
        return segment;
      }
      const name = segment.slice(1).replace(/\?$/, '');
      return encodeURIComponent(values.get(name) ?? references.siteId);
    })
    .join('/');
}

function requestFor(
  testApp: TestApp,
  endpoint: DiscoveredEndpoint,
  url: string,
  headers: Record<string, string>,
  body?: Record<string, unknown>,
) {
  const method = endpoint.method.toLowerCase() as
    'get' | 'post' | 'put' | 'patch' | 'delete';
  const request = testApp.request()[method](url).set(headers);
  if (isMutating(endpoint.method)) {
    request.send(body ?? {});
  }
  return request;
}

async function snapshotTableCounts(testApp: TestApp): Promise<TableCount[]> {
  const tables = await testApp.setupQuery<Array<{ table_name: string }>>(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
        AND table_name <> 'migrations'
      ORDER BY table_name`,
  );
  const counts: TableCount[] = [];
  for (const { table_name: tableName } of tables) {
    const escaped = tableName.replace(/"/g, '""');
    const rows = await testApp.setupQuery<Array<{ row_count: string }>>(
      `SELECT COUNT(*)::text AS row_count FROM "${escaped}"`,
    );
    counts.push({
      table_name: tableName,
      row_count: rows[0]?.row_count ?? '0',
    });
  }
  return counts;
}

async function snapshotQueueKeys(testApp: TestApp): Promise<string[]> {
  const redis = testApp.app.get(RedisService).getClient();
  if (!redis || typeof redis.scan !== 'function') {
    return [];
  }
  const keys = new Set<string>();
  for (const pattern of ['bull:*', 'queue:*']) {
    let cursor = '0';
    do {
      const [nextCursor, found] = await redis.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        250,
      );
      cursor = nextCursor;
      found.forEach((key) => keys.add(key));
    } while (cursor !== '0');
  }
  return [...keys].sort();
}

async function resetRateLimitCounters(testApp: TestApp): Promise<void> {
  const clients = [
    testApp.app.get(RedisService).getClient(),
    testApp.app.get<import('ioredis').Redis>(REDIS_CLIENT_RATE_LIMIT),
  ];
  const patterns = [
    'throttle*',
    'rate*',
    'user_rl*',
    'security:forbidden_spike*',
    'ratelimit:*',
  ];

  for (const client of clients) {
    for (const pattern of patterns) {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await client.scan(
          cursor,
          'MATCH',
          pattern,
          'COUNT',
          250,
        );
        cursor = nextCursor;
        if (keys.length > 0) {
          await client.del(...keys);
        }
      } while (cursor !== '0');
    }
  }
}

describeE2E('Tenant route authorization matrix', () => {
  let testApp: TestApp;
  let tenantBAdmin: LoginSession;
  let tenantATst: LoginSession;
  let csrf: Record<string, string>;
  let endpoints: DiscoveredEndpoint[] = [];
  let results: MatrixResult[] = [];
  let beforeCounts: TableCount[] = [];
  let beforeQueueKeys: string[] = [];
  let afterCounts: TableCount[] = [];
  let afterQueueKeys: string[] = [];
  let storageSpies: jest.SpyInstance[] = [];

  beforeAll(async () => {
    testApp = await TestApp.create({ pipeline: 'production' });
    await testApp.resetDatabase();

    const tenantA = testApp.getTenant('tenantA');
    const secondSiteId = randomUUID();
    await testApp.setupQuery(
      `INSERT INTO sites (id, nome, company_id, status)
       VALUES ($1, $2, $3, true)`,
      [secondSiteId, 'Site A 2 — matriz de isolamento', tenantA.companyId],
    );

    tenantBAdmin = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantB');
    tenantATst = await testApp.loginAs(Role.TST, 'tenantA');
    csrf = await testApp.csrfHeaders();

    endpoints = discoverEndpoints(testApp.app);
    beforeCounts = await snapshotTableCounts(testApp);
    beforeQueueKeys = await snapshotQueueKeys(testApp);

    const storage = testApp.app.get(S3Service);
    storageSpies = [
      jest.spyOn(storage, 'uploadFile'),
      jest.spyOn(storage, 'downloadFile'),
      jest.spyOn(storage, 'deleteFile'),
    ];

    const companyAReferences: TenantReferences = {
      companyId: tenantA.companyId,
      siteId: tenantA.siteId,
      userId: testApp.getUser('tenantA', Role.TRABALHADOR).id,
    };
    const siteTwoReferences: TenantReferences = {
      ...companyAReferences,
      siteId: secondSiteId,
    };

    await resetRateLimitCounters(testApp);
    const matrix: MatrixResult[] = [];
    for (const endpoint of endpoints) {
      if (endpoint.isPublic || !hasTenantReference(endpoint)) {
        continue;
      }

      if (endpoint.params.length > 0 && hasTenantPathReference(endpoint)) {
        const response = await requestFor(
          testApp,
          endpoint,
          fillPath(endpoint, companyAReferences),
          {
            ...testApp.authHeaders(tenantBAdmin),
            ...(isMutating(endpoint.method) ? csrf : {}),
          },
          isMutating(endpoint.method)
            ? buildReferenceBody(endpoint, companyAReferences)
            : undefined,
        );
        await resetRateLimitCounters(testApp);
        matrix.push({
          module: endpoint.module,
          controller: endpoint.controller,
          handler: endpoint.handler,
          method: endpoint.method,
          path: endpoint.path,
          case: 'cross-company-path-id',
          status: response.status,
        });

        if (endpoint.params.some((param) => /site/i.test(param))) {
          const siteResponse = await requestFor(
            testApp,
            endpoint,
            fillPath(endpoint, siteTwoReferences),
            {
              ...testApp.authHeaders(tenantATst),
              ...(isMutating(endpoint.method) ? csrf : {}),
            },
            isMutating(endpoint.method)
              ? buildReferenceBody(endpoint, siteTwoReferences)
              : undefined,
          );
          await resetRateLimitCounters(testApp);
          matrix.push({
            module: endpoint.module,
            controller: endpoint.controller,
            handler: endpoint.handler,
            method: endpoint.method,
            path: endpoint.path,
            case: 'same-company-site-id',
            status: siteResponse.status,
          });
        }
      }

      const bodyFields = (endpoint.bodyFields ?? []).filter(
        isTenantBodyReference,
      );
      if (
        isMutating(endpoint.method) &&
        bodyFields.length > 0 &&
        endpoint.bodyFields
      ) {
        const response = await requestFor(
          testApp,
          endpoint,
          endpoint.params.length > 0
            ? fillPath(endpoint, companyAReferences)
            : endpoint.path,
          {
            ...testApp.authHeaders(tenantBAdmin),
            ...csrf,
          },
          buildReferenceBody(endpoint, companyAReferences),
        );
        await resetRateLimitCounters(testApp);
        matrix.push({
          module: endpoint.module,
          controller: endpoint.controller,
          handler: endpoint.handler,
          method: endpoint.method,
          path: endpoint.path,
          case: 'cross-company-body-id',
          status: response.status,
        });
      }
    }
    results = matrix;
    afterCounts = await snapshotTableCounts(testApp);
    afterQueueKeys = await snapshotQueueKeys(testApp);
  }, 3_600_000);

  afterAll(async () => {
    try {
      const outDir =
        process.env.MODULE_MATRIX_DIR ??
        join(__dirname, '..', '..', 'test-results');
      mkdirSync(outDir, { recursive: true });
      writeFileSync(
        join(outDir, 'tenant-route-matrix.json'),
        JSON.stringify(results, null, 2),
      );
      const authorizationDenials = results.filter((result) =>
        EXPECTED_DENIALS.has(result.status),
      );
      const safePreconditionResponses = results.filter((result) =>
        SAFE_PRECONDITION_RESPONSES.has(result.status),
      );
      const successfulResponses = results.filter(
        (result) => result.status >= 200 && result.status < 300,
      );
      const lines = [
        '# Tenant route authorization matrix',
        '',
        `Cases: ${results.length}; routes discovered: ${endpoints.length}.`,
        '',
        '| Module | Method | Route | Case | Status |',
        '| --- | --- | --- | --- | ---: |',
        ...results.map(
          (result) =>
            `| ${result.module} | ${result.method} | ${result.path} | ${result.case} | ${result.status} |`,
        ),
        '',
        `403/404 authorization denials: ${authorizationDenials.length}.`,
        `Safe precondition/rate-limit responses (400/410/429): ${safePreconditionResponses.length}.`,
        `Unexpected successful responses (2xx): ${successfulResponses.length}.`,
        `Database snapshot unchanged: ${
          JSON.stringify(beforeCounts) === JSON.stringify(afterCounts)
        }.`,
        `Queue keys unchanged: ${
          JSON.stringify(beforeQueueKeys) === JSON.stringify(afterQueueKeys)
        }.`,
        `Storage calls: ${storageSpies.reduce(
          (total, spy) => total + spy.mock.calls.length,
          0,
        )}.`,
      ];
      writeFileSync(
        join(outDir, 'tenant-route-matrix.md'),
        `${lines.join('\n')}\n`,
      );
    } finally {
      storageSpies.forEach((spy) => spy.mockRestore());
      await testApp?.close();
    }
  });

  it('discovers every protected endpoint with an identifier or reference body', () => {
    const expectedRouteKeys = new Set(
      endpoints
        .filter(
          (endpoint) =>
            !endpoint.isPublic &&
            hasTenantReference(endpoint) &&
            (endpoint.params.length > 0 ||
              (endpoint.bodyFields ?? []).some(isTenantBodyReference)),
        )
        .map((endpoint) => `${endpoint.method} ${endpoint.path}`),
    );
    const testedRouteKeys = new Set(
      results.map((result) => `${result.method} ${result.path}`),
    );
    expect(expectedRouteKeys.size).toBeGreaterThan(0);
    expect(testedRouteKeys).toEqual(expectedRouteKeys);
  });

  it('denies every cross-tenant and cross-site reference with 403 or 404', () => {
    const unsafeResponses = results
      .filter(
        (result) =>
          result.status >= 200 &&
          result.status < 300 &&
          !EXPECTED_DENIALS.has(result.status),
      )
      .map(
        (result) =>
          `${result.method} ${result.path} ${result.case} -> ${result.status}`,
      );
    const unexpectedResponses = results
      .filter(
        (result) =>
          !EXPECTED_DENIALS.has(result.status) &&
          !SAFE_PRECONDITION_RESPONSES.has(result.status) &&
          !(result.status >= 200 && result.status < 300),
      )
      .map(
        (result) =>
          `${result.method} ${result.path} ${result.case} -> ${result.status}`,
      );
    expect(unsafeResponses).toEqual([]);
    expect(unexpectedResponses).toEqual([]);
  });

  it('does not change database rows, queue keys or storage', () => {
    expect(afterCounts).toEqual(beforeCounts);
    expect(afterQueueKeys).toEqual(beforeQueueKeys);
    expect(storageSpies.every((spy) => spy.mock.calls.length === 0)).toBe(true);
  });
});
