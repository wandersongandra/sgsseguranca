const path = require('path');
const dotenv = require('dotenv');
const { connectRuntimePgClient } = require('./lib/pg-runtime-client');
const {
  inspectPgStatStatementsBoundary,
} = require('./lib/pg-stat-statements-boundary');
const { isRoleGatedSuperAdminSource } = require('./lib/rls-role-gate');

const CRITICAL_FORCE_RLS_TABLES = new Set([
  'users',
  'expense_reports',
  'expense_advances',
  'expense_items',
  'signatures',
  'tenant_document_policies',
  'privacy_requests',
  'privacy_request_events',
  'medical_exams',
  'trainings',
]);

const DISALLOWED_RUNTIME_TABLE_PRIVILEGES = new Set([
  'TRIGGER',
  'REFERENCES',
  'TRUNCATE',
]);
const PRIVILEGED_RUNTIME_MEMBERSHIP_ROLES = new Set([
  'sgs_admin',
  'sgs_function_owner',
  'sgs_rls_bypass',
  'neondb_owner',
  'cloud_admin',
  'neon_superuser',
  'postgres',
]);

const RUNTIME_UPDATEABLE_SEQUENCES_QUERY = `
  SELECT n.nspname AS schema_name, c.relname AS sequence_name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND CASE
      WHEN c.relkind = 'S' THEN has_sequence_privilege(
        COALESCE($1::name, current_user), c.oid, 'UPDATE'
      )
      ELSE false
    END
  ORDER BY c.relname
`;

const SECURITY_DEFINER_FUNCTIONS_QUERY = `
  SELECT
    p.oid::regprocedure::text AS identity,
    owner_role.rolname AS owner,
    owner_role.rolcanlogin AS owner_can_login,
    owner_role.rolsuper AS owner_superuser,
    owner_role.rolcreatedb AS owner_createdb,
    owner_role.rolcreaterole AS owner_createrole,
    owner_role.rolreplication AS owner_replication,
    owner_role.rolbypassrls AS owner_bypassrls,
    has_schema_privilege(owner_role.oid, n.oid, 'CREATE') AS owner_schema_create,
    pg_has_role(runtime_role.oid, owner_role.oid, 'SET') AS runtime_can_set_owner,
    COALESCE(array_to_string(p.proconfig, ','), '') AS config,
    acl.public_execute,
    acl.admin_execute,
    acl.other_execute_grants
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_roles owner_role ON owner_role.oid = p.proowner
  CROSS JOIN pg_roles runtime_role
  LEFT JOIN pg_roles admin_role ON admin_role.rolname = 'sgs_admin'
  LEFT JOIN LATERAL (
    SELECT
      COALESCE(bool_or(
        grant_acl.grantee = 0 AND grant_acl.privilege_type = 'EXECUTE'
      ), false) AS public_execute,
      COALESCE(bool_or(
        grant_acl.grantee = admin_role.oid
          AND grant_acl.privilege_type = 'EXECUTE'
      ), false) AS admin_execute,
      COALESCE(bool_or(
        CASE
          WHEN grant_acl.grantee NOT IN (
            0, owner_role.oid, runtime_role.oid
          ) AND grant_acl.privilege_type = 'EXECUTE'
            THEN pg_has_role(runtime_role.oid, grant_acl.grantee, 'MEMBER')
          ELSE false
        END
      ), false) AS other_execute_grants
    FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) grant_acl
  ) acl ON true
  WHERE p.prosecdef
    AND p.prokind = 'f'
    AND n.nspname = 'public'
    AND runtime_role.rolname = COALESCE($1::name, current_user)
    AND NOT EXISTS (
      SELECT 1
      FROM pg_depend extension_dependency
      WHERE extension_dependency.classid = 'pg_proc'::regclass
        AND extension_dependency.objid = p.oid
        AND extension_dependency.refclassid = 'pg_extension'::regclass
        AND extension_dependency.deptype = 'e'
    )
  ORDER BY p.oid::regprocedure::text
`;

function isDatabaseTrue(value) {
  return value === true || value === 't' || value === 'true';
}

function normalizePolicyExpression(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function expressionIncludesTenantIsolation(value) {
  const normalized = normalizePolicyExpression(value);
  if (normalized.includes("current_setting('app.is_super_admin'")) {
    return false;
  }
  const hasTenantContext =
    normalized.includes('current_company()') ||
    normalized.includes("current_setting('app.current_company_id'") ||
    normalized.includes("current_setting('app.current_company_id',");
  const hasSuperAdminContext = /\bis_super_admin\s*\(\s*\)/.test(normalized);
  return hasTenantContext && hasSuperAdminContext;
}

function isCommandCovered(policy, command) {
  const cmd = String(policy?.cmd || '').toUpperCase();
  return cmd === 'ALL' || cmd === command;
}

/** Remove parênteses que envolvem a expressão inteira. */
function stripOuterParentheses(expression) {
  let value = expression.trim();
  for (;;) {
    if (!value.startsWith('(') || !value.endsWith(')')) return value;
    let depth = 0;
    let wrapsAll = true;
    for (let index = 0; index < value.length; index += 1) {
      if (value[index] === '(') depth += 1;
      if (value[index] === ')') depth -= 1;
      if (depth === 0 && index < value.length - 1) {
        wrapsAll = false;
        break;
      }
    }
    if (!wrapsAll) return value;
    value = value.slice(1, -1).trim();
  }
}

/** Ramos de nível superior de um OR, recursivamente. */
function splitTopLevelOr(expression) {
  const value = stripOuterParentheses(expression);
  const parts = [];
  let depth = 0;
  let start = 0;
  const lower = value.toLowerCase();
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (depth === 0 && lower.startsWith(' or ', index)) {
      parts.push(value.slice(start, index));
      start = index + 4;
      index += 3;
    }
  }
  parts.push(value.slice(start));
  if (parts.length === 1) return [value];
  return parts.flatMap((part) => splitTopLevelOr(part));
}

const NULL_TENANT_PATTERN =
  /\bcompany_id"?\s*\)?\s*(::\s*[a-z ]+)?\s*\)?\s+is\s+null\b/i;

/**
 * Policies que o role conectado alcança e que aceitam `company_id IS NULL` num
 * ramo sem `is_super_admin()`: qualquer empresa leria ou gravaria linhas
 * globais (classe do defeito de forensic_trail_events).
 */
function findUnscopedNullTenantPolicies(policyRows) {
  if (!Array.isArray(policyRows)) return [];
  return policyRows
    .filter((policy) => policy.applies_to_current_user !== false)
    .filter((policy) =>
      [policy.qual, policy.with_check].some((expression) =>
        splitTopLevelOr(String(expression || '')).some(
          (branch) =>
            NULL_TENANT_PATTERN.test(branch) &&
            !/\bis_super_admin\s*\(\s*\)/i.test(branch),
        ),
      ),
    )
    .map((policy) => `${policy.table_name}.${policy.policyname}`);
}

/**
 * Tabelas com policy RESTRICTIVE e nenhuma PERMISSIVE: o PostgreSQL nega toda
 * linha (classe do defeito de inspections).
 */
function findRestrictiveOnlyTables(policyRows) {
  if (!Array.isArray(policyRows)) return [];
  const byTable = new Map();
  for (const policy of policyRows.filter(
    (candidate) => candidate.applies_to_current_user !== false,
  )) {
    const table = String(policy.table_name || '');
    const entry = byTable.get(table) || { permissive: 0, restrictive: 0 };
    if (
      String(policy.permissive || 'PERMISSIVE').toUpperCase() === 'RESTRICTIVE'
    ) {
      entry.restrictive += 1;
    } else {
      entry.permissive += 1;
    }
    byTable.set(table, entry);
  }
  return [...byTable.entries()]
    .filter(([, entry]) => entry.restrictive > 0 && entry.permissive === 0)
    .map(([table]) => table)
    .sort();
}

function findUnsafeSecurityDefinerFunctions(functionRows) {
  if (!Array.isArray(functionRows)) return [];
  return functionRows
    .filter(
      (fn) =>
        fn.owner !== 'sgs_function_owner' ||
        isDatabaseTrue(fn.owner_can_login) ||
        isDatabaseTrue(fn.owner_superuser) ||
        isDatabaseTrue(fn.owner_createdb) ||
        isDatabaseTrue(fn.owner_createrole) ||
        isDatabaseTrue(fn.owner_replication) ||
        !isDatabaseTrue(fn.owner_bypassrls) ||
        isDatabaseTrue(fn.owner_schema_create) ||
        isDatabaseTrue(fn.runtime_can_set_owner) ||
        !String(fn.config || '').includes(
          'search_path=pg_catalog, public, pg_temp',
        ) ||
        isDatabaseTrue(fn.public_execute) ||
        isDatabaseTrue(fn.admin_execute) ||
        isDatabaseTrue(fn.other_execute_grants),
    )
    .map((fn) => String(fn.identity || 'unknown function'))
    .sort();
}

function resolveTenantIsolationPolicyCoverage(policyRows) {
  const emptyCoverage = {
    select: false,
    insert: false,
    update: false,
    delete: false,
    complete: false,
  };

  if (!Array.isArray(policyRows) || policyRows.length === 0) {
    return emptyCoverage;
  }

  const runtimePolicies = policyRows.filter(
    (policy) => policy.applies_to_current_user !== false,
  );
  if (runtimePolicies.length === 0) return emptyCoverage;

  const commandCovered = (command) => {
    const permissivePolicies = runtimePolicies.filter(
      (policy) =>
        isCommandCovered(policy, command) &&
        String(policy.permissive || 'PERMISSIVE').toUpperCase() ===
          'PERMISSIVE',
    );
    return (
      permissivePolicies.length > 0 &&
      permissivePolicies.every((policy) => {
        const usingOk =
          command === 'INSERT' ||
          expressionIncludesTenantIsolation(policy.qual);
        const checkOk =
          command === 'SELECT' ||
          command === 'DELETE' ||
          expressionIncludesTenantIsolation(policy.with_check);
        return usingOk && checkOk;
      })
    );
  };

  const selectOk = commandCovered('SELECT');
  const deleteOk = commandCovered('DELETE');
  const insertOk = commandCovered('INSERT');
  const updateOk = commandCovered('UPDATE');

  return {
    select: selectOk,
    insert: insertOk,
    update: updateOk,
    delete: deleteOk,
    complete: selectOk && deleteOk && insertOk && updateOk,
  };
}

function parseCliArgs(argv) {
  const options = {};
  for (const token of argv) {
    if (!token.startsWith('--')) continue;
    const [key, value] = token.slice(2).split('=');
    options[key] = value === undefined ? true : value;
  }
  return options;
}

async function tableExists(client, tableName) {
  const result = await client.query('SELECT to_regclass($1) AS regclass', [
    `public.${tableName}`,
  ]);
  return Boolean(result.rows[0]?.regclass);
}

async function fetchScalar(client, sql, params = []) {
  const result = await client.query(sql, params);
  return result.rows[0] || {};
}

function isSafeLocalCiAuditUrl(connectionString) {
  try {
    const databaseUrl = new URL(connectionString);
    return (
      ['postgres:', 'postgresql:'].includes(databaseUrl.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(databaseUrl.hostname) &&
      databaseUrl.port === '5433' &&
      databaseUrl.username === 'neondb_owner' &&
      databaseUrl.pathname === '/sst_test'
    );
  } catch {
    return false;
  }
}

function isTrustedGithubCiAuditContext({ ci, githubActions, repository }) {
  return (
    ci === 'true' &&
    githubActions === 'true' &&
    repository === 'wandersongandra/sgsseguranca'
  );
}

function assertAdminAuditConnectionContext({ databaseConfig, identity, auditRole }) {
  if (
    databaseConfig?.source !== 'DATABASE_MIGRATION_URL' ||
    identity?.database !== 'sst_test' ||
    identity?.current_user !== 'neondb_owner' ||
    identity?.session_user !== 'neondb_owner' ||
    auditRole?.rolname !== 'neondb_owner' ||
    auditRole?.rolsuper !== true
  ) {
    throw new Error(
      'Admin posture audit connection identity does not match the isolated CI database contract.',
    );
  }
}

function resolveSecurityPostureAuditOptions({
  strict,
  ci,
  githubActions,
  repository,
  databaseUser,
  requestedRuntimeRole,
  auditAsAdminRequested,
}) {
  if (
    strict === true &&
    isTrustedGithubCiAuditContext({ ci, githubActions, repository })
  ) {
    if (
      databaseUser !== 'sgs_app' ||
      (requestedRuntimeRole && requestedRuntimeRole !== 'sgs_app')
    ) {
      throw new Error(
        'Strict GitHub CI posture gate must evaluate DATABASE_USER=sgs_app.',
      );
    }
    return { runtimeRole: 'sgs_app', auditAsAdmin: true };
  }

  return {
    runtimeRole: requestedRuntimeRole || null,
    auditAsAdmin: auditAsAdminRequested === true,
  };
}

function assertLocalCiAuditTarget() {
  if (
    !isTrustedGithubCiAuditContext({
      ci: process.env.CI,
      githubActions: process.env.GITHUB_ACTIONS,
      repository: process.env.GITHUB_REPOSITORY,
    }) ||
    !isSafeLocalCiAuditUrl(process.env.DATABASE_MIGRATION_URL)
  ) {
    throw new Error(
      '--audit-as-admin requires the neondb_owner role on a loopback database in GitHub CI.',
    );
  }
}

async function runCheck(options = {}) {
  const runtimeRole = options.runtimeRole || null;
  if (options.auditAsAdmin) assertLocalCiAuditTarget();
  const { client, databaseConfig } = await connectRuntimePgClient({
    useAdministrativeConfig: options.auditAsAdmin === true,
  });
  const findings = [];
  const warnings = [];
  const checks = {};

  try {
    await client.query('BEGIN READ ONLY');

    checks.identity = await fetchScalar(
      client,
      `
        SELECT
          current_database() AS database,
          current_user,
          session_user
      `,
    );

    checks.auditRole = await fetchScalar(
      client,
      `
        SELECT
          rolname,
          rolsuper,
          rolbypassrls
        FROM pg_roles
        WHERE rolname = current_user
      `,
    );
    if (options.auditAsAdmin) {
      assertAdminAuditConnectionContext({
        databaseConfig,
        identity: checks.identity,
        auditRole: checks.auditRole,
      });
    }

    checks.runtimeRole = await fetchScalar(
      client,
      `
        SELECT
          rolname,
          rolsuper,
          rolbypassrls,
          rolcreaterole,
          rolcreatedb,
          rolreplication
        FROM pg_roles
        WHERE rolname = COALESCE($1::name, current_user)
      `,
      [runtimeRole],
    );
    if (!checks.runtimeRole.rolname) {
      throw new Error(`Role de runtime ausente: ${runtimeRole || 'current_user'}.`);
    }

    checks.runtimeAdministrativeMemberships = (
      await client.query(
        `
          SELECT
            r.rolname,
            r.rolsuper,
            r.rolbypassrls,
            r.rolcreaterole,
            r.rolcreatedb,
            r.rolreplication
          FROM pg_roles r
          WHERE r.rolname <> COALESCE($1::name, current_user)
            AND pg_has_role(COALESCE($1::name, current_user), r.oid, 'MEMBER')
            AND (
              r.rolsuper OR r.rolbypassrls OR r.rolcreaterole
              OR r.rolcreatedb OR r.rolreplication
              OR r.rolname = ANY($2::text[])
            )
          ORDER BY r.rolname
        `,
        [runtimeRole, [...PRIVILEGED_RUNTIME_MEMBERSHIP_ROLES]],
      )
    ).rows;
    for (const role of checks.runtimeAdministrativeMemberships) {
      findings.push(
        `Role runtime herda ou pode assumir papel privilegiado: ${role.rolname}.`,
      );
    }

    checks.runtimeDatabaseCreate = await fetchScalar(
      client,
      `
        SELECT has_database_privilege(
          COALESCE($1::name, current_user), current_database(), 'CREATE'
        ) AS can_create_schema
      `,
      [runtimeRole],
    );
    if (isDatabaseTrue(checks.runtimeDatabaseCreate.can_create_schema)) {
      findings.push('Role runtime possui CREATE no database.');
    }

    checks.runtimeSchemaPrivileges = (
      await client.query(
        `
          SELECT
            n.nspname AS schema_name,
            has_schema_privilege(
              COALESCE($1::name, current_user), n.oid, 'USAGE'
            ) AS can_use,
            has_schema_privilege(
              COALESCE($1::name, current_user), n.oid, 'CREATE'
            ) AS can_create
          FROM pg_namespace n
          WHERE n.nspname <> 'information_schema'
            AND n.nspname !~ '^pg_'
          ORDER BY n.nspname
        `,
        [runtimeRole],
      )
    ).rows;
    for (const schema of checks.runtimeSchemaPrivileges) {
      if (isDatabaseTrue(schema.can_create)) {
        findings.push(
          `Role runtime possui CREATE no schema ${schema.schema_name}.`,
        );
      }
    }

    checks.functionOwnerRole = await fetchScalar(
      client,
      `
        SELECT
          r.rolname,
          r.rolcanlogin,
          r.rolsuper,
          r.rolcreatedb,
          r.rolcreaterole,
          r.rolinherit,
          r.rolbypassrls,
          has_schema_privilege(r.oid, 'public', 'USAGE') AS schema_usage,
          has_schema_privilege(r.oid, 'public', 'CREATE') AS schema_create
        FROM pg_roles r
        WHERE r.rolname = 'sgs_function_owner'
      `,
    );
    checks.functionOwnerMemberships = checks.functionOwnerRole.rolname
      ? (
          await client.query(`
            SELECT r.rolname
            FROM pg_roles r
            WHERE r.rolname <> 'sgs_function_owner'
              AND pg_has_role('sgs_function_owner', r.oid, 'MEMBER')
            ORDER BY r.rolname
          `)
        ).rows
      : [];

    if (
      !checks.functionOwnerRole.rolname ||
      isDatabaseTrue(checks.functionOwnerRole.rolcanlogin) ||
      isDatabaseTrue(checks.functionOwnerRole.rolsuper) ||
      isDatabaseTrue(checks.functionOwnerRole.rolcreatedb) ||
      isDatabaseTrue(checks.functionOwnerRole.rolcreaterole) ||
      isDatabaseTrue(checks.functionOwnerRole.rolinherit) ||
      !isDatabaseTrue(checks.functionOwnerRole.rolbypassrls) ||
      !isDatabaseTrue(checks.functionOwnerRole.schema_usage) ||
      isDatabaseTrue(checks.functionOwnerRole.schema_create) ||
      checks.functionOwnerMemberships.length > 0
    ) {
      findings.push(
        'Role sgs_function_owner viola o contrato restrito de ownership de funções.',
      );
    }

    checks.runtimeUpdateableSequences = (
      await client.query(
        RUNTIME_UPDATEABLE_SEQUENCES_QUERY,
        [runtimeRole],
      )
    ).rows;
    for (const sequence of checks.runtimeUpdateableSequences) {
      findings.push(
        `Role runtime possui UPDATE na sequence public.${sequence.sequence_name}.`,
      );
    }

    checks.securityDefinerFunctions = (
      await client.query(SECURITY_DEFINER_FUNCTIONS_QUERY, [runtimeRole])
    ).rows;
    for (const identity of findUnsafeSecurityDefinerFunctions(
      checks.securityDefinerFunctions,
    )) {
      findings.push(
        `Função SECURITY DEFINER viola o contrato de ownership/grants: ${identity}.`,
      );
    }

    checks.globalRowAudit = await fetchScalar(
      client,
      `
        SELECT CASE
          WHEN EXISTS (
            SELECT 1 FROM pg_roles WHERE rolname = 'sgs_rls_bypass'
          ) THEN pg_has_role(COALESCE($1::name, current_user), 'sgs_rls_bypass', 'MEMBER')
          ELSE false
        END AS has_rls_bypass_membership
      `,
      [runtimeRole],
    );

    const hasAdminPolicyAccess = Boolean(
      checks.globalRowAudit.has_rls_bypass_membership,
    );
    const auditingRole = options.auditAsAdmin
      ? checks.auditRole
      : checks.runtimeRole;
    const bypassesRlsDirectly = Boolean(
      auditingRole.rolsuper || auditingRole.rolbypassrls,
    );
    const canAuditSensitiveRows = hasAdminPolicyAccess || bypassesRlsDirectly;
    checks.globalRowAudit.scope = bypassesRlsDirectly
      ? 'direct_rls_bypass'
      : hasAdminPolicyAccess
        ? 'role_gated_policies'
        : 'runtime_visible_rows';
    checks.globalRowAudit.complete = bypassesRlsDirectly;

    if (canAuditSensitiveRows) {
      await client.query(
        `SELECT set_config('app.is_super_admin', 'true', true)`,
      );
    }
    if (!bypassesRlsDirectly) {
      warnings.push(
        hasAdminPolicyAccess
          ? 'A conexao usa policies administrativas role-gated, sem BYPASSRLS direto; as contagens sensiveis nao provam cobertura global de todas as tabelas.'
          : 'Conexao sem autoridade administrativa de RLS: contagens sensiveis cobrem apenas linhas visiveis ao role runtime; postura global de dados nao verificada.',
      );
    }

    if (
      checks.runtimeRole.rolsuper ||
      checks.runtimeRole.rolbypassrls ||
      checks.runtimeRole.rolcreaterole ||
      checks.runtimeRole.rolcreatedb ||
      checks.runtimeRole.rolreplication
    ) {
      findings.push(
        'Role runtime possui privilegio administrativo ou BYPASSRLS.',
      );
    }

    checks.contextFunctions = (
      await client.query(
        `
        SELECT
          p.proname,
          COALESCE(p.proconfig::text, '') AS config,
          p.prosrc AS source
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = ANY($1::text[])
        ORDER BY p.proname
      `,
        [
          [
            'current_company',
            'is_super_admin',
            'current_app_user_id',
            'current_site_id',
            'current_site_scope',
          ],
        ],
      )
    ).rows;

    for (const fn of checks.contextFunctions) {
      if (!String(fn.config).includes('search_path=public')) {
        findings.push(`Funcao RLS sem search_path=public: ${fn.proname}.`);
      }
      if (
        fn.proname === 'is_super_admin' &&
        !isRoleGatedSuperAdminSource(fn.source)
      ) {
        findings.push(
          'Funcao is_super_admin sem role gate antes do GUC administrativo.',
        );
      }
    }
    if (!checks.contextFunctions.some((fn) => fn.proname === 'is_super_admin')) {
      findings.push('Funcao RLS obrigatoria ausente: is_super_admin.');
    }

    if (await tableExists(client, 'user_sites')) {
      checks.userSitesPolicy = (
        await client.query(
          `
          SELECT
            p.policyname,
            p.cmd,
            p.permissive,
            p.qual,
            p.with_check,
            p.roles,
            CASE
              WHEN 'public' = ANY(p.roles) THEN true
              ELSE EXISTS (
                SELECT 1
                FROM unnest(p.roles) AS assigned(role_name)
                WHERE pg_has_role(COALESCE($1::name, current_user), assigned.role_name, 'USAGE')
              )
            END AS applies_to_current_user
          FROM pg_policies p
          WHERE p.schemaname = 'public'
            AND p.tablename = 'user_sites'
          ORDER BY p.policyname
          `,
          [runtimeRole],
        )
      ).rows;

      const tenantPolicy = checks.userSitesPolicy.find(
        (policy) => policy.policyname === 'tenant_isolation_policy',
      );
      const policyText = `${tenantPolicy?.qual || ''} ${
        tenantPolicy?.with_check || ''
      }`;

      if (!tenantPolicy) {
        findings.push('Policy tenant_isolation_policy ausente em user_sites.');
      } else if (
        tenantPolicy.applies_to_current_user === false ||
        String(tenantPolicy.cmd || '').toUpperCase() !== 'ALL' ||
        String(tenantPolicy.permissive || '').toUpperCase() !== 'PERMISSIVE' ||
        !policyText.includes('current_company()') ||
        !policyText.includes('is_super_admin()') ||
        policyText.includes("current_setting('app.is_super_admin'")
      ) {
        findings.push(
          'Policy user_sites nao usa ALL + tenant + is_super_admin() role-gated.',
        );
      }

      checks.userSitesIndexes = (
        await client.query(`
          SELECT indexname
          FROM pg_indexes
          WHERE schemaname = 'public'
            AND tablename = 'user_sites'
          ORDER BY indexname
        `)
      ).rows.map((row) => row.indexname);

      if (!checks.userSitesIndexes.includes('IDX_user_sites_site')) {
        findings.push('Indice IDX_user_sites_site ausente.');
      }
    }

    const expectedIndexes = [
      ['expense_advances', 'IDX_expense_advances_created_by'],
      ['expense_items', 'IDX_expense_items_created_by'],
      ['expense_reports', 'IDX_expense_reports_closed_by'],
      ['expense_reports', 'IDX_expense_reports_responsible'],
      ['expense_reports', 'IDX_expense_reports_site'],
    ];

    checks.expectedIndexes = [];
    for (const [tableName, indexName] of expectedIndexes) {
      if (!(await tableExists(client, tableName))) {
        warnings.push(
          `Tabela ${tableName} ausente; indice ${indexName} ignorado.`,
        );
        continue;
      }
      const exists = await fetchScalar(
        client,
        `
          SELECT EXISTS (
            SELECT 1
            FROM pg_indexes
            WHERE schemaname = 'public'
              AND tablename = $1
              AND indexname = $2
          ) AS exists
        `,
        [tableName, indexName],
      );
      checks.expectedIndexes.push({
        tableName,
        indexName,
        exists: exists.exists,
      });
      if (!exists.exists) {
        findings.push(`Indice esperado ausente: ${tableName}.${indexName}.`);
      }
    }

    if (canAuditSensitiveRows && (await tableExists(client, 'users'))) {
      checks.usersSensitiveData = await fetchScalar(
        client,
        `
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE cpf IS NOT NULL AND btrim(cpf) <> '')::int
              AS cpf_plaintext,
            COUNT(*) FILTER (
              WHERE cpf_ciphertext IS NOT NULL AND btrim(cpf_ciphertext) <> ''
            )::int AS cpf_ciphertext
          FROM users
        `,
      );

      if (Number(checks.usersSensitiveData.cpf_plaintext || 0) > 0) {
        warnings.push(
          'CPF plaintext ainda existe em users; exige remediacao planejada sem apagar dados automaticamente.',
        );
      }
    } else if (await tableExists(client, 'users')) {
      checks.usersSensitiveData = {
        status: 'not_verified',
        scope: 'runtime_visible_rows',
      };
    }

    // RLS gate: impede que novas tabelas com company_id existam sem RLS+policy.
    const tablePolicies = (
      await client.query(
        `
        SELECT
          p.tablename AS table_name,
          p.policyname,
          p.cmd,
          p.permissive,
          p.qual,
          p.with_check,
          p.roles,
          CASE
            WHEN 'public' = ANY(p.roles) THEN true
            ELSE EXISTS (
              SELECT 1
              FROM unnest(p.roles) AS assigned(role_name)
              WHERE pg_has_role(COALESCE($1::name, current_user), assigned.role_name, 'USAGE')
            )
          END AS applies_to_current_user
        FROM pg_policies p
        WHERE p.schemaname = 'public'
        ORDER BY p.tablename, p.policyname
        `,
        [runtimeRole],
      )
    ).rows;

    for (const table of findRestrictiveOnlyTables(tablePolicies)) {
      findings.push(
        `Tabela public.${table} so tem policy RESTRICTIVE, sem nenhuma PERMISSIVE: toda linha e negada.`,
      );
    }
    for (const policy of findUnscopedNullTenantPolicies(tablePolicies)) {
      findings.push(
        `Policy public.${policy} aceita company_id IS NULL sem is_super_admin(): linhas globais ficam acessiveis a qualquer empresa.`,
      );
    }

    const policiesByTable = new Map();
    for (const policy of tablePolicies) {
      const tableName = String(policy.table_name || '');
      const current = policiesByTable.get(tableName) || [];
      current.push(policy);
      policiesByTable.set(tableName, current);
    }

    checks.rlsCoverageCompanyId = (
      await client.query(`
        SELECT
          c.relname AS table_name,
          c.relrowsecurity AS rls_enabled,
          c.relforcerowsecurity AS rls_forced
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
          AND a.attname = 'company_id'
          AND a.attisdropped = false
        ORDER BY c.relname
      `)
    ).rows;

    for (const row of checks.rlsCoverageCompanyId) {
      const policyRows = policiesByTable.get(row.table_name) || [];
      const policyCoverage = resolveTenantIsolationPolicyCoverage(policyRows);
      const hasTenantPolicy = policyCoverage.complete;
      row.policy_names = policyRows.map((policy) => policy.policyname);
      row.policy_coverage = policyCoverage;
      row.has_tenant_policy = hasTenantPolicy;

      if (!row.rls_enabled || !hasTenantPolicy) {
        findings.push(
          `Tabela public.${row.table_name} com company_id sem RLS/policy tenant completa (select=${policyCoverage.select} insert=${policyCoverage.insert} update=${policyCoverage.update} delete=${policyCoverage.delete}).`,
        );
      } else if (
        !row.rls_forced &&
        CRITICAL_FORCE_RLS_TABLES.has(row.table_name)
      ) {
        findings.push(
          `Tabela critica public.${row.table_name} sem FORCE ROW LEVEL SECURITY.`,
        );
      } else if (!row.rls_forced) {
        warnings.push(
          `Tabela public.${row.table_name} tem RLS mas sem FORCE ROW LEVEL SECURITY.`,
        );
      }
    }

    checks.runtimeRoleTableGrants = (
      await client.query(
        `
          SELECT
            grantee,
            table_name,
            privilege_type,
            (grantee <> COALESCE($1::text, current_user::text)) AS inherited_or_public
          FROM information_schema.role_table_grants
          WHERE table_schema = 'public'
            AND (
              grantee = COALESCE($1::text, current_user::text)
              OR grantee = 'PUBLIC'
              OR (grantee <> 'PUBLIC' AND pg_has_role(COALESCE($1::name, current_user), grantee, 'member'))
            )
          ORDER BY table_name, grantee, privilege_type
        `,
        [runtimeRole],
      )
    ).rows;

    checks.runtimeWritableTablesWithoutRls = (
      await client.query(
        `
          WITH runtime_writable_tables AS (
            SELECT DISTINCT table_name
            FROM information_schema.role_table_grants
            WHERE table_schema = 'public'
              AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
              AND (
                grantee = COALESCE($1::text, current_user::text)
                OR grantee = 'PUBLIC'
                OR (
                  grantee <> 'PUBLIC'
                  AND pg_has_role(COALESCE($1::name, current_user), grantee, 'member')
                )
              )
          )
          SELECT
            t.table_name,
            COALESCE(c.relrowsecurity, false) AS rls_enabled,
            COALESCE(c.relforcerowsecurity, false) AS rls_forced
          FROM runtime_writable_tables t
          LEFT JOIN pg_class c
            ON c.relname = t.table_name
          LEFT JOIN pg_namespace n
            ON n.oid = c.relnamespace
          WHERE c.oid IS NULL
             OR n.nspname = 'public'
          ORDER BY t.table_name
        `,
        [runtimeRole],
      )
    ).rows;

    const tablesWithCompanyId = new Set(
      checks.rlsCoverageCompanyId.map((row) => row.table_name),
    );
    const rlsCoverageByTable = new Map(
      checks.rlsCoverageCompanyId.map((row) => [row.table_name, row]),
    );

    const disallowedPrivilegeByTable = new Map();
    const incompleteRlsGrantByTable = new Map();

    for (const grant of checks.runtimeRoleTableGrants) {
      const privilege = String(grant.privilege_type || '').toUpperCase();
      const tableName = String(grant.table_name || '');

      if (DISALLOWED_RUNTIME_TABLE_PRIVILEGES.has(privilege)) {
        const current = disallowedPrivilegeByTable.get(tableName) || new Set();
        current.add(privilege);
        disallowedPrivilegeByTable.set(tableName, current);
      }

      if (!tablesWithCompanyId.has(tableName)) {
        continue;
      }

      const coverage = rlsCoverageByTable.get(tableName);
      if (!coverage?.rls_enabled || !coverage?.has_tenant_policy) {
        const current = incompleteRlsGrantByTable.get(tableName) || new Set();
        current.add(privilege);
        incompleteRlsGrantByTable.set(tableName, current);
      } else if (
        !coverage.rls_forced &&
        CRITICAL_FORCE_RLS_TABLES.has(tableName)
      ) {
        const current = incompleteRlsGrantByTable.get(tableName) || new Set();
        current.add(privilege);
        incompleteRlsGrantByTable.set(tableName, current);
      }
    }

    for (const [
      tableName,
      privileges,
    ] of disallowedPrivilegeByTable.entries()) {
      findings.push(
        `Role runtime possui grants indevidos em public.${tableName}: ${[
          ...privileges,
        ]
          .sort()
          .join(', ')}.`,
      );
    }

    for (const [tableName, privileges] of incompleteRlsGrantByTable.entries()) {
      findings.push(
        `Role runtime possui grants em public.${tableName} sem postura RLS completa: ${[
          ...privileges,
        ]
          .sort()
          .join(', ')}.`,
      );
    }

    for (const writableTable of checks.runtimeWritableTablesWithoutRls || []) {
      if (writableTable.rls_enabled) {
        continue;
      }
      findings.push(
        `Tabela gravavel sem RLS para role runtime: public.${writableTable.table_name}.`,
      );
    }

    // Extensions inventory (Neon drift guard)
    checks.extensions = (
      await client.query(`
        SELECT extname, extversion
        FROM pg_extension
        ORDER BY extname
      `)
    ).rows;

    if (
      checks.extensions.some(
        (extension) => extension.extname === 'pg_stat_statements',
      )
    ) {
      try {
        checks.pgStatStatementsBoundary =
          await inspectPgStatStatementsBoundary(client, { runtimeRole });
        if (
          checks.pgStatStatementsBoundary.classification !==
          'MANAGED_PROVIDER_CONSTRAINT'
        ) {
          findings.push({
            code: 'PGSTAT-BOUNDARY-UNSAFE',
            classification: checks.pgStatStatementsBoundary.classification,
            evidence: checks.pgStatStatementsBoundary.failures,
          });
        }
      } catch (error) {
        findings.push({
          code: 'PGSTAT-BOUNDARY-UNVERIFIED',
          classification: 'FAIL',
          evidence: [error instanceof Error ? error.message : String(error)],
        });
      }
    } else {
      checks.pgStatStatementsBoundary = {
        classification: 'NOT_AVAILABLE',
        provider: 'Neon',
      };
      warnings.push('pg_stat_statements não está habilitado neste banco.');
    }

    if (canAuditSensitiveRows && (await tableExists(client, 'signatures'))) {
      checks.signaturesSensitiveData = await fetchScalar(
        client,
        `
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (
              WHERE signature_data IS NOT NULL AND length(signature_data) > 0
            )::int AS inline_signature_data,
            COUNT(*) FILTER (
              WHERE signature_data_key IS NOT NULL AND signature_data_key <> ''
            )::int AS externalized_signature_data
          FROM signatures
        `,
      );

      if (
        Number(checks.signaturesSensitiveData.inline_signature_data || 0) > 0
      ) {
        warnings.push(
          'Assinaturas inline ainda existem; externalizar antes de bloquear DB-level.',
        );
      }
    } else if (await tableExists(client, 'signatures')) {
      checks.signaturesSensitiveData = {
        status: 'not_verified',
        scope: 'runtime_visible_rows',
      };
    }

    if (
      canAuditSensitiveRows &&
      (await tableExists(client, 'companies')) &&
      (await tableExists(client, 'tenant_document_policies'))
    ) {
      checks.tenantDocumentPolicyCoverage = await fetchScalar(
        client,
        `
          SELECT
            (SELECT COUNT(*)::int FROM companies) AS companies_total,
            (SELECT COUNT(DISTINCT company_id)::int FROM tenant_document_policies)
              AS companies_with_policy,
            (
              SELECT COUNT(*)::int
              FROM companies c
              WHERE NOT EXISTS (
                SELECT 1
                FROM tenant_document_policies p
                WHERE p.company_id = c.id
              )
            ) AS companies_without_policy
        `,
      );

      if (
        Number(
          checks.tenantDocumentPolicyCoverage.companies_without_policy || 0,
        ) > 0
      ) {
        warnings.push(
          'Existem empresas sem tenant_document_policies explicita; confirmar fallback ou backfill controlado.',
        );
      }
    } else if (
      (await tableExists(client, 'companies')) &&
      (await tableExists(client, 'tenant_document_policies'))
    ) {
      checks.tenantDocumentPolicyCoverage = {
        status: 'not_verified',
        scope: 'runtime_visible_rows',
      };
    }

    await client.query('ROLLBACK');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // noop
    }
    throw error;
  } finally {
    await client.end();
  }

  return {
    version: 1,
    type: 'database_security_posture_check',
    generatedAt: new Date().toISOString(),
    target: databaseConfig.target,
    status:
      findings.length > 0
        ? 'fail'
        : checks.globalRowAudit?.complete
          ? 'pass'
          : 'incomplete',
    findings,
    warnings,
    checks,
  };
}

function renderHumanReport(report) {
  const lines = [];
  lines.push(`# database_security_posture_check`);
  lines.push(`status: ${report.status}`);
  lines.push(`target: ${report.target}`);
  lines.push(`generated_at: ${report.generatedAt}`);
  lines.push('');
  lines.push('identity:');
  lines.push(
    `  database=${report.checks.identity?.database || 'unknown'} current_user=${report.checks.identity?.current_user || 'unknown'} session_user=${report.checks.identity?.session_user || 'unknown'}`,
  );
  lines.push('');
  lines.push('runtime_role:');
  lines.push(
    `  role=${report.checks.runtimeRole?.rolname || 'unknown'} super=${Boolean(report.checks.runtimeRole?.rolsuper)} bypassrls=${Boolean(report.checks.runtimeRole?.rolbypassrls)} createrole=${Boolean(report.checks.runtimeRole?.rolcreaterole)} createdb=${Boolean(report.checks.runtimeRole?.rolcreatedb)} replication=${Boolean(report.checks.runtimeRole?.rolreplication)}`,
  );
  lines.push('');
  lines.push('rls_company_id_tables:');
  for (const row of report.checks.rlsCoverageCompanyId || []) {
    lines.push(
      `  - public.${row.table_name}: rls_enabled=${Boolean(row.rls_enabled)} rls_forced=${Boolean(row.rls_forced)} tenant_policy=${Boolean(row.has_tenant_policy)}`,
    );
  }
  lines.push('');
  lines.push('extensions:');
  for (const extension of report.checks.extensions || []) {
    lines.push(`  - ${extension.extname}@${extension.extversion}`);
  }
  lines.push('');
  lines.push('runtime_role_table_grants:');
  for (const grant of report.checks.runtimeRoleTableGrants || []) {
    lines.push(
      `  - public.${grant.table_name}: ${grant.privilege_type} grantee=${grant.grantee}${grant.inherited_or_public ? ' inherited_or_public=true' : ''}`,
    );
  }
  lines.push('');
  if (report.checks.pgStatStatementsBoundary) {
    lines.push('pg_stat_statements_boundary:');
    lines.push(
      `  classification=${report.checks.pgStatStatementsBoundary.classification || 'unknown'} provider=${report.checks.pgStatStatementsBoundary.provider || 'unknown'} extension_owner=${report.checks.pgStatStatementsBoundary.extensionOwner || 'unknown'} pg_stat_statements_owner=${report.checks.pgStatStatementsBoundary.pgStatStatementsOwner || 'unknown'} pg_stat_statements_info_owner=${report.checks.pgStatStatementsBoundary.pgStatStatementsInfoOwner || 'unknown'} executor=${report.checks.pgStatStatementsBoundary.executorRole || 'unknown'} runtime_privileged_memberships=${(report.checks.pgStatStatementsBoundary.runtimePrivilegedMemberships || []).join(',') || 'none'}`,
    );
    lines.push('');
  }
  lines.push(`findings (${report.findings.length}):`);
  if (report.findings.length === 0) {
    lines.push('  - none');
  } else {
    for (const finding of report.findings) {
      lines.push(
        `  - ${typeof finding === 'string' ? finding : JSON.stringify(finding)}`,
      );
    }
  }
  lines.push('');
  lines.push(`warnings (${report.warnings.length}):`);
  if (report.warnings.length === 0) {
    lines.push('  - none');
  } else {
    for (const warning of report.warnings) {
      lines.push(`  - ${warning}`);
    }
  }
  return lines.join('\n');
}

async function main() {
  dotenv.config({ path: path.resolve(__dirname, '../.env') });
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });

  const args = parseCliArgs(process.argv.slice(2));
  const auditOptions = resolveSecurityPostureAuditOptions({
    strict: args.strict === true,
    ci: process.env.CI,
    githubActions: process.env.GITHUB_ACTIONS,
    repository: process.env.GITHUB_REPOSITORY,
    databaseUser: process.env.DATABASE_USER,
    requestedRuntimeRole: args['runtime-role'],
    auditAsAdminRequested: args['audit-as-admin'],
  });
  const report = await runCheck(auditOptions);
  const output = JSON.stringify(report, null, 2);

  if (args.json) {
    console.log(output);
  } else {
    console.log(renderHumanReport(report));
  }

  if (args.strict && shouldFailStrictPostureGate(report)) {
    process.exitCode = 1;
  }
}

function shouldFailStrictPostureGate(report) {
  return Array.isArray(report?.findings) && report.findings.length > 0;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = {
  RUNTIME_UPDATEABLE_SEQUENCES_QUERY,
  SECURITY_DEFINER_FUNCTIONS_QUERY,
  findRestrictiveOnlyTables,
  findUnscopedNullTenantPolicies,
  isSafeLocalCiAuditUrl,
  isTrustedGithubCiAuditContext,
  assertAdminAuditConnectionContext,
  findUnsafeSecurityDefinerFunctions,
  shouldFailStrictPostureGate,
  resolveTenantIsolationPolicyCoverage,
  resolveSecurityPostureAuditOptions,
  splitTopLevelOr,
};
