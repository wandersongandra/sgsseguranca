/**
 * Module operability sweep.
 *
 * Boots the real application against PostgreSQL (RLS, non-privileged runtime
 * role) and Redis, discovers every parameterless GET route that the registered
 * controllers expose, and calls each one as a platform administrator, as the
 * least privileged worker role and without credentials. It also replays every
 * tenant-scoped route with a valid token but another tenant's x-company-id.
 *
 * What it proves: every module's read surface is mounted, answers without a
 * server error for a synthetic tenant, requires authentication and does not
 * accept a spoofed tenant header. Business lifecycles are covered by the
 * critical flows suite.
 *
 * Output: test-results/modules-matrix.json and modules-matrix.md (synthetic
 * data only; route paths and HTTP status codes, no payloads).
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { Client } from 'pg';
import { computeConsentBodyHash } from '../../src/modules/consents/consents.service';
import { TestApp, type LoginSession } from '../helpers/test-app';
import {
  discoverParameterlessGetRoutes,
  type DiscoveredRoute,
} from './route-discovery';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

type RouteResult = DiscoveredRoute & {
  anonymous: number;
  superAdmin: number;
  admin: number;
  worker: number;
  spoofedTenant: number;
};

/**
 * Routes that legitimately answer 400 to a bare GET because they require a
 * query parameter (public verification endpoints, bundle and batch exports).
 * Any other 400 on a parameterless GET is treated as a defect: a database or
 * serialization failure surfaced as a validation error would hide here.
 */
const PARAMETER_REQUIRED_ROUTES: RegExp[] = [
  /^\/public\//,
  /\/files\/weekly-bundle$/,
  /^\/dds\/batch$/,
  /^\/epi-assignments$/,
  /^\/signatures$/,
];

/**
 * Modules whose only GET routes need parameters, so no bare GET can answer 2xx.
 */
const PARAMETER_ONLY_MODULES = new Set(['DossiersModule', 'SignaturesModule']);

/**
 * A platform administrator has no site, so tenant-scoped summaries that need a
 * site context answer 400 for that actor only. Tenant administrators and
 * workers must still be served.
 */
const SITE_CONTEXT_ROUTES_FOR_PLATFORM_ADMIN: RegExp[] = [
  /^\/mail\/alerts\/preview$/,
];

function hasUnexpectedBadRequest(result: RouteResult): boolean {
  if (requiresParameters(result)) {
    return false;
  }
  const platformAdminNeedsSite = SITE_CONTEXT_ROUTES_FOR_PLATFORM_ADMIN.some(
    (pattern) => pattern.test(result.path),
  );
  return (
    (result.superAdmin === 400 && !platformAdminNeedsSite) ||
    result.admin === 400 ||
    result.worker === 400
  );
}

function requiresParameters(route: DiscoveredRoute): boolean {
  return PARAMETER_REQUIRED_ROUTES.some((pattern) => pattern.test(route.path));
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RATE_LIMIT_RETRIES = 4;

describeE2E('Module operability sweep', () => {
  let testApp: TestApp;
  let superAdmin: LoginSession;
  let admin: LoginSession;
  let worker: LoginSession;
  let routes: DiscoveredRoute[] = [];
  const results: RouteResult[] = [];
  const databaseErrors = new Set<string>();

  async function statusOf(
    path: string,
    headers?: Record<string, string>,
  ): Promise<number> {
    // The rate limiter is part of the product, so it stays on. A 429 only means
    // the sweep is faster than the window allows: wait for it and ask again.
    for (let attempt = 0; attempt < MAX_RATE_LIMIT_RETRIES; attempt += 1) {
      try {
        const response = await testApp
          .request()
          .get(path)
          .set(headers ?? {})
          .timeout(REQUEST_TIMEOUT_MS);
        if (response.status !== 429) {
          return response.status;
        }
        const retryAfterSeconds = Number(response.headers['retry-after']);
        const waitMs =
          Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
            ? Math.min(retryAfterSeconds, 65) * 1000
            : 5_000;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      } catch {
        // Timeout or socket failure: report as a server-side failure.
        return 599;
      }
    }
    return 429;
  }

  beforeAll(async () => {
    testApp = await TestApp.create();
    await testApp.resetDatabase();

    superAdmin = await testApp.loginAs(Role.SUPER_ADMIN, 'tenantA');
    admin = await testApp.loginAs(Role.ADMIN_GERAL, 'tenantA');
    worker = await testApp.loginAs(Role.TRABALHADOR, 'tenantA');

    // AI and Sophie routes are behind the LGPD consent guard. A migrated, empty
    // database has no active ai_processing version, and the runtime role cannot
    // publish one (least privilege), so the suite inserts a synthetic version
    // through the privileged connection and records the acceptance of its
    // synthetic users through the application.
    const consentBody =
      'Synthetic consent text used only by the operability suite.';
    const privileged = new Client({
      connectionString:
        process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_ADMIN_URL,
    });
    await privileged.connect();
    try {
      await privileged.query(
        `INSERT INTO consent_versions
           (id, type, version_label, body_md, body_hash, summary, effective_at)
         VALUES ($1, 'ai_processing', 'operability-suite-1', $2, $3, NULL, NOW())`,
        [randomUUID(), consentBody, computeConsentBodyHash(consentBody)],
      );
    } finally {
      await privileged.end();
    }
    for (const session of [superAdmin, admin, worker]) {
      const accepted = await testApp
        .request()
        .post('/users/me/consents')
        .set({
          ...testApp.authHeaders(session),
          ...(await testApp.csrfHeaders()),
        })
        .send({ type: 'ai_processing' });
      expect(accepted.status).toBe(201);
    }

    // Local debugging aid: OPERABILITY_ROUTE_FILTER narrows the sweep to the
    // routes whose path matches the regular expression. CI never sets it.
    const routeFilter = process.env.OPERABILITY_ROUTE_FILTER
      ? new RegExp(process.env.OPERABILITY_ROUTE_FILTER)
      : null;
    routes = discoverParameterlessGetRoutes(testApp.app).filter(
      (route) => !routeFilter || routeFilter.test(route.path),
    );

    const otherTenantCompanyId = testApp.getTenant('tenantB').companyId;

    // Several services swallow query failures and answer with an empty list
    // (a 200 that hides a broken query). Recording failed statements at the
    // database logger shows those too.
    const queryLogger = testApp.dataSource.logger;
    const logQueryError = queryLogger.logQueryError.bind(queryLogger);
    queryLogger.logQueryError = (error, query, parameters, queryRunner) => {
      databaseErrors.add(
        error instanceof Error ? error.message : String(error),
      );
      logQueryError(error, query, parameters, queryRunner);
    };

    for (const route of routes) {
      const anonymous = await statusOf(route.path);
      const superAdminStatus = await statusOf(
        route.path,
        testApp.authHeaders(superAdmin),
      );
      const adminStatus = await statusOf(
        route.path,
        testApp.authHeaders(admin),
      );
      const workerStatus = await statusOf(
        route.path,
        testApp.authHeaders(worker),
      );
      const spoofedTenant = await statusOf(
        route.path,
        testApp.authHeaders(admin, { companyIdOverride: otherTenantCompanyId }),
      );

      results.push({
        ...route,
        anonymous,
        superAdmin: superAdminStatus,
        admin: adminStatus,
        worker: workerStatus,
        spoofedTenant,
      });
    }
  }, 600_000);

  afterAll(async () => {
    try {
      const outDir = process.env.MODULE_MATRIX_DIR
        ? process.env.MODULE_MATRIX_DIR
        : join(__dirname, '..', '..', 'test-results');
      mkdirSync(outDir, { recursive: true });

      const byModule = new Map<string, RouteResult[]>();
      for (const result of results) {
        byModule.set(result.module, [
          ...(byModule.get(result.module) ?? []),
          result,
        ]);
      }

      writeFileSync(
        join(outDir, 'modules-matrix.json'),
        JSON.stringify(results, null, 2),
      );

      const lines = [
        '# Module operability matrix',
        '',
        `Routes probed: ${results.length} across ${byModule.size} modules.`,
        '',
        '| Module | Routes | Admin or platform admin 2xx | Worker 2xx | Worker 403 | 5xx | Anonymous not 401 (non-public) |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
      ];
      for (const [name, items] of byModule) {
        const serverErrors = items.filter((item) =>
          [item.superAdmin, item.admin, item.worker].some(
            (status) => status >= 500,
          ),
        ).length;
        const anonymousOpen = items.filter(
          (item) => !item.isPublic && item.anonymous !== 401,
        ).length;
        lines.push(
          `| ${name} | ${items.length} | ${
            items.filter(
              (item) => isSuccess(item.admin) || isSuccess(item.superAdmin),
            ).length
          } | ${
            items.filter((item) => item.worker >= 200 && item.worker < 300)
              .length
          } | ${items.filter((item) => item.worker === 403).length} | ${serverErrors} | ${anonymousOpen} |`,
        );
      }
      writeFileSync(join(outDir, 'modules-matrix.md'), `${lines.join('\n')}\n`);
    } finally {
      await testApp?.close();
    }
  });

  it('discovers the read surface of the application', () => {
    const modules = new Set(routes.map((route) => route.module));
    if (process.env.OPERABILITY_ROUTE_FILTER) {
      expect(routes.length).toBeGreaterThan(0);
      return;
    }
    expect(routes.length).toBeGreaterThanOrEqual(100);
    expect(modules.size).toBeGreaterThanOrEqual(30);
  });

  it('never answers 5xx to a platform admin, an administrator or a worker', () => {
    const failures = results
      .filter((result) =>
        [result.superAdmin, result.admin, result.worker].some(
          (status) => status >= 500,
        ),
      )
      .map(
        (result) =>
          `${result.module} GET ${result.path} super=${result.superAdmin} admin=${result.admin} worker=${result.worker}`,
      );
    expect(failures).toEqual([]);
  });

  it('runs every statement the read routes issue without a database error', () => {
    expect([...databaseErrors].sort()).toEqual([]);
  });

  it('answers 400 only where the route needs a query parameter', () => {
    const unexpected = results
      .filter(hasUnexpectedBadRequest)
      .map(
        (result) =>
          `${result.module} GET ${result.path} super=${result.superAdmin} admin=${result.admin} worker=${result.worker}`,
      );
    expect(unexpected).toEqual([]);
  });

  it('serves at least one route of every module with a 2xx', () => {
    const byModule = new Map<string, RouteResult[]>();
    for (const result of results) {
      byModule.set(result.module, [
        ...(byModule.get(result.module) ?? []),
        result,
      ]);
    }

    const silentModules = [...byModule.entries()]
      .filter(([name]) => !PARAMETER_ONLY_MODULES.has(name))
      .filter(
        ([, items]) =>
          !items.some(
            (item) =>
              isSuccess(item.superAdmin) ||
              isSuccess(item.admin) ||
              isSuccess(item.worker),
          ),
      )
      .map(([name]) => name);

    // A module whose every GET fails for every role is not operable.
    expect(silentModules).toEqual([]);
  });

  it('requires authentication on every non-public route', () => {
    const open = results
      .filter((result) => !result.isPublic && result.anonymous !== 401)
      .map(
        (result) =>
          `${result.module} GET ${result.path} -> ${result.anonymous}`,
      );
    expect(open).toEqual([]);
  });

  it('rejects a valid token paired with another tenant header', () => {
    const accepted = results
      .filter(
        (result) =>
          !result.isPublic &&
          !result.tenantOptional &&
          result.spoofedTenant >= 200 &&
          result.spoofedTenant < 300,
      )
      .map(
        (result) =>
          `${result.module} GET ${result.path} -> ${result.spoofedTenant}`,
      );
    expect(accepted).toEqual([]);
  });
});
