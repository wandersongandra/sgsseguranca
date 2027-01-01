const { Client } = require("/app/node_modules/pg");

const PG_STAT_STATEMENTS_RELATIONS =
  "public.pg_stat_statements, public.pg_stat_statements_info";

// Contrato explícito das tabelas que guardam prova. Se uma tabela nova entrar
// aqui, o CI exige que a migration também declare o conjunto mínimo de
// privilégios. A lista é intencionalmente pequena: tabelas transacionais não
// entram neste guard.
const EVIDENCE_TABLE_ALLOWED_PRIVILEGES = Object.freeze({
  pt_acessos: ['SELECT', 'INSERT'],
  apr_logs: ['SELECT', 'INSERT'],
  apr_approval_records: ['SELECT', 'INSERT'],
  dds_approval_records: ['SELECT', 'INSERT'],
  forensic_trail_events: ['SELECT', 'INSERT'],
  rdo_audit_events: ['SELECT', 'INSERT'],
  document_registry_versions: ['SELECT', 'INSERT'],
  pdf_integrity_records: ['SELECT', 'INSERT', 'UPDATE'],
  privacy_request_events: ['SELECT', 'INSERT'],
  risk_history: ['SELECT', 'INSERT'],
  user_consents: ['SELECT', 'INSERT'],
  signatures: ['SELECT', 'INSERT', 'UPDATE'],
  pt_prorrogacoes: ['SELECT', 'INSERT'],
  audit_logs: ['SELECT', 'INSERT'],
  document_registry: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  consent_versions: ['SELECT'],
});

const CHECKED_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'];

function readMigrationTarget() {
  const value = process.env.DATABASE_MIGRATION_URL;
  if (!value) throw new Error("DATABASE_MIGRATION_URL is required");

  const target = new URL(value);
  const expectedDatabase = process.env.DATABASE_NAME;
  if (target.protocol !== "postgres:" && target.protocol !== "postgresql:") {
    throw new Error("migration database protocol rejected");
  }
  if (
    target.hostname !== "postgres" ||
    !expectedDatabase ||
    decodeURIComponent(target.pathname.slice(1)) !== expectedDatabase ||
    decodeURIComponent(target.username) !== "sgs_migrator"
  ) {
    throw new Error("migration database target rejected");
  }

  return value;
}

// Os privilégios do runtime são definidos pelas migrations (152, 309, 379,
// 394, 398, 407, 430 e seguintes) e pelos default privileges criados no init
// do Postgres. Este passo roda depois de cada migration:run e não concede nada
// em tabelas, sequências ou funções: um GRANT em massa aqui desfaria as
// revogações de menor privilégio, como o ledger de migrations somente leitura,
// as tabelas append-only e as visões materializadas sem acesso do runtime.
// A única concessão é a do sgs_admin no gate de RLS, que nenhuma migration faz
// e que o CI também aplica depois da reconstrução. Fora isso, o passo só
// confere a postura e falha o deploy se ela tiver regredido.
async function verifyRuntimePrivileges() {
  const client = new Client({ connectionString: readMigrationTarget() });
  await client.connect();
  try {
    // Migration 0199 deliberately removes the extension. Recreate it only
    // after the complete migration chain and keep observability out of the
    // runtime role. This is intentionally done on the migration connection,
    // never from API or worker startup.
    await client.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
    await client.query(
      `REVOKE ALL PRIVILEGES ON TABLE ${PG_STAT_STATEMENTS_RELATIONS} FROM PUBLIC, sgs_app`,
    );
    await client.query(
      `GRANT SELECT ON TABLE ${PG_STAT_STATEMENTS_RELATIONS} TO sgs_admin`,
    );

    const { rows: observabilityRows } = await client.query(`
      SELECT EXISTS (
               SELECT 1
                 FROM pg_extension
                WHERE extname = 'pg_stat_statements'
             ) AS extension_exists,
             has_table_privilege('sgs_admin', 'public.pg_stat_statements', 'SELECT') AS admin_can_read,
             has_table_privilege('sgs_app', 'public.pg_stat_statements', 'SELECT') AS app_can_read
    `);
    const observability = observabilityRows[0];
    if (
      !observability?.extension_exists ||
      !observability.admin_can_read ||
      observability.app_can_read
    ) {
      throw new Error(
        "pg_stat_statements privilege boundary rejected: sgs_admin must read and sgs_app must not",
      );
    }

    await client.query("GRANT sgs_rls_bypass TO sgs_admin");

    const { rows } = await client.query(`
      SELECT role.rolsuper,
             role.rolbypassrls,
             pg_has_role('sgs_app', 'sgs_rls_bypass', 'MEMBER') AS bypass_member,
             has_schema_privilege('sgs_app', 'public', 'USAGE') AS schema_usage,
             has_table_privilege('sgs_app', 'public.companies', 'SELECT') AS reads_tables,
             (
               has_table_privilege('sgs_app', 'public.migrations', 'INSERT') OR
               has_table_privilege('sgs_app', 'public.migrations', 'UPDATE') OR
               has_table_privilege('sgs_app', 'public.migrations', 'DELETE') OR
               has_table_privilege('sgs_app', 'public.migrations', 'TRUNCATE')
             ) AS ledger_writable,
             (
               SELECT count(*)
                 FROM pg_catalog.pg_class relation
                 JOIN pg_catalog.pg_namespace namespace
                   ON namespace.oid = relation.relnamespace
                WHERE namespace.nspname = 'public'
                  AND relation.relkind = 'm'
                  AND has_table_privilege('sgs_app', relation.oid, 'SELECT')
             ) AS readable_materialized_views
        FROM pg_roles role
       WHERE role.rolname = 'sgs_app'
    `);

    const failures = [];
    if (rows.length !== 1) {
      failures.push("runtime role missing");
    } else {
      const posture = rows[0];
      if (posture.rolsuper) failures.push("runtime role is superuser");
      if (posture.rolbypassrls) failures.push("runtime role bypasses RLS");
      if (posture.bypass_member) {
        failures.push("runtime role is a member of sgs_rls_bypass");
      }
      if (!posture.schema_usage) {
        failures.push("runtime role lacks USAGE on public");
      }
      if (!posture.reads_tables) {
        failures.push("runtime role lacks base table grants");
      }
      if (posture.ledger_writable) {
        failures.push("runtime role can write the migration ledger");
      }
      if (Number(posture.readable_materialized_views) > 0) {
        failures.push("runtime role can read materialized views");
      }
    }

    for (const [tableName, allowedPrivileges] of Object.entries(
      EVIDENCE_TABLE_ALLOWED_PRIVILEGES,
    )) {
      const relation = `public.${tableName}`;
      const relationResult = await client.query(
        'SELECT to_regclass($1) AS relation',
        [relation],
      );
      if (!relationResult.rows[0]?.relation) {
        failures.push(`evidence table missing: ${tableName}`);
        continue;
      }

      const privilegeResult = await client.query(
        `SELECT ${CHECKED_PRIVILEGES.map(
          (privilege) =>
            `has_table_privilege('sgs_app', $1, '${privilege}') AS ${privilege.toLowerCase()}`,
        ).join(', ')}`,
        [relation],
      );
      const privileges = privilegeResult.rows[0];
      const unexpected = CHECKED_PRIVILEGES.filter(
        (privilege) =>
          privileges[privilege.toLowerCase()] &&
          !allowedPrivileges.includes(privilege),
      );
      if (unexpected.length > 0) {
        failures.push(
          `evidence table ${tableName} has unexpected runtime privileges: ${unexpected.join(', ')}`,
        );
      }
    }

    if (failures.length > 0) {
      throw new Error(
        `runtime database role posture rejected: ${failures.join("; ")}`,
      );
    }
  } finally {
    await client.end();
  }
}

verifyRuntimePrivileges().catch((error) => {
  console.error(
    `[sgs-postgres] runtime privileges check failed: ${error.message}`,
  );
  process.exitCode = 1;
});
