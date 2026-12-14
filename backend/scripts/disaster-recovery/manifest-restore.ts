import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Client } from 'pg';
import { createPrimaryManifestStore } from './manifest-storage';
import { checkCommandAvailable, runCommand } from './common';

type DatabaseTarget = {
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
};

type DatabaseBackupManifest = {
  version: 1;
  type: 'database_backup';
  backupName: string;
  environment: string;
  status: 'success';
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

const sha256Pattern = /^[a-f0-9]{64}$/;
const backupNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;

function requiredEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error('restore_configuration_missing');
  return value;
}

function safeBackupName(value: string): string {
  if (!backupNamePattern.test(value) || value.includes('..')) {
    throw new Error('backup_name_invalid');
  }
  return value;
}

export function resolveRestoreTarget(env: NodeJS.ProcessEnv): DatabaseTarget {
  if (env.NODE_ENV !== 'test') throw new Error('restore_target_not_ephemeral');
  const parsed = new URL(requiredEnv(env, 'DR_RESTORE_DATABASE_URL'));
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const username = decodeURIComponent(parsed.username);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    !['localhost', '127.0.0.1', '::1'].includes(host) ||
    !/^sgs_dr_restore(?:_[a-z0-9_-]+)?$/.test(database) ||
    username !== 'postgres'
  ) {
    throw new Error('restore_target_not_ephemeral');
  }
  return {
    host,
    port: parsed.port ? Number(parsed.port) : 5432,
    username,
    password: decodeURIComponent(parsed.password),
    database,
  };
}

function manifestObjectKey(
  prefix: string,
  environment: string,
  backupName: string,
  filename: string,
): string {
  const normalizedPrefix = prefix.trim().replace(/^\/+|\/+$/g, '');
  if (!/^[A-Za-z0-9._/-]+$/.test(normalizedPrefix) || normalizedPrefix.includes('..')) {
    throw new Error('backup_prefix_invalid');
  }
  return `${normalizedPrefix}/${environment}/database/${backupName}/${filename}`;
}

function parseBackupManifest(
  bytes: Buffer,
  expectedBackupName: string,
  expectedEnvironment: string,
): DatabaseBackupManifest {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error('backup_manifest_invalid');
  }
  if (!value || typeof value !== 'object') {
    throw new Error('backup_manifest_invalid');
  }
  const manifest = value as Partial<DatabaseBackupManifest>;
  if (
    manifest.version !== 1 ||
    manifest.type !== 'database_backup' ||
    manifest.status !== 'success' ||
    manifest.backupName !== expectedBackupName ||
    manifest.environment !== expectedEnvironment ||
    !manifest.artifact ||
    !sha256Pattern.test(manifest.artifact.sha256) ||
    !Number.isSafeInteger(manifest.artifact.sizeBytes) ||
    manifest.artifact.sizeBytes < 1 ||
    manifest.artifact.format !== 'pg_dump_plain_inserts' ||
    manifest.verification?.primarySha256Matches !== true ||
    manifest.verification?.replicaSha256Matches !== true
  ) {
    throw new Error('backup_manifest_invalid');
  }
  return manifest as DatabaseBackupManifest;
}

async function assertEmptyTarget(target: DatabaseTarget): Promise<void> {
  const client = new Client({
    host: target.host,
    port: target.port,
    user: target.username,
    password: target.password,
    database: target.database,
    connectionTimeoutMillis: 10_000,
    application_name: 'sgs-dr-restore-preflight',
  });
  try {
    await client.connect();
    const result = await client.query<{ relation_count: string }>(`
      SELECT count(*)::text AS relation_count
        FROM information_schema.tables
       WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
    `);
    if (Number(result.rows[0]?.relation_count || 0) !== 0) {
      throw new Error('restore_target_not_empty');
    }
    const role = await client.query<{ rolsuper: boolean }>(
      'SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user',
    );
    if (target.username !== 'postgres' || role.rows[0]?.rolsuper !== true) {
      throw new Error('restore_target_role_invalid');
    }
    await client.query(`
      DO $restore$
      DECLARE role_name text;
      BEGIN
        FOREACH role_name IN ARRAY ARRAY['sgs_app', 'sgs_admin', 'sgs_backup', 'sgs_rls_bypass'] LOOP
          IF NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name
          ) THEN
            EXECUTE format(
              'CREATE ROLE %I NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
              role_name
            );
          END IF;
        END LOOP;
      END
      $restore$
    `);
    // O dump usa --schema=public e por isso traz o próprio CREATE SCHEMA public,
    // com o comentário do banco de origem. O banco de destino já nasce com um
    // public vazio; sem removê-lo, o replay para em "schema public already
    // exists". Sem CASCADE: se houver qualquer objeto nele, o DROP falha e o
    // restore não segue.
    await client.query('DROP SCHEMA IF EXISTS public');
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function runManifestRestore(
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ checksumVerified: true }> {
  if (!checkCommandAvailable('psql')) {
    throw new Error('psql_unavailable');
  }
  const backupName = safeBackupName(requiredEnv(env, 'DR_BACKUP_NAME'));
  const environment = requiredEnv(env, 'DR_ENVIRONMENT_NAME');
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(environment)) {
    throw new Error('backup_environment_invalid');
  }
  const target = resolveRestoreTarget(env);
  await assertEmptyTarget(target);

  const prefix = env.DR_STORAGE_BACKUP_PREFIX || 'backups';
  const manifestKey = manifestObjectKey(
    prefix,
    environment,
    backupName,
    'manifest.json',
  );
  const dumpKey = manifestObjectKey(
    prefix,
    environment,
    backupName,
    `${backupName}.sql`,
  );
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sgs-dr-restore-'));
  const dumpPath = path.join(tempDir, 'backup.sql');
  const store = createPrimaryManifestStore(env);
  try {
    const manifest = parseBackupManifest(
      await store.get(manifestKey),
      backupName,
      environment,
    );
    const downloaded = await store.getToFile(dumpKey, dumpPath);
    if (
      downloaded.sha256 !== manifest.artifact.sha256 ||
      downloaded.sizeBytes !== manifest.artifact.sizeBytes
    ) {
      throw new Error('backup_checksum_mismatch');
    }

    const restoreEnv: NodeJS.ProcessEnv = {
      ...env,
      PGPASSWORD: target.password,
      PGSSLMODE: 'disable',
      PGOPTIONS: undefined,
    };
    await runCommand({
      command: 'psql',
      args: [
        '--quiet',
        '--set=ON_ERROR_STOP=1',
        '--single-transaction',
        `--host=${target.host}`,
        `--port=${target.port}`,
        `--username=${target.username}`,
        `--dbname=${target.database}`,
        `--file=${dumpPath}`,
      ],
      env: restoreEnv,
      cwd: process.cwd(),
    });

    const summary = { checksumVerified: true as const };
    if (env.GITHUB_STEP_SUMMARY) {
      await fs.appendFile(
        env.GITHUB_STEP_SUMMARY,
        [
          '### DR restore',
          '',
          '- Status: `success`',
          '- Manifest checksum and size verified before restore.',
          '- Target: ephemeral PostgreSQL on the runner',
          '',
        ].join('\n'),
        'utf8',
      );
    }
    return summary;
  } finally {
    store.destroy();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
