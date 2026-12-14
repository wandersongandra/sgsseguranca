import * as path from 'path';
import { DataSource } from 'typeorm';
import { DisasterRecoveryExecutionService } from '../src/modules/disaster-recovery/disaster-recovery-execution.service';
import { DisasterRecoveryIntegrityService } from '../src/modules/disaster-recovery/disaster-recovery-integrity.service';
import { DISASTER_RECOVERY_DEFAULT_BACKUP_ROOT } from '../src/modules/disaster-recovery/disaster-recovery.constants';
import { resolveDisasterRecoveryEnvironment } from '../src/modules/disaster-recovery/disaster-recovery.util';
import {
  appendAuditLog,
  getStringArg,
  hasFlag,
  parseCliArgs,
  runWithSuperAdminContext,
  sanitizeOperatorPath,
  sanitizePathSegment,
  withNestAppContext,
  writeJsonFile,
} from './disaster-recovery/common';

function resolveEphemeralRestoreDatabaseUrl(env: NodeJS.ProcessEnv): string {
  if (env.NODE_ENV !== 'test') throw new Error('scan_target_not_ephemeral');
  const value = env.DR_RESTORE_DATABASE_URL?.trim();
  if (!value) throw new Error('restore_database_url_missing');
  const parsed = new URL(value);
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    !['localhost', '127.0.0.1', '::1'].includes(host) ||
    !/^sgs_dr_restore(?:_[a-z0-9_-]+)?$/.test(database) ||
    decodeURIComponent(parsed.username) !== 'postgres'
  ) {
    throw new Error('scan_target_not_ephemeral');
  }
  return value;
}

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function escapeMarkdownLabel(value: string): string {
  return value.replace(/[\r\n]/g, ' ').replace(/[\\`|]/g, '\\$&');
}

async function runManifestScan(): Promise<void> {
  const databaseUrl = resolveEphemeralRestoreDatabaseUrl(process.env);
  const tableCounts: Array<{ table: string; rows: number }> = [];
  let status: 'success' | 'failed' = 'success';
  let issueCounts = { critical: 0, high: 0, medium: 0, low: 0 };

  await withNestAppContext(
    {
      DATABASE_URL: databaseUrl,
      DR_RESTORE_DATABASE_URL: undefined,
      DATABASE_ADMIN_URL: undefined,
      DATABASE_MIGRATION_URL: undefined,
      DATABASE_DIRECT_URL: undefined,
      DATABASE_PUBLIC_URL: undefined,
      DATABASE_READ_REPLICA_URL: undefined,
      DATABASE_HOST: undefined,
      DATABASE_USER: undefined,
      DATABASE_PASSWORD: undefined,
      DATABASE_NAME: undefined,
      DATABASE_SSL: 'false',
      DATABASE_SSL_ALLOW_INSECURE: undefined,
      REDIS_DISABLED: 'true',
      API_CRONS_DISABLED: 'true',
    },
    async (app) => {
      const dataSource = app.get(DataSource);
      const integrityService = app.get(DisasterRecoveryIntegrityService);
      const relations = (await dataSource.query(`
        SELECT schemaname, tablename
          FROM pg_catalog.pg_tables
         WHERE schemaname <> 'information_schema'
           AND schemaname !~ '^pg_'
         ORDER BY schemaname, tablename
      `)) as Array<{ schemaname: string; tablename: string }>;
      for (const relation of relations) {
        const countRows = (await dataSource.query(
          `SELECT count(*)::bigint AS rows FROM ${quoteIdentifier(relation.schemaname)}.${quoteIdentifier(relation.tablename)}`,
        )) as Array<{ rows: string | number }>;
        tableCounts.push({
          table: `${relation.schemaname}.${relation.tablename}`,
          rows: Number(countRows[0]?.rows || 0),
        });
      }

      const report = await runWithSuperAdminContext(app, () =>
        integrityService.scan({
          verifyHashes: false,
          includeOrphans: false,
        }),
      );
      issueCounts = {
        critical: report.summary.criticalIssues,
        high: report.summary.highIssues,
        medium: report.summary.mediumIssues,
        low: report.summary.lowIssues,
      };
      if (issueCounts.critical > 0 || issueCounts.high > 0) status = 'failed';
    },
    { logger: false },
  );

  const summary = { status, issueCounts, tableCounts };
  const text = [
    '### DR restore integrity scan',
    '',
    `- Status: \`${status}\``,
    `- Issues: critical=${issueCounts.critical}, high=${issueCounts.high}, medium=${issueCounts.medium}, low=${issueCounts.low}`,
    '- Restored rows by table:',
    ...tableCounts.map(
      ({ table, rows }) => `  - ${escapeMarkdownLabel(table)}: ${rows}`,
    ),
    '',
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) {
    await import('fs/promises').then(({ appendFile }) =>
      appendFile(process.env.GITHUB_STEP_SUMMARY!, text, 'utf8'),
    );
  }
  console.log(JSON.stringify(summary));
  if (status !== 'success') throw new Error('integrity_scan_failed');
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (getStringArg(args, 'trail') === 'manifest') {
    await runManifestScan();
    return;
  }
  const dryRun = hasFlag(args, 'dry-run');
  const verifyHashes = hasFlag(args, 'verify-hashes');
  const includeOrphans = hasFlag(args, 'include-orphans');
  const limitPerSourceValue = getStringArg(args, 'limit-per-source');
  const limitPerSource =
    limitPerSourceValue && Number.isFinite(Number(limitPerSourceValue))
      ? Number(limitPerSourceValue)
      : undefined;
  const triggerSource = getStringArg(args, 'trigger-source') || 'manual';
  const requestedByUserId = getStringArg(args, 'requested-by-user-id');
  const companyId = getStringArg(args, 'company-id');
  const environment = resolveDisasterRecoveryEnvironment(
    getStringArg(args, 'environment') || process.env.DR_ENVIRONMENT_NAME,
    process.env.NODE_ENV,
  );
  const outputPath = path.resolve(
    process.cwd(),
    sanitizeOperatorPath(
      getStringArg(args, 'output') ||
        path.join(
          sanitizeOperatorPath(
            process.env.DR_BACKUP_ROOT || DISASTER_RECOVERY_DEFAULT_BACKUP_ROOT,
          ),
          'reports',
          sanitizePathSegment(environment),
          `integrity-scan-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
        ),
    ),
  );
  const auditPath = path.resolve(
    process.cwd(),
    sanitizeOperatorPath(
      process.env.DR_BACKUP_ROOT || DISASTER_RECOVERY_DEFAULT_BACKUP_ROOT,
    ),
    'audit',
    'integrity-scan.jsonl',
  );

  if (dryRun) {
    const plan = {
      status: 'dry_run',
      environment,
      companyId: companyId || null,
      verifyHashes,
      includeOrphans,
      limitPerSource: limitPerSource ?? null,
      outputPath,
      notes: [
        'Dry-run executado. Nenhuma consulta ao banco/storage foi realizada.',
        'Para validação pós-restore real, execute sem --dry-run apontando o ambiente para o banco restaurado.',
      ],
    };
    await writeJsonFile(outputPath, plan);
    await appendAuditLog(auditPath, {
      event: 'dr_integrity_scan_dry_run',
      status: 'dry_run',
      operation: 'integrity_scan',
      timestamp: new Date().toISOString(),
      metadata: plan,
    });
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  await withNestAppContext(
    {
      REDIS_DISABLED: process.env.REDIS_DISABLED || 'true',
      API_CRONS_DISABLED: process.env.API_CRONS_DISABLED || 'true',
    },
    async (app) => {
      const executionService = app.get(DisasterRecoveryExecutionService);
      const integrityService = app.get(DisasterRecoveryIntegrityService);

      const execution = await runWithSuperAdminContext(app, async () =>
        executionService.startExecution({
          operationType: 'integrity_scan',
          scope: includeOrphans ? 'storage' : 'system',
          environment,
          triggerSource,
          requestedByUserId,
          artifactPath: outputPath,
          metadata: {
            companyId: companyId || null,
            verifyHashes,
            includeOrphans,
            limitPerSource: limitPerSource ?? null,
          },
        }),
      );

      try {
        const report = await runWithSuperAdminContext(app, () =>
          integrityService.scan({
            companyId,
            verifyHashes,
            includeOrphans,
            limitPerSource,
          }),
        );

        await writeJsonFile(outputPath, report);
        await runWithSuperAdminContext(app, async () =>
          executionService.finalizeExecution(execution.id, {
            status:
              report.summary.criticalIssues > 0 || report.summary.highIssues > 0
                ? 'partial'
                : 'success',
            artifactPath: outputPath,
            metadata: {
              summary: report.summary,
            },
          }),
        );

        await appendAuditLog(auditPath, {
          event: 'dr_integrity_scan_completed',
          status:
            report.summary.criticalIssues > 0 || report.summary.highIssues > 0
              ? 'partial'
              : 'success',
          operation: 'integrity_scan',
          timestamp: new Date().toISOString(),
          metadata: {
            outputPath,
            summary: report.summary,
          },
        });

        console.log(JSON.stringify(report.summary, null, 2));
      } catch (error) {
        await runWithSuperAdminContext(app, async () =>
          executionService.finalizeExecution(execution.id, {
            status: 'failed',
            artifactPath: outputPath,
            errorMessage:
              error instanceof Error ? error.message : 'integrity_scan_failed',
          }),
        );
        await appendAuditLog(auditPath, {
          event: 'dr_integrity_scan_failed',
          status: 'failed',
          operation: 'integrity_scan',
          timestamp: new Date().toISOString(),
          metadata: {
            outputPath,
            errorMessage: error instanceof Error ? error.message : 'unknown',
          },
        });
        throw error;
      }
    },
  );
}

if (require.main === module) {
  main()
    .then(() => {
      process.exit(0);
    })
    .catch((error) => {
      const manifestMode =
        getStringArg(parseCliArgs(process.argv.slice(2)), 'trail') ===
        'manifest';
      console.error(
        manifestMode
          ? '[DR][SCAN] Falha: status=failed'
          : `[DR][SCAN] Falha: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      process.exit(1);
    });
}
