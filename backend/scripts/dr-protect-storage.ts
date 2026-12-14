import * as path from 'path';
import type { LoggerService } from '@nestjs/common';
import { resolveBackupRoleConfig } from './disaster-recovery/manifest-backup';
import { runSyntheticStorageProbe } from '../src/modules/disaster-recovery/disaster-recovery-synthetic-probe';
import { DisasterRecoveryStorageProtectionService } from '../src/modules/disaster-recovery/disaster-recovery-storage-protection.service';
import { DISASTER_RECOVERY_DEFAULT_BACKUP_ROOT } from '../src/modules/disaster-recovery/disaster-recovery.constants';
import { resolveDisasterRecoveryEnvironment } from '../src/modules/disaster-recovery/disaster-recovery.util';
import {
  appendAuditLog,
  getStringArg,
  hasFlag,
  parseCliArgs,
  createStandaloneReplicaStorageService,
  resolveReplicaStorageRuntimeConfig,
  runWithSuperAdminContext,
  withNestAppContext,
  writeJsonFile,
} from './disaster-recovery/common';
import type { CliArgs } from './disaster-recovery/common';
import {
  createPrimaryManifestStore,
  createReplicaManifestStore,
  validateManifestStorageConfiguration,
} from './disaster-recovery/manifest-storage';
import * as fs from 'fs/promises';

function manifestPrefix(env: NodeJS.ProcessEnv, backupName: string): string {
  const prefix = (env.DR_STORAGE_BACKUP_PREFIX || 'backups')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  const environment = resolveDisasterRecoveryEnvironment(
    env.DR_ENVIRONMENT_NAME,
    env.NODE_ENV,
  );
  if (
    !/^[A-Za-z0-9._/-]+$/.test(prefix) ||
    prefix.includes('..') ||
    !/^[A-Za-z0-9_-]{1,40}$/.test(environment) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(backupName) ||
    backupName.includes('..')
  ) {
    throw new Error('storage_manifest_prefix_invalid');
  }
  return `${prefix}/${environment}/storage-protection/${backupName}/manifest.json`;
}

const SAFE_POSTGRES_ERROR_CODES = new Set([
  '42P01',
  '42501',
  '42703',
  '42883',
  '42601',
  '28P01',
  '3D000',
  '08001',
  '08006',
  '23503',
  '23505',
  '40001',
  '40P01',
  '0A000',
  '55000',
  '57014',
  'XX000',
]);
const SAFE_OBJECT_STORE_AUTH_CODES = new Set([
  'AccessDenied',
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
]);
const SAFE_OBJECT_STORE_MISSING_CODES = new Set([
  'NoSuchBucket',
  'NoSuchKey',
  'NotFound',
]);
const SAFE_NETWORK_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
]);
const SAFE_RUNTIME_TYPE_ERRORS = new Set([
  'TypeError',
  'ReferenceError',
  'SyntaxError',
]);

type SafeStorageFailureShape = {
  name?: unknown;
  message?: unknown;
  stack?: unknown;
  code?: unknown;
  driverError?: unknown;
  safeFailureClass?: unknown;
  safeFailureSource?: unknown;
};

const SAFE_STORAGE_FAILURE_CLASSES = new Set([
  'manifest_integrity',
  'manifest_configuration_invalid',
  'storage_checksum_mismatch',
  'replication_summary_failed',
  'database_url_missing',
  'backup_name_missing',
  'manifest_mode_invalid',
  'runtime_memory_failure',
  'object_store_auth',
  'object_store_missing',
  'network',
  'module_load_failed',
  'nest_dependency_resolution',
  'database_query_failed',
  'backup_role_contract',
  'runtime_type_error',
  'object_store_error',
  'runtime_error',
  ...[...SAFE_POSTGRES_ERROR_CODES].map(
    (code) => `postgres_${code.toLowerCase()}`,
  ),
]);

class SafeManifestBootstrapLogger implements LoggerService {
  failureClass: string | undefined;

  log(_message: unknown, ..._optionalParams: unknown[]): void {}

  error(message: unknown, ..._optionalParams: unknown[]): void {
    const failureClass = classifySafeStorageFailure(
      typeof message === 'string' ? new Error(message) : message,
    );
    if (
      !this.failureClass ||
      this.failureClass === 'runtime_error' ||
      failureClass !== 'runtime_error'
    ) {
      this.failureClass = failureClass;
    }
  }

  warn(_message: unknown, ..._optionalParams: unknown[]): void {}

  debug(_message: unknown, ..._optionalParams: unknown[]): void {}

  verbose(_message: unknown, ..._optionalParams: unknown[]): void {}

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.error(message, ...optionalParams);
  }
}

type SafeStorageFailureSource =
  | 'postgres_driver'
  | 'typeorm'
  | 'redis'
  | 'object_storage_sdk'
  | 'nestjs_injector'
  | 'application_provider'
  | 'node_runtime'
  | 'unknown';

const SAFE_STORAGE_FAILURE_SOURCES = new Set<SafeStorageFailureSource>([
  'postgres_driver',
  'typeorm',
  'redis',
  'object_storage_sdk',
  'nestjs_injector',
  'application_provider',
  'node_runtime',
  'unknown',
]);

type ManifestStoragePhase =
  | 'cli_started'
  | 'nest_context_started'
  | 'nest_context_ready'
  | 'replication_complete'
  | 'manifest_written';

function logManifestStoragePhase(phase: ManifestStoragePhase): void {
  console.log(`[DR][STORAGE] phase=${phase}`);
}

export function classifySafeStorageFailure(error: unknown): string {
  if (typeof error !== 'object' || error === null) return 'runtime_error';

  const failure = error as SafeStorageFailureShape;
  if (
    failure.name === 'SafeManifestBootstrapFailure' &&
    typeof failure.safeFailureClass === 'string' &&
    SAFE_STORAGE_FAILURE_CLASSES.has(failure.safeFailureClass)
  ) {
    return failure.safeFailureClass;
  }
  const message = typeof failure.message === 'string' ? failure.message : '';
  const name = typeof failure.name === 'string' ? failure.name : '';
  const driverError =
    typeof failure.driverError === 'object' && failure.driverError !== null
      ? (failure.driverError as { code?: unknown })
      : undefined;
  const codes = [failure.code, driverError?.code].filter(
    (code): code is string => typeof code === 'string',
  );

  if (message === 'storage_manifest_integrity_invalid') {
    return 'manifest_integrity';
  }
  if (message === 'storage_manifest_prefix_invalid') {
    return 'manifest_configuration_invalid';
  }
  if (message === 'storage_checksum_mismatch') {
    return 'storage_checksum_mismatch';
  }
  if (message === 'storage_protection_failed') {
    return 'replication_summary_failed';
  }
  if (message === 'backup_database_url_missing') {
    return 'database_url_missing';
  }
  if (message === 'backup_name_missing') return 'backup_name_missing';
  if (message === 'manifest_trail_requires_execute') {
    return 'manifest_mode_invalid';
  }
  if (/FATAL ERROR|heap out of memory/i.test(message)) {
    return 'runtime_memory_failure';
  }

  if (SAFE_OBJECT_STORE_AUTH_CODES.has(name)) return 'object_store_auth';
  if (SAFE_OBJECT_STORE_MISSING_CODES.has(name)) {
    return 'object_store_missing';
  }

  for (const code of codes) {
    if (SAFE_POSTGRES_ERROR_CODES.has(code)) {
      return `postgres_${code.toLowerCase()}`;
    }
    if (SAFE_OBJECT_STORE_AUTH_CODES.has(code)) return 'object_store_auth';
    if (SAFE_OBJECT_STORE_MISSING_CODES.has(code)) {
      return 'object_store_missing';
    }
    if (SAFE_NETWORK_ERROR_CODES.has(code)) return 'network';
    if (code === 'ERR_MODULE_NOT_FOUND') return 'module_load_failed';
  }

  if (/\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT)\b/.test(message)) {
    return 'network';
  }
  if (
    /\b(?:AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch)\b/.test(
      message,
    )
  ) {
    return 'object_store_auth';
  }
  if (/\b(?:NoSuchBucket|NoSuchKey|NotFound)\b/.test(message)) {
    return 'object_store_missing';
  }

  const messageCode = message
    .match(/\b(?:SQLSTATE|code)\s*[=: ]\s*([0-9A-Z]{5})\b/i)?.[1]
    ?.toUpperCase();
  if (messageCode && SAFE_POSTGRES_ERROR_CODES.has(messageCode)) {
    return `postgres_${messageCode.toLowerCase()}`;
  }
  if (
    /UnknownDependenciesException|Nest can(?:not|'t) resolve dependencies/i.test(
      message,
    )
  ) {
    return 'nest_dependency_resolution';
  }
  if (/QueryFailedError/i.test(message)) return 'database_query_failed';
  if (/ERR_MODULE_NOT_FOUND|Cannot find module/i.test(message)) {
    return 'module_load_failed';
  }
  if (
    /Cannot read properties of (?:undefined|null)|is not defined/i.test(message)
  ) {
    return 'runtime_type_error';
  }

  if (name === 'UnknownDependenciesException') {
    return 'nest_dependency_resolution';
  }
  if (name === 'QueryFailedError') return 'database_query_failed';
  if (name === 'ForbiddenException') return 'backup_role_contract';
  if (SAFE_RUNTIME_TYPE_ERRORS.has(name)) return 'runtime_type_error';
  if (name === 'S3ServiceException') return 'object_store_error';
  return 'runtime_error';
}

function classifySafeStorageFailureSource(
  error: unknown,
): SafeStorageFailureSource {
  if (typeof error !== 'object' || error === null) return 'unknown';

  const failure = error as SafeStorageFailureShape;
  if (
    failure.name === 'SafeManifestBootstrapFailure' &&
    typeof failure.safeFailureSource === 'string' &&
    SAFE_STORAGE_FAILURE_SOURCES.has(
      failure.safeFailureSource as SafeStorageFailureSource,
    )
  ) {
    return failure.safeFailureSource as SafeStorageFailureSource;
  }

  const failureClass = classifySafeStorageFailure(error);
  if (failureClass.startsWith('postgres_')) return 'postgres_driver';
  if (failureClass === 'database_query_failed') return 'typeorm';
  if (
    failureClass === 'object_store_auth' ||
    failureClass === 'object_store_missing' ||
    failureClass === 'object_store_error'
  ) {
    return 'object_storage_sdk';
  }
  if (failureClass === 'nest_dependency_resolution') {
    return 'nestjs_injector';
  }

  const stack = typeof failure.stack === 'string' ? failure.stack : '';
  if (/node_modules[\\/]pg(?:-protocol|-pool)?[\\/]/i.test(stack)) {
    return 'postgres_driver';
  }
  if (/node_modules[\\/]typeorm[\\/]/i.test(stack)) return 'typeorm';
  if (/node_modules[\\/](?:ioredis|bullmq)[\\/]/i.test(stack)) {
    return 'redis';
  }
  if (/node_modules[\\/]@aws-sdk[\\/]/i.test(stack)) {
    return 'object_storage_sdk';
  }
  if (/node_modules[\\/]@nestjs[\\/]core[\\/]injector[\\/]/i.test(stack)) {
    return 'nestjs_injector';
  }
  if (/[\\/]backend[\\/]src[\\/]/i.test(stack)) {
    return 'application_provider';
  }
  if (/node:internal[\\/]/i.test(stack)) return 'node_runtime';
  return 'unknown';
}

async function writeStorageProtectionManifest(
  backupName: string,
  report: Awaited<
    ReturnType<
      DisasterRecoveryStorageProtectionService['replicateGovernedArtifacts']
    >
  >,
): Promise<void> {
  const now = new Date().toISOString();
  const manifest = {
    version: 1,
    type: 'storage_replication',
    backupName,
    status:
      report.summary.failed === 0 && report.summary.sourceMissing === 0
        ? 'success'
        : 'failed',
    startedAt: report.summary.startedAt,
    completedAt: report.summary.completedAt || now,
    commit: /^[A-Za-z0-9._-]{1,80}$/.test(process.env.GITHUB_SHA || '')
      ? process.env.GITHUB_SHA
      : 'local',
    counts: {
      inventory: report.summary.totalInventory,
      copied: report.summary.copied,
      skippedExisting: report.summary.skippedExisting,
      sourceMissing: report.summary.sourceMissing,
      failed: report.summary.failed,
    },
  };
  const body = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  const key = manifestPrefix(process.env, backupName);
  const primary = createPrimaryManifestStore();
  const replica = createReplicaManifestStore();
  try {
    await Promise.all([primary.ensureBucket(), replica.ensureBucket()]);
    await Promise.all([
      primary.put(key, body, 'application/json'),
      replica.put(key, body, 'application/json'),
    ]);
    const [primaryCopy, replicaCopy] = await Promise.all([
      primary.get(key),
      replica.get(key),
    ]);
    if (!primaryCopy.equals(body) || !replicaCopy.equals(body)) {
      throw new Error('storage_manifest_integrity_invalid');
    }
    if (process.env.GITHUB_STEP_SUMMARY) {
      await fs.appendFile(
        process.env.GITHUB_STEP_SUMMARY,
        [
          '### DR storage protection',
          '',
          `- Status: \`${manifest.status}\``,
          `- Inventory: ${manifest.counts.inventory}`,
          `- Copied: ${manifest.counts.copied}`,
          `- Existing verified: ${manifest.counts.skippedExisting}`,
          `- Missing: ${manifest.counts.sourceMissing}`,
          `- Failed: ${manifest.counts.failed}`,
          '- Manifest stored and read back from primary and replica.',
          '',
        ].join('\n'),
        'utf8',
      );
    }
  } finally {
    primary.destroy();
    replica.destroy();
  }
}

async function runManifestStorageProtection(args: CliArgs): Promise<void> {
  if (!hasFlag(args, 'execute') || hasFlag(args, 'dry-run')) {
    throw new Error('manifest_trail_requires_execute');
  }
  const databaseUrl = process.env.DR_BACKUP_DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error('backup_database_url_missing');
  const databaseConfig = resolveBackupRoleConfig(process.env);
  validateManifestStorageConfiguration(process.env);
  const triggerSource = getStringArg(args, 'trigger-source') || 'manual';
  const companyId = getStringArg(args, 'company-id');
  const limitValue = getStringArg(args, 'limit-per-source');
  const limitValueFromEnv =
    limitValue || process.env.DR_STORAGE_PROTECTION_LIMIT_PER_SOURCE;
  const limitPerSource =
    limitValueFromEnv &&
    Number.isInteger(Number(limitValueFromEnv)) &&
    Number(limitValueFromEnv) > 0
      ? Number(limitValueFromEnv)
      : undefined;
  const backupName = process.env.DR_BACKUP_NAME?.trim();
  if (!backupName) throw new Error('backup_name_missing');
  const envOverrides = {
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    DR_BACKUP_DATABASE_URL: undefined,
    DR_BACKUP_NAME: undefined,
    DR_RESTORE_DATABASE_URL: undefined,
    DR_STORAGE_PROTECTION_LIMIT_PER_SOURCE: undefined,
    DR_TEST_AUTO_CREATE_BUCKETS: undefined,
    DATABASE_ADMIN_URL: undefined,
    DATABASE_MIGRATION_URL: undefined,
    DATABASE_DIRECT_URL: undefined,
    DATABASE_PUBLIC_URL: undefined,
    DATABASE_READ_REPLICA_URL: undefined,
    DATABASE_HOST: undefined,
    DATABASE_PORT: undefined,
    DATABASE_USER: undefined,
    DATABASE_PASSWORD: undefined,
    DATABASE_NAME: undefined,
    DATABASE_SSL: databaseConfig.ssl ? 'true' : 'false',
    DATABASE_SSL_ALLOW_INSECURE: undefined,
    REDIS_DISABLED: 'true',
    API_CRONS_DISABLED: 'true',
  };

  logManifestStoragePhase('nest_context_started');
  const bootstrapLogger = new SafeManifestBootstrapLogger();
  let contextCallbackStarted = false;
  try {
    await withNestAppContext(
      envOverrides,
      async (app) => {
        contextCallbackStarted = true;
        logManifestStoragePhase('nest_context_ready');
        const service = app.get(DisasterRecoveryStorageProtectionService);
        const report = await service.replicateGovernedArtifacts({
          dryRun: false,
          triggerSource,
          companyId,
          limitPerSource,
          forceReplace: hasFlag(args, 'force-replace'),
          artifactPath: null,
          trailManifest: true,
        });
        logManifestStoragePhase('replication_complete');
        await writeStorageProtectionManifest(backupName, report);
        logManifestStoragePhase('manifest_written');
        console.log(
          JSON.stringify({
            status:
              report.summary.failed === 0 && report.summary.sourceMissing === 0
                ? 'success'
                : 'failed',
            inventory: report.summary.totalInventory,
            copied: report.summary.copied,
            skippedExisting: report.summary.skippedExisting,
            sourceMissing: report.summary.sourceMissing,
            failed: report.summary.failed,
          }),
        );
        if (report.summary.failed > 0 || report.summary.sourceMissing > 0) {
          throw new Error('storage_protection_failed');
        }
      },
      { logger: bootstrapLogger, abortOnError: false },
    );
  } catch (error) {
    if (contextCallbackStarted) throw error;

    const safeFailure = Object.assign(
      new Error('manifest_storage_bootstrap_failed'),
      {
        name: 'SafeManifestBootstrapFailure',
        safeFailureClass:
          bootstrapLogger.failureClass &&
          bootstrapLogger.failureClass !== 'runtime_error'
            ? bootstrapLogger.failureClass
            : classifySafeStorageFailure(error),
        safeFailureSource: classifySafeStorageFailureSource(error),
      },
    );
    throw safeFailure;
  }
}

function resolveSourceStorageSummary(env: NodeJS.ProcessEnv): {
  mode: 'managed' | 'legacy' | 'unconfigured';
  bucketName: string | null;
  endpoint: string | null;
} {
  if (env.AWS_BUCKET_NAME) {
    return {
      mode: 'managed',
      bucketName: env.AWS_BUCKET_NAME,
      endpoint: env.AWS_ENDPOINT || null,
    };
  }

  if (env.AWS_S3_BUCKET) {
    return {
      mode: 'legacy',
      bucketName: env.AWS_S3_BUCKET,
      endpoint: env.AWS_S3_ENDPOINT || null,
    };
  }

  return {
    mode: 'unconfigured',
    bucketName: null,
    endpoint: null,
  };
}

type StorageProtectionRunOptions = {
  dryRun: boolean;
  triggerSource: string;
  requestedByUserId?: string;
  companyId?: string;
  limitPerSource?: number;
  forceReplace: boolean;
  environment: string;
  outputPath: string;
  auditPath: string;
};

async function runSyntheticProbeMode(input: {
  execute: boolean;
  dryRun: boolean;
}): Promise<void> {
  if (!input.execute || input.dryRun) {
    throw new Error(
      '--synthetic-probe exige --execute sem --dry-run para evitar ambiguidade operacional.',
    );
  }

  const report = await runSyntheticStorageProbe(
    createStandaloneReplicaStorageService(),
  );
  console.log(JSON.stringify(report, null, 2));
}

function resolveStorageProtectionRunOptions(
  args: CliArgs,
  dryRun: boolean,
): StorageProtectionRunOptions {
  const triggerSource = getStringArg(args, 'trigger-source') || 'manual';
  const requestedByUserId = getStringArg(args, 'requested-by-user-id');
  const companyId = getStringArg(args, 'company-id');
  const limitPerSourceValue = getStringArg(args, 'limit-per-source');
  const limitPerSource =
    limitPerSourceValue && Number.isFinite(Number(limitPerSourceValue))
      ? Number(limitPerSourceValue)
      : undefined;
  const forceReplace = hasFlag(args, 'force-replace');
  const environment = resolveDisasterRecoveryEnvironment(
    getStringArg(args, 'environment') || process.env.DR_ENVIRONMENT_NAME,
    process.env.NODE_ENV,
  );
  const outputPath = path.resolve(
    process.cwd(),
    getStringArg(args, 'output') ||
      path.join(
        process.env.DR_BACKUP_ROOT || DISASTER_RECOVERY_DEFAULT_BACKUP_ROOT,
        'reports',
        environment,
        `storage-protection-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
      ),
  );
  const auditPath = path.resolve(
    process.cwd(),
    process.env.DR_BACKUP_ROOT || DISASTER_RECOVERY_DEFAULT_BACKUP_ROOT,
    'audit',
    'storage-protection.jsonl',
  );

  return {
    dryRun,
    triggerSource,
    requestedByUserId,
    companyId,
    limitPerSource,
    forceReplace,
    environment,
    outputPath,
    auditPath,
  };
}

async function runDryRun(options: StorageProtectionRunOptions): Promise<void> {
  const replicaRuntime = resolveReplicaStorageRuntimeConfig(process.env);
  const plan = {
    status: 'dry_run',
    environment: options.environment,
    triggerSource: options.triggerSource,
    companyId: options.companyId || null,
    limitPerSource: options.limitPerSource ?? null,
    forceReplace: options.forceReplace,
    outputPath: options.outputPath,
    source: resolveSourceStorageSummary(process.env),
    replica: {
      configured: replicaRuntime.configured,
      bucketName: replicaRuntime.bucketName,
      endpoint: replicaRuntime.endpoint,
      region: replicaRuntime.region,
      strategy: 'secondary_bucket_replication',
    },
    notes: [
      'Dry-run executado. Nenhum artefato foi copiado para o bucket secundário.',
      replicaRuntime.configured
        ? 'A réplica está configurada; a execução real vai depender de banco e storage principais acessíveis.'
        : 'A réplica ainda não está configurada. Defina DR_STORAGE_REPLICA_BUCKET e credenciais compatíveis para copiar os artefatos governados.',
    ],
  };

  await writeJsonFile(options.outputPath, plan);
  await appendAuditLog(options.auditPath, {
    event: 'dr_storage_protection_dry_run',
    status: 'dry_run',
    operation: 'storage_replication',
    timestamp: new Date().toISOString(),
    metadata: plan,
  });
  console.log(JSON.stringify(plan, null, 2));
}

async function runGovernedReplication(
  options: StorageProtectionRunOptions,
): Promise<void> {
  await withNestAppContext(
    {
      REDIS_DISABLED: process.env.REDIS_DISABLED || 'true',
      API_CRONS_DISABLED: process.env.API_CRONS_DISABLED || 'true',
    },
    async (app) => {
      const protectionService = app.get(
        DisasterRecoveryStorageProtectionService,
      );
      const report = await runWithSuperAdminContext(app, () =>
        protectionService.replicateGovernedArtifacts({
          dryRun: options.dryRun,
          triggerSource: options.triggerSource,
          requestedByUserId: options.requestedByUserId,
          artifactPath: options.outputPath,
          companyId: options.companyId,
          limitPerSource: options.limitPerSource,
          forceReplace: options.forceReplace,
        }),
      );

      await writeJsonFile(options.outputPath, report);
      await appendAuditLog(options.auditPath, {
        event: 'dr_storage_protection_completed',
        status: report.summary.failed > 0 ? 'partial' : 'success',
        operation: 'storage_replication',
        timestamp: new Date().toISOString(),
        metadata: {
          outputPath: options.outputPath,
          summary: report.summary,
          source: report.source,
          replica: report.replica,
        },
      });

      console.log(JSON.stringify(report.summary, null, 2));

      if (report.summary.failed > 0) {
        throw new Error(
          `Replicação governada terminou com ${report.summary.failed} item(ns) com falha.`,
        );
      }
    },
  );
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (getStringArg(args, 'trail') === 'manifest') {
    await runManifestStorageProtection(args);
    return;
  }
  const execute = hasFlag(args, 'execute');
  const dryRun = !execute || hasFlag(args, 'dry-run');

  if (hasFlag(args, 'synthetic-probe')) {
    await runSyntheticProbeMode({ execute, dryRun });
    return;
  }

  const options = resolveStorageProtectionRunOptions(args, dryRun);
  if (dryRun) {
    await runDryRun(options);
    return;
  }

  await runGovernedReplication(options);
}

export async function runCli(argv = process.argv.slice(2)): Promise<number> {
  const manifestTrail =
    getStringArg(parseCliArgs(argv), 'trail') === 'manifest';
  try {
    if (manifestTrail) logManifestStoragePhase('cli_started');
    await main(argv);
    return 0;
  } catch (error) {
    if (manifestTrail) {
      const failureClass = classifySafeStorageFailure(error);
      const failureSource = classifySafeStorageFailureSource(error);
      console.error(
        `[DR][STORAGE] status=failed DR_STORAGE_FAILURE_CLASS=${failureClass} DR_STORAGE_FAILURE_SOURCE=${failureSource}`,
      );
      return 1;
    }
    const auditPath = path.resolve(
      process.cwd(),
      process.env.DR_BACKUP_ROOT || DISASTER_RECOVERY_DEFAULT_BACKUP_ROOT,
      'audit',
      'storage-protection.jsonl',
    );

    await appendAuditLog(auditPath, {
      event: 'dr_storage_protection_failed',
      status: 'failed',
      operation: 'storage_replication',
      timestamp: new Date().toISOString(),
      metadata: {
        errorMessage:
          error instanceof Error ? error.message : 'storage_protection_failed',
      },
    });

    console.error(
      '[DR][STORAGE] Falha:',
      error instanceof Error ? error.message : error,
    );
    return 1;
  }
}

if (require.main === module) {
  runCli().then((exitCode) => {
    process.exitCode = exitCode;
  });
}
