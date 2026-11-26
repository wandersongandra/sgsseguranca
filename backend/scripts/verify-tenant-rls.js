const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { connectRuntimePgClient } = require('./lib/pg-runtime-client');
const {
  inspectPgStatStatementsBoundary,
} = require('./lib/pg-stat-statements-boundary');
const { isRoleGatedSuperAdminSource } = require('./lib/rls-role-gate');

const TENANT_COLUMNS = [
  'company_id',
  'companyId',
  'created_company_id',
  'empresa_id',
  'tenant_id',
  'tenantId',
  'tenant_uuid',
];
const IGNORED_TABLES = new Set(['migrations', 'typeorm_metadata']);
const UNPROTECTED_OBSERVABILITY_OBJECTS = [
  'pg_stat_statements',
  'pg_stat_statements_info',
];

function parseCliArgs(argv) {
  const options = {};
  for (const token of argv) {
    if (!token.startsWith('--')) continue;
    const arg = token.slice(2);
    if (!arg) continue;
    const equalIndex = arg.indexOf('=');
    if (equalIndex === -1) {
      options[arg] = true;
      continue;
    }
    const key = arg.slice(0, equalIndex);
    const value = arg.slice(equalIndex + 1);
    options[key] = value;
  }
  return options;
}

function toList(value) {
  if (typeof value !== 'string' || !value.trim()) return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizePolicyFragment(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function parseArrayLike(input) {
  if (Array.isArray(input)) {
    return input.map((value) => String(value || '').trim()).filter(Boolean);
  }

  if (typeof input !== 'string') {
    return [];
  }

  const raw = input.trim();
  if (!raw) return [];

  if (raw.startsWith('{') && raw.endsWith('}')) {
    const body = raw.slice(1, -1);
    if (!body) return [];
    const values = [];
    let current = '';
    let inQuotes = false;
    for (let index = 0; index < body.length; index += 1) {
      const char = body[index];
      if (char === '"') {
        if (inQuotes && body[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          inQuotes = !inQuotes;
        }
        continue;
      }
      if (char === ',' && !inQuotes) {
        const value = current.trim();
        if (value) values.push(value);
        current = '';
        continue;
      }
      current += char;
    }
    const tail = current.trim();
    if (tail) values.push(tail);
    return values;
  }

  return [raw];
}

function hasTenantCondition(policyText, tenantColumns) {
  const normalized = normalizePolicyFragment(policyText);

  return tenantColumns.some((column) => {
    const normalizedColumn = String(column || '')
      .replace(/"/g, '')
      .toLowerCase();
    const identifierVariants = [
      normalizedColumn,
      `"${normalizedColumn}"`,
      `(${normalizedColumn})`,
      `("${normalizedColumn}")`,
    ];
    const patterns = identifierVariants.flatMap((identifier) => [
      `${identifier} = current_company()`,
      `${identifier}=current_company()`,
      `${identifier} = current_company()::text`,
      `${identifier}=current_company()::text`,
      `${identifier}::text = current_company()::text`,
      `${identifier}::text=current_company()::text`,
      `${identifier}::text = (current_company())::text`,
      `${identifier}::text=(current_company())::text`,
    ]);
    const allPatterns = [
      ...patterns,
      ...identifierVariants.flatMap((identifier) => [
        `(${identifier})::text = current_company()::text`,
        `(${identifier})::text=current_company()::text`,
        `(${identifier})::text = (current_company())::text`,
        `(${identifier})::text=(current_company())::text`,
      ]),
    ];
    return allPatterns.some((pattern) => normalized.includes(pattern));
  });
}

function hasSuperAdminCondition(policyText) {
  const normalized = normalizePolicyFragment(policyText);
  return /\bis_super_admin\s*\(\s*\)\s*(?:=\s*true|is\s+true)?/.test(
    normalized,
  );
}

function isSafePolicyExpression(policyText, tenantColumns) {
  const normalized = normalizePolicyFragment(policyText);
  if (normalized.includes("current_setting('app.is_super_admin'")) {
    return false;
  }
  return hasTenantCondition(policyText, tenantColumns) ||
    hasSuperAdminCondition(policyText);
}

function hasCompletePolicyCoverage(policyCoverage) {
  return (
    Array.isArray(policyCoverage) &&
    policyCoverage.length > 0 &&
    policyCoverage.every((coverage) => coverage.hasCoverage)
  );
}

function getPolicyCommandCoverage(
  policies,
  tenantColumns,
  expectedCommands = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
) {
  const runtimePolicies = Array.isArray(policies)
    ? policies.filter((policy) => policy.applies_to_current_user !== false)
    : [];

  return expectedCommands.map((command) => {
    const applicablePolicies = runtimePolicies.filter((policy) => {
      const policyCommand = String(policy.cmd || '')
        .trim()
        .toUpperCase();
      return policyCommand === command || policyCommand === 'ALL';
    });
    const permissivePolicies = applicablePolicies.filter(
      (policy) => String(policy.permissive || 'PERMISSIVE').toUpperCase() === 'PERMISSIVE',
    );
    const hasSafePermissiveCoverage =
      permissivePolicies.length > 0 &&
      permissivePolicies.every((policy) => {
        const usingSafe =
          command === 'INSERT' ||
          isSafePolicyExpression(policy.qual, tenantColumns);
        const checkSafe =
          command === 'SELECT' ||
          command === 'DELETE' ||
          isSafePolicyExpression(policy.with_check, tenantColumns);
        return usingSafe && checkSafe;
      });

    return {
      command,
      hasCoverage: hasSafePermissiveCoverage,
      permissivePolicyCount: permissivePolicies.length,
    };
  });
}

function getUnprotectedRuntimeObjectIssues(row) {
  if (!row.runtime_can_select) return [];

  const issues = [];
  const objectName = String(row.object_name || '');
  const tenantColumns = parseArrayLike(row.tenant_columns);
  if (
    UNPROTECTED_OBSERVABILITY_OBJECTS.includes(objectName) &&
    row.pg_stat_statements_classification !== 'MANAGED_PROVIDER_CONSTRAINT'
  ) {
    issues.push('Role runtime pode consultar view de observabilidade sem RLS');
  }
  if (row.object_kind === 'materialized_view' && tenantColumns.length > 0) {
    issues.push(
      'Role runtime pode consultar materialized view tenant-scoped sem RLS',
    );
  }
  if (
    row.object_kind === 'view' &&
    tenantColumns.length > 0 &&
    !row.security_invoker
  ) {
    issues.push(
      'Role runtime pode consultar view tenant-scoped com privilégios do owner',
    );
  }
  return issues;
}

function createTimestampLabel(date) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function ensureParentDir(filePath) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
}

async function verifyTenantRls(options = {}) {
  const schema = options.schema || 'public';
  const requestedTables = Array.isArray(options.tables) ? options.tables : [];
  const includeOnlyRequested = requestedTables.length > 0;

  const report = {
    version: 1,
    type: 'tenant_rls_verification',
    startedAt: new Date().toISOString(),
    completedAt: null,
    schema,
    requestedTables,
    checkedTablesCount: 0,
    failuresCount: 0,
    status: 'failed',
    warnings: [],
    failures: [],
  };

  let runtimeConnection = null;
  let client = options.client || null;
  let ownsClient = false;

  try {
    if (!client) {
      runtimeConnection = await connectRuntimePgClient();
      client = runtimeConnection.client;
      ownsClient = true;
      report.warnings.push(...runtimeConnection.warnings);
      if (runtimeConnection.usedInsecureFallback) {
        report.warnings.push(
          'Conexão executada com fallback TLS (rejectUnauthorized=false).',
        );
      }
    }

    const superAdminFunction = await client.query(`
      SELECT p.prosrc AS source
      FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.is_super_admin()')
    `);
    if (!isRoleGatedSuperAdminSource(superAdminFunction.rows[0]?.source)) {
      report.failures.push({
        schema: 'public',
        tableName: 'is_super_admin()',
        objectKind: 'function',
        tenantColumns: [],
        issues: ['Função ausente ou sem role gate antes do GUC administrativo'],
        policies: [],
      });
    }

    const tenantColumnsResult = await client.query(
      `
      SELECT
        c.table_name,
        array_agg(c.column_name ORDER BY c.ordinal_position) AS tenant_columns
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema
       AND t.table_name = c.table_name
      WHERE c.table_schema = $1
        AND t.table_type = 'BASE TABLE'
        AND c.column_name = ANY($2::text[])
      GROUP BY c.table_name
      ORDER BY c.table_name
      `,
      [schema, TENANT_COLUMNS],
    );

    const rows = includeOnlyRequested
      ? tenantColumnsResult.rows.filter((row) =>
          requestedTables.includes(row.table_name),
        )
      : tenantColumnsResult.rows;

    if (includeOnlyRequested) {
      const existingTablesResult = await client.query(
        `
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = $1
          AND table_type = 'BASE TABLE'
          AND table_name = ANY($2::text[])
        `,
        [schema, requestedTables],
      );
      const existingTables = new Set(
        existingTablesResult.rows.map((table) => table.table_name),
      );
      const missingTables = requestedTables.filter(
        (tableName) => !existingTables.has(tableName),
      );
      for (const tableName of missingTables) {
        report.failures.push({
          schema,
          tableName,
          tenantColumns: [],
          issues: ['Tabela solicitada não existe'],
          policies: [],
        });
      }
      const discovered = new Set(rows.map((row) => row.table_name));
      const existingWithoutTenantColumn = requestedTables.filter(
        (tableName) => existingTables.has(tableName) && !discovered.has(tableName),
      );
      if (existingWithoutTenantColumn.length > 0) {
        report.warnings.push(
          `Tabelas solicitadas sem coluna tenant no schema ${schema}: ${existingWithoutTenantColumn.join(', ')}`,
        );
      }
    }

    for (const row of rows) {
      const tableName = row.table_name;
      if (IGNORED_TABLES.has(tableName)) continue;

      const tenantColumns = parseArrayLike(row.tenant_columns);

      const rlsResult = await client.query(
        `
        SELECT
          c.relrowsecurity,
          c.relforcerowsecurity,
          has_table_privilege(current_user, c.oid, 'SELECT')
            OR has_any_column_privilege(current_user, c.oid, 'SELECT') AS runtime_can_select,
          has_table_privilege(current_user, c.oid, 'INSERT')
            OR has_any_column_privilege(current_user, c.oid, 'INSERT') AS runtime_can_insert,
          has_table_privilege(current_user, c.oid, 'UPDATE')
            OR has_any_column_privilege(current_user, c.oid, 'UPDATE') AS runtime_can_update,
          has_table_privilege(current_user, c.oid, 'DELETE') AS runtime_can_delete
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1
          AND c.relname = $2
        `,
        [schema, tableName],
      );

      const policiesResult = await client.query(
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
              WHERE pg_has_role(current_user, assigned.role_name, 'USAGE')
            )
          END AS applies_to_current_user
        FROM pg_policies p
        WHERE p.schemaname = $1
          AND p.tablename = $2
        `,
        [schema, tableName],
      );

      const issues = [];
      const rls = rlsResult.rows[0];
      const requiredCommands = [
        rls?.runtime_can_select && 'SELECT',
        rls?.runtime_can_insert && 'INSERT',
        rls?.runtime_can_update && 'UPDATE',
        rls?.runtime_can_delete && 'DELETE',
      ].filter(Boolean);

      if (!rls?.relrowsecurity) {
        issues.push('RLS desabilitada');
      }
      if (!rls?.relforcerowsecurity) {
        issues.push('FORCE ROW LEVEL SECURITY ausente');
      }
      if (policiesResult.rows.length === 0 && requiredCommands.length > 0) {
        issues.push('Nenhuma policy encontrada');
      } else if (requiredCommands.length > 0) {
        const policyCommandCoverage = getPolicyCommandCoverage(
          policiesResult.rows,
          tenantColumns,
          requiredCommands,
        );

        if (!hasCompletePolicyCoverage(policyCommandCoverage)) {
          issues.push(
            'Cobertura RLS tenant-aware incompleta para SELECT, INSERT, UPDATE e DELETE',
          );
        }
      }

      if (issues.length > 0) {
        report.failures.push({
          schema,
          tableName,
          tenantColumns,
          issues,
          policies: policiesResult.rows.map((policy) => ({
            policyname: policy.policyname,
            cmd: policy.cmd,
            permissive: policy.permissive,
            roles: policy.roles,
            applies_to_current_user: policy.applies_to_current_user,
          })),
          policyCommandCoverage: getPolicyCommandCoverage(
            policiesResult.rows,
            tenantColumns,
            requiredCommands,
          ),
        });
      }
    }

    const extensionResult = await client.query(
      `SELECT EXISTS (
        SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'
      ) AS enabled`,
    );
    if (extensionResult.rows[0]?.enabled) {
      try {
        report.pgStatStatementsBoundary =
          await inspectPgStatStatementsBoundary(client);
        if (
          report.pgStatStatementsBoundary.classification !==
          'MANAGED_PROVIDER_CONSTRAINT'
        ) {
          report.failures.push({
            schema,
            tableName: 'pg_stat_statements',
            objectKind: 'provider_observability',
            classification: report.pgStatStatementsBoundary.classification,
            issues: report.pgStatStatementsBoundary.failures,
            policies: [],
          });
        }
      } catch (error) {
        report.failures.push({
          schema,
          tableName: 'pg_stat_statements',
          objectKind: 'provider_observability',
          classification: 'FAIL',
          issues: [error instanceof Error ? error.message : String(error)],
          policies: [],
        });
      }
    } else {
      report.pgStatStatementsBoundary = { classification: 'NOT_AVAILABLE' };
    }

    const unprotectedRuntimeObjectsResult = await client.query(
      `
      WITH tenant_columns AS (
        SELECT
          c.oid,
          array_agg(a.attname ORDER BY a.attnum) AS tenant_columns
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE n.nspname = $1
          AND c.relkind IN ('m', 'v')
          AND a.attnum > 0
          AND NOT a.attisdropped
          AND a.attname = ANY($2::text[])
        GROUP BY c.oid
      )
      SELECT
        c.relname AS object_name,
        CASE c.relkind
          WHEN 'm' THEN 'materialized_view'
          WHEN 'v' THEN 'view'
          ELSE c.relkind::text
        END AS object_kind,
        COALESCE(tc.tenant_columns, ARRAY[]::name[]) AS tenant_columns,
        COALESCE(c.reloptions, ARRAY[]::text[]) @> ARRAY['security_invoker=true']::text[] AS security_invoker,
        has_table_privilege(current_user, c.oid, 'SELECT') AS runtime_can_select
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN tenant_columns tc ON tc.oid = c.oid
      WHERE n.nspname = $1
        AND c.relkind IN ('m', 'v')
        AND (
          c.relname = ANY($3::text[])
          OR tc.tenant_columns IS NOT NULL
        )
      ORDER BY c.relname
      `,
      [schema, TENANT_COLUMNS, UNPROTECTED_OBSERVABILITY_OBJECTS],
    );

    for (const row of unprotectedRuntimeObjectsResult.rows) {
      const tenantColumns = parseArrayLike(row.tenant_columns);
      const issues = getUnprotectedRuntimeObjectIssues({
        ...row,
        pg_stat_statements_classification:
          report.pgStatStatementsBoundary?.classification,
      });

      if (issues.length === 0) continue;

      report.failures.push({
        schema,
        tableName: objectName,
        objectKind: row.object_kind,
        tenantColumns,
        issues,
        policies: [],
      });
    }

    report.checkedTablesCount = rows.length;
    report.failuresCount = report.failures.length;
    report.status =
      report.failures.length > 0
        ? 'fail'
        : report.checkedTablesCount === 0
          ? 'incomplete'
          : 'pass';
  } finally {
    report.completedAt = new Date().toISOString();
    if (ownsClient && client) {
      try {
        await client.end();
      } catch {
        // noop
      }
    }
  }

  return report;
}

async function main() {
  dotenv.config({ path: path.resolve(__dirname, '../.env') });
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });

  const args = parseCliArgs(process.argv.slice(2));
  const schema = typeof args.schema === 'string' ? args.schema : 'public';
  const tables = toList(args.tables);
  const outputJson = args.json === true;
  const outputDir = path.resolve(
    process.cwd(),
    typeof args['output-dir'] === 'string'
      ? args['output-dir']
      : path.join('output', 'security', 'rls'),
  );
  const reportFile =
    typeof args['report-file'] === 'string'
      ? path.resolve(process.cwd(), args['report-file'])
      : path.resolve(
          outputDir,
          `verify-tenant-rls-${schema}-${createTimestampLabel(new Date())}.json`,
        );

  let report;
  try {
    report = await verifyTenantRls({
      schema,
      tables,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[verify:rls] Falha inesperada: ${message}`);
    process.exit(1);
  }

  ensureParentDir(reportFile);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2), 'utf8');

  if (outputJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `[verify:rls] schema=${schema} status=${report.status} checked=${report.checkedTablesCount} failures=${report.failuresCount}`,
    );
    if (report.warnings.length > 0) {
      for (const warning of report.warnings) {
        console.log(`[verify:rls] warning: ${warning}`);
      }
    }
    if (report.failures.length > 0) {
      console.error('[verify:rls] Inconsistências encontradas:');
      for (const failure of report.failures) {
        console.error(
          ` - ${failure.schema}.${failure.tableName} [${failure.tenantColumns.join(', ')}]: ${failure.issues.join('; ')}`,
        );
      }
    }
    console.log(`REPORT_FILE=${reportFile}`);
  }

  if (report.status !== 'pass') {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  getPolicyCommandCoverage,
  hasCompletePolicyCoverage,
  getUnprotectedRuntimeObjectIssues,
  isRoleGatedSuperAdminSource,
  verifyTenantRls,
};
