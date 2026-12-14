jest.mock('../../../scripts/disaster-recovery/common', () => {
  const actual = jest.requireActual<
    typeof import('../../../scripts/disaster-recovery/common')
  >('../../../scripts/disaster-recovery/common');
  return {
    ...actual,
    appendAuditLog: jest.fn().mockResolvedValue(undefined),
    withNestAppContext: jest.fn(),
  };
});

jest.mock('../../../scripts/disaster-recovery/manifest-backup', () => {
  const actual = jest.requireActual<
    typeof import('../../../scripts/disaster-recovery/manifest-backup')
  >('../../../scripts/disaster-recovery/manifest-backup');
  return {
    ...actual,
    runManifestBackup: jest.fn().mockResolvedValue({
      backupName: 'synthetic-backup',
      status: 'success',
      sha256: 'a'.repeat(64),
      sizeBytes: 12,
      completedAt: '2026-12-13T00:00:00.000Z',
      commit: 'synthetic',
      primarySha256Matches: true,
      replicaSha256Matches: true,
    }),
  };
});

import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { classifySafeBackupFailure, main } from '../../../scripts/dr-backup';
import {
  assertBackupRolePreflight,
  listSchemaExtensions,
  pgDumpSslEnv,
  resolveBackupRoleConfig,
} from '../../../scripts/disaster-recovery/manifest-backup';
import { resolveRestoreTarget } from '../../../scripts/disaster-recovery/manifest-restore';
import {
  buildBackupStorageKey,
  buildPgDumpArgs,
  resolveManifestArtifactPath,
  sanitizeOperatorPath,
  sanitizePathSegment,
} from '../../../scripts/disaster-recovery/common';
import * as common from '../../../scripts/disaster-recovery/common';

function syntheticDatabaseUrl(
  host: string,
  database: string,
  username = 'sgs_backup',
): string {
  const url = new URL('postgresql://db.invalid:5432/template');
  url.hostname = host;
  url.pathname = `/${database}`;
  url.username = username;
  url.password = 'fake';
  return url.toString();
}

describe('DR backup manifest mode contract', () => {
  afterEach(() => {
    jest.clearAllMocks();
    delete process.env.PGOPTIONS;
  });

  it('reports only allowlisted backup failure codes', () => {
    const postgresError = Object.assign(
      new Error('connection details must remain private'),
      { code: '42501' },
    );
    const networkError = Object.assign(new Error('private endpoint'), {
      code: 'ECONNREFUSED',
    });
    const unrecognizedError = Object.assign(new Error('private token'), {
      code: 'TOKEN_VALUE',
    });

    expect(classifySafeBackupFailure(postgresError)).toBe(
      'backup_failed:postgres_42501',
    );
    expect(classifySafeBackupFailure(networkError)).toBe(
      'backup_failed:econnrefused',
    );
    expect(classifySafeBackupFailure(unrecognizedError)).toBe('backup_failed');
  });

  it('restringe chaves do backup legado ao prefixo e segmentos permitidos', () => {
    expect(
      buildBackupStorageKey({
        prefix: 'dr-backups',
        environment: 'test',
        backupName: 'db-backup__test__synthetic',
        fileName: 'backup.dump',
      }),
    ).toBe('dr-backups/test/database/db-backup__test__synthetic/backup.dump');
    expect(() =>
      buildBackupStorageKey({
        prefix: '../outside',
        environment: 'test',
        backupName: 'backup',
        fileName: 'backup.dump',
      }),
    ).toThrow('Backup storage key is invalid.');
  });

  it('valida caminhos locais e mantém artefatos do manifesto no mesmo diretório', () => {
    expect(sanitizeOperatorPath('output/backup.dump')).toBe(
      'output/backup.dump',
    );
    expect(() => sanitizeOperatorPath('invalid\u0000path')).toThrow(
      'DR local path is invalid.',
    );
    expect(sanitizePathSegment('backup-2026.dump')).toBe('backup-2026.dump');
    expect(() => sanitizePathSegment('../outside.dump')).toThrow(
      'DR path segment is invalid.',
    );

    const manifestPath = path.resolve(os.tmpdir(), 'sgs-dr', 'manifest.json');
    expect(resolveManifestArtifactPath(manifestPath, 'backup.dump')).toBe(
      path.resolve(os.tmpdir(), 'sgs-dr', 'backup.dump'),
    );
    expect(() =>
      resolveManifestArtifactPath(manifestPath, '../outside.dump'),
    ).toThrow('DR manifest artifact path is outside its directory.');
    expect(() =>
      resolveManifestArtifactPath(
        manifestPath,
        path.resolve(os.tmpdir(), 'outside.dump'),
      ),
    ).toThrow('DR manifest artifact path is outside its directory.');
  });

  it('preserva o contexto legado e remove PGOPTIONS no dump sgs_backup', () => {
    process.env.PGOPTIONS = '-c statement_timeout=5000';
    const config = {
      host: '127.0.0.1',
      port: 5432,
      username: 'sgs_backup',
      password: 'synthetic-only',
      database: 'sgs_test',
      target: 'synthetic',
    };

    const legacy = buildPgDumpArgs(config, 'legacy.dump');
    const manifest = buildPgDumpArgs(config, 'manifest.dump', {
      superAdminContext: false,
      rowSecuritySafeOutput: true,
    });

    expect(legacy.env.PGOPTIONS).toContain('app.is_super_admin=true');
    expect(manifest.env.PGOPTIONS).toBeUndefined();
    expect(manifest.env.PGPASSWORD).toBe('synthetic-only');
    expect(manifest.args).toContain('--format=plain');
    expect(manifest.args).toContain('--enable-row-security');
    expect(manifest.args).toContain('--inserts');
    expect(manifest.args).not.toContain('--format=custom');
    expect(legacy.args).toContain('--format=custom');
    expect(legacy.args).not.toContain('--inserts');
    expect(manifest.args.some((arg) => arg.startsWith('--extension='))).toBe(
      false,
    );
  });

  it('leva as extensões dos schemas copiados para o dump', () => {
    const config = {
      host: '127.0.0.1',
      port: 5432,
      username: 'sgs_backup',
      password: 'synthetic-only',
      database: 'sgs_test',
      target: 'synthetic',
    };

    const manifest = buildPgDumpArgs(config, 'manifest.dump', {
      superAdminContext: false,
      rowSecuritySafeOutput: true,
      extensions: ['pgcrypto', 'uuid-ossp'],
    });

    expect(manifest.args).toContain('--schema=public');
    expect(manifest.args).toContain('--extension=pgcrypto');
    expect(manifest.args).toContain('--extension=uuid-ossp');
  });

  it('dá ao pg_dump uma raiz de certificados quando exige verify-full', () => {
    expect(pgDumpSslEnv(false)).toEqual({ PGSSLMODE: 'disable' });
    expect(pgDumpSslEnv({ rejectUnauthorized: true })).toEqual({
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: 'system',
    });
    expect(
      pgDumpSslEnv(
        { rejectUnauthorized: true, ca: 'synthetic-ca' },
        '/tmp/synthetic/database-root-ca.pem',
      ),
    ).toEqual({
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: '/tmp/synthetic/database-root-ca.pem',
    });
  });

  it('lista só as extensões dos schemas do backup e descarta nomes fora do padrão', async () => {
    const client = {
      connect: jest.fn().mockResolvedValue(undefined),
      end: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValue({
        rows: [
          { extname: 'uuid-ossp', nspname: 'public' },
          { extname: 'plpgsql', nspname: 'pg_catalog' },
          { extname: 'pg_trgm', nspname: 'public' },
          { extname: 'synthetic*pattern', nspname: 'public' },
          { extname: 'pgcrypto', nspname: 'extensions' },
        ],
      }),
    };

    await expect(listSchemaExtensions(client, ['public'])).resolves.toEqual([
      'pg_trgm',
      'uuid-ossp',
    ]);
  });

  it('aceita somente URL para sgs_backup e aplica política TLS explícita', () => {
    const config = resolveBackupRoleConfig({
      NODE_ENV: 'test',
      DATABASE_SSL: 'false',
      DR_BACKUP_DATABASE_URL:
        'postgresql://sgs_backup:fake@127.0.0.1:5432/sgs_test',
    });
    expect(config.username).toBe('sgs_backup');
    expect(config.host).toBe('127.0.0.1');
    expect(() =>
      resolveBackupRoleConfig({
        NODE_ENV: 'test',
        DR_BACKUP_DATABASE_URL:
          'postgresql://postgres:fake@127.0.0.1:5432/sgs_test',
      }),
    ).toThrow('Backup database URL must target the sgs_backup role.');
  });

  it('restringe o restore manifest a um banco PostgreSQL local efêmero', () => {
    expect(
      resolveRestoreTarget({
        NODE_ENV: 'test',
        DR_RESTORE_DATABASE_URL:
          'postgresql://postgres:synthetic@127.0.0.1:5432/sgs_dr_restore',
      }),
    ).toMatchObject({
      host: '127.0.0.1',
      username: 'postgres',
      database: 'sgs_dr_restore',
    });
    expect(() =>
      resolveRestoreTarget({
        NODE_ENV: 'test',
        DR_RESTORE_DATABASE_URL: syntheticDatabaseUrl(
          'db.example.invalid',
          'sgs_dr_restore',
        ),
      }),
    ).toThrow('restore_target_not_ephemeral');
    expect(() =>
      resolveRestoreTarget({
        NODE_ENV: 'test',
        DR_RESTORE_DATABASE_URL: syntheticDatabaseUrl(
          '127.0.0.1',
          'production',
        ),
      }),
    ).toThrow('restore_target_not_ephemeral');
  });

  it('bloqueia tabela RLS sem policy e cita somente a tabela', async () => {
    const query = jest.fn<
      Promise<{ rows: Array<Record<string, unknown>> }>,
      [string]
    >();
    query
      .mockResolvedValueOnce({
        rows: [
          {
            role_name: 'sgs_backup',
            rolcanlogin: true,
            rolinherit: false,
            rolsuper: false,
            rolcreatedb: false,
            rolcreaterole: false,
            rolreplication: false,
            rolbypassrls: false,
            super_admin_context: null,
            has_role_membership: false,
            can_create_schemas: false,
            can_write_tables: false,
            can_write_sequences: false,
            can_execute_security_definer: false,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ table_name: 'public.synthetic_rls_without_policy' }],
      });
    const client = {
      connect: jest.fn().mockResolvedValue(undefined),
      end: jest.fn().mockResolvedValue(undefined),
      query,
    };

    await expect(assertBackupRolePreflight(client)).rejects.toThrow(
      'rls_policy_missing:public.synthetic_rls_without_policy',
    );
    expect(query).toHaveBeenCalledTimes(2);
    const policyQuery = query.mock.calls[1]?.[0] || '';
    const roleQuery = query.mock.calls[0]?.[0] || '';
    expect(policyQuery).toContain('p.polpermissive');
    expect(policyQuery).toContain('NOT p.polpermissive');
    expect(policyQuery).toContain('0 = ANY(p.polroles)');
    expect(policyQuery).toContain(
      "current_user[[:space:]]*=[[:space:]]*''sgs_backup'''",
    );
    expect(roleQuery).toMatch(
      /FROM pg_catalog\.pg_roles r\s+WHERE r\.rolname = current_user/i,
    );
    expect(roleQuery).toContain('has_function_privilege');
    expect(roleQuery).toContain('has_database_privilege');
  });

  it('classifica role inválida sem incluir valores da conexão', async () => {
    const query = jest
      .fn<Promise<{ rows: Array<Record<string, unknown>> }>, [string]>()
      .mockResolvedValueOnce({ rows: [{ role_name: 'synthetic-role' }] });
    const client = {
      connect: jest.fn().mockResolvedValue(undefined),
      end: jest.fn().mockResolvedValue(undefined),
      query,
    };

    await expect(assertBackupRolePreflight(client)).rejects.toThrow(
      'backup_role_invalid:role_name',
    );
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('classifica falhas das consultas de preflight sem propagar a mensagem', async () => {
    const query = jest
      .fn<Promise<{ rows: Array<Record<string, unknown>> }>, [string]>()
      .mockRejectedValueOnce(
        Object.assign(new Error('private database detail'), { code: '42P01' }),
      );
    const client = {
      connect: jest.fn().mockResolvedValue(undefined),
      end: jest.fn().mockResolvedValue(undefined),
      query,
    };

    const expectedFailure =
      'backup_preflight_query_failed:identity:postgres_42p01';
    await expect(assertBackupRolePreflight(client)).rejects.toThrow(
      expectedFailure,
    );
    expect(
      classifySafeBackupFailure(new Error(`${expectedFailure}:private detail`)),
    ).toBe('backup_failed');
    expect(classifySafeBackupFailure(new Error(expectedFailure))).toBe(
      expectedFailure,
    );
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('exige TLS e senha para conexões remotas mesmo em NODE_ENV=test', () => {
    expect(() =>
      resolveBackupRoleConfig({
        NODE_ENV: 'test',
        DATABASE_SSL: 'false',
        DR_BACKUP_DATABASE_URL: syntheticDatabaseUrl(
          'db.example.invalid',
          'sgs_test',
        ),
      }),
    ).toThrow('Backup database connection requires credentials and TLS.');

    const config = resolveBackupRoleConfig({
      NODE_ENV: 'test',
      DATABASE_SSL: 'true',
      DR_BACKUP_DATABASE_URL: syntheticDatabaseUrl(
        'db.example.invalid',
        'sgs_test',
      ),
    });
    expect(config.ssl).toEqual({ rejectUnauthorized: true });
    expect(config.host).toBe('db.example.invalid');
    expect(config.username).toBe('sgs_backup');
    expect(config.password.length).toBeLessThanOrEqual(12);
  });

  it('seleciona --trail=manifest sem inicializar Nest', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation();
    await main(['--trail=manifest']);
    expect(common.withNestAppContext).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it('mantém o caminho legado selecionado quando --trail não é informado', async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), 'sgs-dr-backup-contract-'),
    );
    const log = jest.spyOn(console, 'log').mockImplementation();
    try {
      await main(['--dry-run', `--backup-root=${root}`]);
      expect(common.withNestAppContext).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
