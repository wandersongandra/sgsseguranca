import { createHash } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Client } from 'pg';
import { resolveDbSslOptions } from '../../src/shared/database/db-ssl.util';
import { DISASTER_RECOVERY_DEFAULT_STORAGE_BACKUP_PREFIX } from '../../src/modules/disaster-recovery/disaster-recovery.constants';
import {
  buildBackupArtifactName,
  resolveDisasterRecoveryEnvironment,
} from '../../src/modules/disaster-recovery/disaster-recovery.util';
import {
  buildPgDumpArgs,
  resolveBackupSchemas,
  checkCommandAvailable,
  getStringArg,
  runCommand,
  sanitizeOperatorPath,
  type CliArgs,
} from './common';
import {
  createPrimaryManifestStore,
  createReplicaManifestStore,
  ManifestObjectStore,
} from './manifest-storage';

export type BackupRoleConfig = {
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
  ssl: false | { rejectUnauthorized: boolean; ca?: string };
};

type BackupRoleClient = {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string): Promise<{ rows: Array<Record<string, unknown>> }>;
};

// Com --schema, o pg_dump não leva as extensões, e o restore para na primeira
// coluna com DEFAULT uuid_generate_v4(). Lista as instaladas nos schemas do
// backup para o dump criar cada uma logo depois do próprio schema.
export async function listSchemaExtensions(
  client: BackupRoleClient,
  schemas: string[],
): Promise<string[]> {
  const result = await client.query(`
    SELECT e.extname, n.nspname
      FROM pg_catalog.pg_extension e
      JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
  `);
  return result.rows
    .filter((row) => schemas.includes(String(row.nspname)))
    .map((row) => String(row.extname))
    .filter((name) => /^[A-Za-z0-9_-]+$/.test(name))
    .sort();
}

// O libpq não usa os CAs do Node. Com verify-full e sem raiz configurada, ele
// procura ~/.postgresql/root.crt e o pg_dump falha mesmo com o preflight (feito
// pelo driver do Node) passando. Usa a CA informada em DATABASE_SSL_CA, se
// houver, ou o repositório de CAs do sistema (sslrootcert=system, PostgreSQL
// 16+), que já confia no certificado do Neon.
export function pgDumpSslEnv(
  ssl: BackupRoleConfig['ssl'],
  caFilePath?: string,
): { PGSSLMODE: string; PGSSLROOTCERT?: string } {
  if (!ssl) return { PGSSLMODE: 'disable' };
  return { PGSSLMODE: 'verify-full', PGSSLROOTCERT: caFilePath ?? 'system' };
}

async function queryBackupPreflight(
  client: BackupRoleClient,
  sql: string,
  phase: 'identity' | 'policies',
): Promise<{ rows: Array<Record<string, unknown>> }> {
  try {
    return await client.query(sql);
  } catch (error) {
    const code =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string' &&
      /^[0-9A-Z]{5}$/.test(error.code)
        ? `:postgres_${error.code.toLowerCase()}`
        : '';
    throw new Error(`backup_preflight_query_failed:${phase}${code}`);
  }
}

type Store = Pick<
  ManifestObjectStore,
  'ensureBucket' | 'put' | 'putFile' | 'get' | 'getToFile' | 'destroy'
>;

type BackupManifest = {
  version: 1;
  type: 'database_backup';
  backupName: string;
  environment: string;
  status: 'success';
  startedAt: string;
  completedAt: string;
  commit: string;
  artifact: {
    sha256: string;
    sizeBytes: number;
    format: 'pg_dump_plain_inserts';
  };
  verification: {
    primarySha256Matches: true;
    replicaSha256Matches: true;
  };
};

export type ManifestBackupSummary = {
  backupName: string;
  status: 'success';
  sha256: string;
  sizeBytes: number;
  completedAt: string;
  commit: string;
  primarySha256Matches: true;
  replicaSha256Matches: true;
};

export type ManifestBackupDependencies = {
  createClient(config: BackupRoleConfig): BackupRoleClient;
  createPrimaryStore(env: NodeJS.ProcessEnv): Store;
  createReplicaStore(env: NodeJS.ProcessEnv): Store;
  commandAvailable(command: string): boolean;
  runDump(input: { args: string[]; env: NodeJS.ProcessEnv }): Promise<void>;
  now(): Date;
  tempRoot: string;
};

const sha256Pattern = /^[a-f0-9]{64}$/;

function requiredEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing required setting: ${name}`);
  return value;
}

function decodeUrlPart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error('Backup database URL is invalid.');
  }
}

export function resolveBackupRoleConfig(
  env: NodeJS.ProcessEnv = process.env,
): BackupRoleConfig {
  const rawUrl = requiredEnv(env, 'DR_BACKUP_DATABASE_URL');
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Backup database URL is invalid.');
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('Backup database URL must use PostgreSQL.');
  }

  const username = decodeUrlPart(parsed.username);
  const database = decodeUrlPart(parsed.pathname.replace(/^\//, ''));
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(host);
  if (username !== 'sgs_backup' || !parsed.hostname || !database) {
    throw new Error('Backup database URL must target the sgs_backup role.');
  }

  const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
  const sslEnabled =
    /^true$/i.test(env.DATABASE_SSL || '') ||
    ['require', 'verify-ca', 'verify-full'].includes(sslMode || '');
  if (!isLoopback && (!sslEnabled || !decodeUrlPart(parsed.password))) {
    throw new Error('Backup database connection requires credentials and TLS.');
  }
  const ssl = resolveDbSslOptions({
    isProduction: env.NODE_ENV === 'production' || !isLoopback,
    sslEnabled,
    sslCA: env.DATABASE_SSL_CA,
    allowInsecure: /^true$/i.test(env.DATABASE_SSL_ALLOW_INSECURE || ''),
  });

  return {
    host,
    port: parsed.port ? Number(parsed.port) : 5432,
    username,
    password: decodeUrlPart(parsed.password),
    database,
    ssl,
  };
}

function createDatabaseClient(config: BackupRoleConfig): Client {
  return new Client({
    host: config.host,
    port: config.port,
    user: config.username,
    password: config.password,
    database: config.database,
    ssl: config.ssl,
    connectionTimeoutMillis: 10_000,
    application_name: 'sgs-dr-backup-manifest',
  });
}

export async function assertBackupRolePreflight(
  client: BackupRoleClient,
): Promise<void> {
  const [identity] = (
    await queryBackupPreflight(
      client,
      `
      SELECT current_user AS role_name,
             r.rolcanlogin,
             r.rolinherit,
             r.rolsuper,
             r.rolcreatedb,
             r.rolcreaterole,
             r.rolreplication,
             r.rolbypassrls,
             current_setting('app.is_super_admin', true) AS super_admin_context,
             EXISTS (
               SELECT 1 FROM pg_catalog.pg_auth_members m
                WHERE m.roleid = r.oid OR m.member = r.oid
             ) AS has_role_membership,
             has_database_privilege(current_user, current_database(), 'CREATE')
               AS can_create_schemas,
             EXISTS (
               SELECT 1
                 FROM pg_catalog.pg_class c
                 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
                  AND n.nspname <> 'information_schema'
                  AND n.nspname !~ '^pg_'
                  AND (
                    has_table_privilege(current_user, c.oid, 'INSERT') OR
                    has_table_privilege(current_user, c.oid, 'UPDATE') OR
                    has_table_privilege(current_user, c.oid, 'DELETE') OR
                    has_table_privilege(current_user, c.oid, 'TRUNCATE') OR
                    has_table_privilege(current_user, c.oid, 'REFERENCES') OR
                    has_table_privilege(current_user, c.oid, 'TRIGGER')
                  )
             ) AS can_write_tables,
             EXISTS (
               SELECT 1
                 FROM pg_catalog.pg_class c
                 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                WHERE c.relkind = 'S'
                  AND n.nspname <> 'information_schema'
                  AND n.nspname !~ '^pg_'
                  AND (
                    has_sequence_privilege(current_user, c.oid, 'USAGE') OR
                    has_sequence_privilege(current_user, c.oid, 'UPDATE')
                  )
             ) AS can_write_sequences,
             EXISTS (
               SELECT 1
                 FROM pg_catalog.pg_proc p
                 JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                WHERE p.prosecdef
                  AND n.nspname <> 'information_schema'
                  AND n.nspname !~ '^pg_'
                  AND has_function_privilege(current_user, p.oid, 'EXECUTE')
             ) AS can_execute_security_definer
        FROM pg_catalog.pg_roles r
       WHERE r.rolname = current_user
      `,
      'identity',
    )
  ).rows;

  let roleInvalidReason: string | undefined;
  if (!identity) {
    roleInvalidReason = 'identity_missing';
  } else if (identity.role_name !== 'sgs_backup') {
    roleInvalidReason = 'role_name';
  } else if (identity.rolcanlogin !== true) {
    roleInvalidReason = 'login';
  } else if (identity.rolinherit !== false) {
    roleInvalidReason = 'inherit';
  } else if (
    identity.rolsuper === true ||
    identity.rolcreatedb === true ||
    identity.rolcreaterole === true ||
    identity.rolreplication === true ||
    identity.rolbypassrls === true
  ) {
    roleInvalidReason = 'elevated_attributes';
  } else if (identity.super_admin_context === 'true') {
    roleInvalidReason = 'super_admin_context';
  } else if (identity.has_role_membership === true) {
    roleInvalidReason = 'role_membership';
  } else if (identity.can_create_schemas === true) {
    roleInvalidReason = 'database_create';
  } else if (identity.can_write_tables === true) {
    roleInvalidReason = 'table_write';
  } else if (identity.can_write_sequences === true) {
    roleInvalidReason = 'sequence_write';
  } else if (identity.can_execute_security_definer === true) {
    roleInvalidReason = 'security_definer_execute';
  }
  if (roleInvalidReason) {
    throw new Error(`backup_role_invalid:${roleInvalidReason}`);
  }

  const missingPolicies = (
    await queryBackupPreflight(
      client,
      `
      SELECT format('%I.%I', n.nspname, c.relname) AS table_name
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p')
         AND c.relrowsecurity
         AND n.nspname <> 'information_schema'
         AND n.nspname !~ '^pg_'
         AND (
           NOT has_table_privilege(current_user, c.oid, 'SELECT') OR
           NOT EXISTS (
             SELECT 1
               FROM pg_catalog.pg_policy p
              WHERE p.polrelid = c.oid
                AND p.polcmd = 'r'
                AND p.polpermissive
                AND (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user) = ANY(p.polroles)
                AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) IN ('true', '(true)')
           ) OR EXISTS (
             SELECT 1
               FROM pg_catalog.pg_policy p
              WHERE p.polrelid = c.oid
                AND NOT p.polpermissive
                AND p.polcmd IN ('r', '*')
                AND (
                  0 = ANY(p.polroles) OR
                  (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user) = ANY(p.polroles)
                )
                AND COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), 'true') NOT IN ('true', '(true)')
                AND COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), 'true') !~* 'current_user[[:space:]]*=[[:space:]]*''sgs_backup'''
           )
         )
       ORDER BY n.nspname, c.relname
      `,
      'policies',
    )
  ).rows;

  if (missingPolicies.length > 0) {
    const tableNames = missingPolicies
      .map((row) => String(row.table_name))
      .join(', ');
    throw new Error(`rls_policy_missing:${tableNames}`);
  }
}

function backupObjectRoot(
  prefix: string,
  environment: string,
  backupName: string,
): string {
  const normalizedPrefix = prefix.trim().replace(/^\/+|\/+$/g, '');
  if (
    !/^[A-Za-z0-9._/-]+$/.test(normalizedPrefix) ||
    normalizedPrefix.includes('..') ||
    !/^[A-Za-z0-9_-]{1,40}$/.test(environment) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(backupName) ||
    backupName.includes('..')
  ) {
    throw new Error('Backup storage prefix is invalid.');
  }
  return `${normalizedPrefix}/${environment}/database/${backupName}`;
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  const stream = (await import('fs')).createReadStream(filePath);
  for await (const chunk of stream) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

function safeCommit(env: NodeJS.ProcessEnv): string {
  const candidate = env.GITHUB_SHA || env.GITHUB_RUN_ID || 'local';
  return /^[a-zA-Z0-9._-]{1,80}$/.test(candidate) ? candidate : 'unknown';
}

function appendSafeSummary(
  summaryPath: string | undefined,
  summary: ManifestBackupSummary,
): Promise<void> {
  if (!summaryPath) return Promise.resolve();
  const body = [
    '### DR backup manifest',
    '',
    `- Status: \`${summary.status}\``,
    `- Backup: \`${summary.backupName}\``,
    `- SHA-256: \`${summary.sha256}\``,
    `- Size: ${summary.sizeBytes} bytes`,
    `- Completed: ${summary.completedAt}`,
    `- Commit: \`${summary.commit}\``,
    `- Primary checksum: \`${summary.primarySha256Matches ? 'verified' : 'failed'}\``,
    `- Replica checksum: \`${summary.replicaSha256Matches ? 'verified' : 'failed'}\``,
    '',
  ].join('\n');
  return fs.appendFile(summaryPath, body, 'utf8');
}

const defaultDependencies: ManifestBackupDependencies = {
  createClient: createDatabaseClient,
  createPrimaryStore: (env) => createPrimaryManifestStore(env),
  createReplicaStore: (env) => createReplicaManifestStore(env),
  commandAvailable: checkCommandAvailable,
  runDump: ({ args, env }) =>
    runCommand({ command: 'pg_dump', args, env, cwd: process.cwd() }),
  now: () => new Date(),
  tempRoot: os.tmpdir(),
};

export async function runManifestBackup(
  args: CliArgs,
  env: NodeJS.ProcessEnv = process.env,
  dependencies: ManifestBackupDependencies = defaultDependencies,
): Promise<ManifestBackupSummary> {
  if (!dependencies.commandAvailable('pg_dump')) {
    throw new Error('pg_dump_unavailable');
  }

  const databaseConfig = resolveBackupRoleConfig(env);
  const startedAt = dependencies.now();
  const environment = resolveDisasterRecoveryEnvironment(
    getStringArg(args, 'environment') || env.DR_ENVIRONMENT_NAME,
    env.NODE_ENV,
  );
  const backupName = buildBackupArtifactName({
    environment,
    label: getStringArg(args, 'label'),
    timestamp: startedAt.toISOString().replace(/[:.]/g, '-'),
  });
  const prefix =
    env.DR_STORAGE_BACKUP_PREFIX ||
    DISASTER_RECOVERY_DEFAULT_STORAGE_BACKUP_PREFIX;
  const root = backupObjectRoot(prefix, environment, backupName);
  const dumpKey = `${root}/${backupName}.sql`;
  const manifestKey = `${root}/manifest.json`;
  const tempDir = await fs.mkdtemp(
    path.join(sanitizeOperatorPath(dependencies.tempRoot), 'sgs-dr-backup-'),
  );
  const dumpPath = path.join(tempDir, 'database.sql');
  const primaryDownloadPath = path.join(tempDir, 'primary-verified.sql');
  const replicaDownloadPath = path.join(tempDir, 'replica-verified.sql');

  let client: BackupRoleClient | undefined;
  let primary: Store | undefined;
  let replica: Store | undefined;
  try {
    client = dependencies.createClient(databaseConfig);
    primary = dependencies.createPrimaryStore(env);
    replica = dependencies.createReplicaStore(env);
    await client.connect();
    await assertBackupRolePreflight(client);
    const extensions = await listSchemaExtensions(
      client,
      resolveBackupSchemas(env),
    );
    await primary.ensureBucket();
    await replica.ensureBucket();

    const dump = buildPgDumpArgs(
      {
        host: databaseConfig.host,
        port: databaseConfig.port,
        username: databaseConfig.username,
        password: databaseConfig.password,
        database: databaseConfig.database,
        target: 'sgs_backup',
      },
      dumpPath,
      { superAdminContext: false, rowSecuritySafeOutput: true, extensions },
    );
    delete dump.env.PGOPTIONS;
    let caFilePath: string | undefined;
    if (databaseConfig.ssl && databaseConfig.ssl.ca) {
      caFilePath = path.join(tempDir, 'database-root-ca.pem');
      await fs.writeFile(caFilePath, databaseConfig.ssl.ca, { mode: 0o600 });
    }
    Object.assign(dump.env, pgDumpSslEnv(databaseConfig.ssl, caFilePath));
    await dependencies.runDump(dump);

    const fileStats = await fs.stat(dumpPath);
    const sha256 = await hashFile(dumpPath);
    if (!sha256Pattern.test(sha256) || fileStats.size < 1) {
      throw new Error('dump_integrity_invalid');
    }

    await primary.putFile(dumpKey, dumpPath, 'application/octet-stream');
    await replica.putFile(dumpKey, dumpPath, 'application/octet-stream');
    const primaryCheck = await primary.getToFile(dumpKey, primaryDownloadPath);
    const replicaCheck = await replica.getToFile(dumpKey, replicaDownloadPath);
    const primaryMatches =
      primaryCheck.sha256 === sha256 &&
      primaryCheck.sizeBytes === fileStats.size;
    const replicaMatches =
      replicaCheck.sha256 === sha256 &&
      replicaCheck.sizeBytes === fileStats.size;
    if (!primaryMatches || !replicaMatches) {
      throw new Error('storage_checksum_mismatch');
    }

    const completedAt = dependencies.now().toISOString();
    const manifest: BackupManifest = {
      version: 1,
      type: 'database_backup',
      backupName,
      environment,
      status: 'success',
      startedAt: startedAt.toISOString(),
      completedAt,
      commit: safeCommit(env),
      artifact: {
        sha256,
        sizeBytes: fileStats.size,
        format: 'pg_dump_plain_inserts',
      },
      verification: {
        primarySha256Matches: true,
        replicaSha256Matches: true,
      },
    };
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
    await primary.put(manifestKey, manifestBytes, 'application/json');
    await replica.put(manifestKey, manifestBytes, 'application/json');
    const [primaryManifest, replicaManifest] = await Promise.all([
      primary.get(manifestKey),
      replica.get(manifestKey),
    ]);
    if (
      !primaryManifest.equals(manifestBytes) ||
      !replicaManifest.equals(manifestBytes)
    ) {
      throw new Error('manifest_integrity_invalid');
    }

    const summary: ManifestBackupSummary = {
      backupName,
      status: 'success',
      sha256,
      sizeBytes: fileStats.size,
      completedAt,
      commit: manifest.commit,
      primarySha256Matches: true,
      replicaSha256Matches: true,
    };
    const outputPath = env.GITHUB_OUTPUT;
    if (outputPath) {
      await fs.appendFile(outputPath, `backup_name=${backupName}\n`, 'utf8');
    }
    await appendSafeSummary(env.GITHUB_STEP_SUMMARY, summary);
    return summary;
  } finally {
    if (client) await client.end().catch(() => undefined);
    primary?.destroy();
    replica?.destroy();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
