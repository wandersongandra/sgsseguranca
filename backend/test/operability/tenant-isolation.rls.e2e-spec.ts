import { randomUUID } from 'node:crypto';
import { AuthPrincipalService } from '../../src/modules/auth/auth-principal.service';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { TestApp, type LoginSession } from '../helpers/test-app';

const canRunMigratedRlsChecks =
  process.env.E2E_PRESERVE_MIGRATED_SCHEMA === 'true' &&
  process.env.E2E_DATABASE_USER === 'sgs_app';
const mustRunMigratedRlsChecks =
  process.env.E2E_REQUIRE_MIGRATED_RLS === 'true';
if (mustRunMigratedRlsChecks && !canRunMigratedRlsChecks) {
  throw new Error(
    'Required migrated RLS operability environment is unavailable.',
  );
}
const describeMigratedRls = canRunMigratedRlsChecks ? describe : describe.skip;

type SiteRow = {
  id: string;
  company_id: string;
};

type SiteStateRow = SiteRow & { nome: string };

type UserSiteAssignmentRow = {
  company_id: string;
  site_id: string;
  user_id: string;
};

type AuthUserIdRow = {
  auth_user_id: string | null;
};

type RuntimeRoleRow = {
  current_user: string;
  rolsuper: boolean;
  rolbypassrls: boolean;
};

type SitePolicyRow = {
  relrowsecurity: boolean;
  relforcerowsecurity: boolean;
  qual: string | null;
  with_check: string | null;
};

const MIGRATED_TST_PROFILE_PERMISSIONS = [
  'can_view_users',
  'can_manage_users',
  'can_view_sites',
  'can_manage_sites',
];

function requireStringField(payload: unknown, field: string): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Expected response object is unavailable.');
  }
  const value = (payload as Record<string, unknown>)[field];
  if (typeof value !== 'string') {
    throw new Error('Expected response string field is unavailable: ' + field);
  }
  return value;
}

function requireSiteIds(payload: unknown): string[] {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    !('data' in payload)
  ) {
    throw new Error('Expected sites response object to contain data.');
  }

  const data = payload.data;
  if (!Array.isArray(data)) {
    throw new Error('Expected sites response data to contain an array.');
  }

  return (data as unknown[]).map((row: unknown) => {
    if (
      !row ||
      typeof row !== 'object' ||
      !('id' in row) ||
      typeof row.id !== 'string'
    ) {
      throw new Error('Expected sites response row to contain a string id.');
    }
    return row.id;
  });
}

describeMigratedRls('TST tenant isolation with migrated PostgreSQL RLS', () => {
  let testApp: TestApp;
  let tstA: LoginSession;
  let tstB: LoginSession;

  beforeAll(async () => {
    testApp = await TestApp.create();
    await testApp.resetDatabase();
    const tstProfileIds = [
      ...new Set([
        testApp.seed.tenantA.users.tst.profileId,
        testApp.seed.tenantB.users.tst.profileId,
      ]),
    ].sort();
    expect(tstProfileIds.length).toBeGreaterThan(0);
    await testApp.setupQuery(
      'UPDATE profiles SET permissoes = $1::jsonb ' +
        'WHERE id = ANY($2::uuid[])',
      [JSON.stringify(MIGRATED_TST_PROFILE_PERMISSIONS), tstProfileIds],
    );
    const profileRows = await testApp.setupQuery<
      Array<{ id: string; permissoes: string[] }>
    >(
      'SELECT id, permissoes FROM profiles WHERE id = ANY($1::uuid[]) ORDER BY id',
      [tstProfileIds],
    );
    expect(profileRows.map(({ id }) => id).sort()).toEqual(tstProfileIds);
    expect(profileRows.map(({ permissoes }) => permissoes)).toEqual(
      Array.from(
        { length: tstProfileIds.length },
        () => MIGRATED_TST_PROFILE_PERMISSIONS,
      ),
    );
    tstA = await testApp.loginAs(Role.TST, 'tenantA');
    tstB = await testApp.loginAs(Role.TST, 'tenantB');
  }, 120_000);

  afterAll(async () => {
    await testApp?.close();
  });

  it('connects as the non-privileged runtime role and applies the TST/RLS migrations', async () => {
    const roleRows = await testApp.dataSource.query<RuntimeRoleRow[]>(
      'SELECT current_user, role.rolsuper, role.rolbypassrls ' +
        'FROM pg_roles role WHERE role.rolname = current_user',
    );
    expect(roleRows).toHaveLength(1);
    expect(roleRows[0].current_user).toBe('sgs_app');
    expect(roleRows[0].rolsuper).toBe(false);
    expect(roleRows[0].rolbypassrls).toBe(false);

    const policyRows = await testApp.setupQuery<SitePolicyRow[]>(
      'SELECT relation.relrowsecurity, relation.relforcerowsecurity, ' +
        'policy.qual, policy.with_check ' +
        'FROM pg_class relation ' +
        'JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace ' +
        'LEFT JOIN pg_policies policy ON policy.schemaname = namespace.nspname ' +
        'AND policy.tablename = relation.relname ' +
        "AND policy.policyname = 'tenant_isolation_policy' " +
        "WHERE namespace.nspname = 'public' AND relation.relname = 'sites'",
    );
    expect(policyRows).toHaveLength(1);
    expect(policyRows[0].relrowsecurity).toBe(true);
    expect(policyRows[0].relforcerowsecurity).toBe(true);
    expect(policyRows[0].qual).toContain('current_company()');
    expect(policyRows[0].with_check).toContain('current_company()');

    const requiredMigrations = [
      'RlsAllTenantTables1709000000021',
      'RlsTenantPolicyWithCheck1709000000029',
      'GrantTstUsersAndSitesManagement1709000000170',
    ];
    const migrationRows = await testApp.setupQuery<Array<{ name: string }>>(
      'SELECT name FROM migrations WHERE name = ANY($1::text[])',
      [requiredMigrations],
    );
    expect(migrationRows.map((migration) => migration.name).sort()).toEqual(
      [...requiredMigrations].sort(),
    );
  }, 30_000);

  it('fails closed without tenant context and isolates both seeded tenant rows', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const tenantB = testApp.getTenant('tenantB');
    const queryRunner = testApp.dataSource.createQueryRunner();
    await queryRunner.connect();

    try {
      await queryRunner.startTransaction();
      const noContext = await queryRunner.query<SiteRow[]>(
        'SELECT id, company_id FROM sites WHERE id = ANY($1::uuid[])',
        [[tenantA.siteId, tenantB.siteId]],
      );
      expect(noContext).toEqual([]);
      await queryRunner.rollbackTransaction();

      await queryRunner.startTransaction();
      await queryRunner.query(
        "SELECT set_config('app.current_company_id', $1, true)",
        [tenantA.companyId],
      );
      await queryRunner.query(
        "SELECT set_config('app.is_super_admin', 'false', true)",
      );
      const visibleToA = await queryRunner.query<SiteRow[]>(
        'SELECT id, company_id FROM sites WHERE id = ANY($1::uuid[])',
        [[tenantA.siteId, tenantB.siteId]],
      );
      expect(visibleToA).toEqual([
        expect.objectContaining({
          id: tenantA.siteId,
          company_id: tenantA.companyId,
        }),
      ]);
      await queryRunner.rollbackTransaction();

      await queryRunner.startTransaction();
      await queryRunner.query(
        "SELECT set_config('app.current_company_id', $1, true)",
        [tenantB.companyId],
      );
      await queryRunner.query(
        "SELECT set_config('app.is_super_admin', 'false', true)",
      );
      const visibleToB = await queryRunner.query<SiteRow[]>(
        'SELECT id, company_id FROM sites WHERE id = ANY($1::uuid[])',
        [[tenantA.siteId, tenantB.siteId]],
      );
      expect(visibleToB).toEqual([
        expect.objectContaining({
          id: tenantB.siteId,
          company_id: tenantB.companyId,
        }),
      ]);
      await queryRunner.rollbackTransaction();
    } finally {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }
      await queryRunner.release();
    }
  }, 30_000);

  it('enforces WITH CHECK, same-tenant TST access, and cross-tenant IDOR denial', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const tenantB = testApp.getTenant('tenantB');
    const queryRunner = testApp.dataSource.createQueryRunner();
    await queryRunner.connect();
    let rlsWriteDenied = false;

    try {
      await queryRunner.startTransaction();
      await queryRunner.query(
        "SELECT set_config('app.current_company_id', $1, true)",
        [tenantA.companyId],
      );
      await queryRunner.query(
        "SELECT set_config('app.is_super_admin', 'false', true)",
      );
      await queryRunner.query('SAVEPOINT before_cross_tenant_update');
      try {
        await queryRunner.query(
          'UPDATE sites SET company_id = $1 WHERE id = $2',
          [tenantB.companyId, tenantA.siteId],
        );
      } catch (error) {
        rlsWriteDenied =
          error instanceof Error &&
          /row-level security policy/i.test(error.message);
        await queryRunner.query(
          'ROLLBACK TO SAVEPOINT before_cross_tenant_update',
        );
      }
      await queryRunner.rollbackTransaction();
    } finally {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }
      await queryRunner.release();
    }
    expect(rlsWriteDenied).toBe(true);

    const csrfA = await testApp.csrfHeaders();
    const sameTenantSite = await testApp
      .request()
      .post('/sites')
      .set({ ...testApp.authHeaders(tstA), ...csrfA })
      .send({
        nome: 'Site criado pelo TST A na suíte RLS',
        local: 'fixture sintética',
      });
    expect(sameTenantSite.status).toBe(201);
    const sameTenantSiteId = requireStringField(sameTenantSite.body, 'id');
    expect(requireStringField(sameTenantSite.body, 'company_id')).toBe(
      tenantA.companyId,
    );

    const scopeAssignmentRows = await testApp.setupQuery<
      UserSiteAssignmentRow[]
    >(
      'INSERT INTO user_sites (company_id, user_id, site_id) ' +
        'VALUES ($1, $2, $3) RETURNING company_id, site_id, user_id',
      [tenantA.companyId, tstA.userId, sameTenantSiteId],
    );
    expect(scopeAssignmentRows).toEqual([
      {
        company_id: tenantA.companyId,
        site_id: sameTenantSiteId,
        user_id: tstA.userId,
      },
    ]);
    const authUserRows = await testApp.setupQuery<AuthUserIdRow[]>(
      'SELECT auth_user_id FROM users WHERE id = $1',
      [tstA.userId],
    );
    expect(authUserRows).toHaveLength(1);
    testApp.app.get(AuthPrincipalService).invalidateBridgeCache({
      appUserId: tstA.userId,
      authUserId: authUserRows[0]?.auth_user_id ?? undefined,
    });
    tstA = await testApp.loginAs(Role.TST, 'tenantA');
    const scopedCsrfA = await testApp.csrfHeaders();
    const outOfScopeSiteId = randomUUID();
    const outOfScopeSiteName = 'Site sem associação ao escopo do TST';
    const outOfScopeSiteRows = await testApp.setupQuery<SiteRow[]>(
      'INSERT INTO sites (id, nome, local, company_id, status) ' +
        'VALUES ($1, $2, $3, $4, true) RETURNING id, company_id',
      [
        outOfScopeSiteId,
        outOfScopeSiteName,
        'fixture sem atribuição ao TST',
        tenantA.companyId,
      ],
    );
    expect(outOfScopeSiteRows).toEqual([
      { id: outOfScopeSiteId, company_id: tenantA.companyId },
    ]);

    const sameTenantRead = await testApp
      .request()
      .get('/sites/' + sameTenantSiteId)
      .set(testApp.authHeaders(tstA));
    expect(sameTenantRead.status).toBe(200);
    expect(requireStringField(sameTenantRead.body, 'id')).toBe(
      sameTenantSiteId,
    );
    expect(requireStringField(sameTenantRead.body, 'company_id')).toBe(
      tenantA.companyId,
    );

    const outOfScopeRead = await testApp
      .request()
      .get('/sites/' + outOfScopeSiteId)
      .set(testApp.authHeaders(tstA));
    expect([403, 404]).toContain(outOfScopeRead.status);
    expect(outOfScopeRead.body).not.toHaveProperty('company_id');
    expect(outOfScopeRead.body).not.toHaveProperty('nome');
    const outOfScopeList = await testApp
      .request()
      .get('/sites?page=1&limit=100')
      .set(testApp.authHeaders(tstA));
    expect(outOfScopeList.status).toBe(200);
    const outOfScopeListBody: unknown = outOfScopeList.body;
    expect(requireSiteIds(outOfScopeListBody)).not.toContain(outOfScopeSiteId);

    const sameTenantUpdate = await testApp
      .request()
      .patch('/sites/' + sameTenantSiteId)
      .set({ ...testApp.authHeaders(tstA), ...scopedCsrfA })
      .send({ nome: 'Site atualizado pelo TST A na suíte RLS' });
    expect(sameTenantUpdate.status).toBe(200);
    expect(requireStringField(sameTenantUpdate.body, 'company_id')).toBe(
      tenantA.companyId,
    );

    const outOfScopeUpdate = await testApp
      .request()
      .patch('/sites/' + outOfScopeSiteId)
      .set({ ...testApp.authHeaders(tstA), ...scopedCsrfA })
      .send({ nome: 'Tentativa de alteração fora do escopo' });
    expect([403, 404]).toContain(outOfScopeUpdate.status);
    expect(outOfScopeUpdate.body).not.toHaveProperty('company_id');
    expect(outOfScopeUpdate.body).not.toHaveProperty('nome');
    const outOfScopeDelete = await testApp
      .request()
      .delete('/sites/' + outOfScopeSiteId)
      .set({ ...testApp.authHeaders(tstA), ...scopedCsrfA });
    expect([403, 404]).toContain(outOfScopeDelete.status);
    expect(outOfScopeDelete.body).not.toHaveProperty('company_id');
    expect(outOfScopeDelete.body).not.toHaveProperty('nome');
    const outOfScopeState = await testApp.setupQuery<SiteStateRow[]>(
      'SELECT id, company_id, nome FROM sites WHERE id = $1',
      [outOfScopeSiteId],
    );
    expect(outOfScopeState).toEqual([
      {
        id: outOfScopeSiteId,
        company_id: tenantA.companyId,
        nome: outOfScopeSiteName,
      },
    ]);

    const crossTenantRead = await testApp
      .request()
      .get('/sites/' + tenantB.siteId)
      .set(testApp.authHeaders(tstA));
    expect([403, 404]).toContain(crossTenantRead.status);
    expect(crossTenantRead.body).not.toHaveProperty('company_id');
    expect(crossTenantRead.body).not.toHaveProperty('nome');

    const crossTenantUpdate = await testApp
      .request()
      .patch('/sites/' + tenantB.siteId)
      .set({ ...testApp.authHeaders(tstA), ...scopedCsrfA })
      .send({ nome: 'Tentativa de alteração cross-tenant' });
    expect([403, 404]).toContain(crossTenantUpdate.status);
    expect(crossTenantUpdate.body).not.toHaveProperty('company_id');
    expect(crossTenantUpdate.body).not.toHaveProperty('nome');

    const crossTenantDelete = await testApp
      .request()
      .delete('/sites/' + tenantB.siteId)
      .set({ ...testApp.authHeaders(tstA), ...scopedCsrfA });
    expect([403, 404]).toContain(crossTenantDelete.status);
    expect(crossTenantDelete.body).not.toHaveProperty('company_id');
    expect(crossTenantDelete.body).not.toHaveProperty('nome');

    const tenantBControl = await testApp
      .request()
      .get('/sites/' + tenantB.siteId)
      .set(testApp.authHeaders(tstB));
    expect(tenantBControl.status).toBe(200);
    expect(requireStringField(tenantBControl.body, 'id')).toBe(tenantB.siteId);
    expect(requireStringField(tenantBControl.body, 'company_id')).toBe(
      tenantB.companyId,
    );
    expect(requireStringField(tenantBControl.body, 'nome')).toBe('Site B');

    const sameTenantDelete = await testApp
      .request()
      .delete('/sites/' + sameTenantSiteId)
      .set({ ...testApp.authHeaders(tstA), ...scopedCsrfA });
    expect(sameTenantDelete.status).toBe(409);
    const retainedSite = await testApp
      .request()
      .get('/sites/' + sameTenantSiteId)
      .set(testApp.authHeaders(tstA));
    expect(retainedSite.status).toBe(200);

    const sourceRows = await testApp.setupQuery<SiteRow[]>(
      'SELECT id, company_id FROM sites WHERE id = $1',
      [tenantA.siteId],
    );
    expect(sourceRows).toEqual([
      expect.objectContaining({
        id: tenantA.siteId,
        company_id: tenantA.companyId,
      }),
    ]);
  }, 60_000);
});
