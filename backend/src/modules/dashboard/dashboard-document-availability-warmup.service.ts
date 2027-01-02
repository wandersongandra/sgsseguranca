import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrivilegedDbService } from '../../shared/database/privileged-db.service';
import { DashboardDocumentAvailabilitySnapshotService } from './dashboard-document-availability-snapshot.service';
import { DashboardDocumentPendenciesService } from './dashboard-document-pendencies.service';
import { TenantService } from '../../shared/tenant/tenant.service';

const DEFAULT_WARMUP_DELAY_MS = 15_000;
const DEFAULT_WARMUP_COMPANY_LIMIT = 25;
const DEFAULT_WARMUP_CONCURRENCY = 3;

@Injectable()
export class DashboardDocumentAvailabilityWarmupService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(
    DashboardDocumentAvailabilityWarmupService.name,
  );
  private inFlightWarmup: Promise<void> | null = null;
  private warmupTimer: NodeJS.Timeout | null = null;
  private destroyed = false;

  constructor(
    private readonly privilegedDb: PrivilegedDbService,
    private readonly snapshotService: DashboardDocumentAvailabilitySnapshotService,
    private readonly documentPendenciesService: DashboardDocumentPendenciesService,
    private readonly tenantService: TenantService,
  ) {}

  /** Trabalho por empresa roda no contexto do tenant (RLS dos snapshots). */
  private runInCompanyScope<T>(
    companyId: string,
    callback: () => Promise<T>,
  ): Promise<T> {
    return Promise.resolve(
      this.tenantService.run(
        { companyId, isSuperAdmin: false, siteScope: 'all' },
        callback,
      ),
    );
  }

  onApplicationBootstrap(): void {
    if (
      process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_ENABLED === 'false'
    ) {
      this.logger.warn(
        'Dashboard document availability warmup disabled (DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_ENABLED=false)',
      );
      return;
    }

    const delayMs = this.getNumberEnv(
      'DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_DELAY_MS',
      DEFAULT_WARMUP_DELAY_MS,
    );

    this.warmupTimer = setTimeout(() => {
      this.warmupTimer = null;
      if (this.destroyed) {
        return;
      }
      void this.warm().catch((error) => {
        this.logger.error(
          `Failed to warm dashboard document availability snapshots: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    }, delayMs);
    this.warmupTimer.unref();
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    if (this.warmupTimer) {
      clearTimeout(this.warmupTimer);
      this.warmupTimer = null;
    }
  }

  async warm(): Promise<void> {
    if (this.destroyed) {
      return;
    }

    if (this.inFlightWarmup) {
      return this.inFlightWarmup;
    }

    const warmupPromise = this.runWarmup().finally(() => {
      this.inFlightWarmup = null;
    });
    this.inFlightWarmup = warmupPromise;
    await warmupPromise;
  }

  async primeCompanies(companyIds: string[]): Promise<void> {
    const uniqueCompanyIds = [
      ...new Set(companyIds.filter((value) => this.isUuid(value))),
    ];
    if (uniqueCompanyIds.length === 0) {
      return;
    }

    const concurrency = this.getNumberEnv(
      'DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_CONCURRENCY',
      DEFAULT_WARMUP_CONCURRENCY,
    );

    await this.mapWithConcurrency(
      uniqueCompanyIds,
      concurrency,
      async (companyId) => {
        await this.runInCompanyScope(companyId, async () => {
          await this.snapshotService.ensureSnapshotsAvailable({
            companyId,
            shouldCollect: true,
          });
          await this.documentPendenciesService.warmPreparedBaseCache({
            companyId,
          });
        });
      },
    );
  }

  private async runWarmup(): Promise<void> {
    const companyLimit = this.getNumberEnv(
      'DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_COMPANY_LIMIT',
      DEFAULT_WARMUP_COMPANY_LIMIT,
    );
    const concurrency = this.getNumberEnv(
      'DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_CONCURRENCY',
      DEFAULT_WARMUP_CONCURRENCY,
    );

    this.logger.log({
      event: 'dashboard_document_availability_warmup_started',
      companyLimit,
      concurrency,
    });

    const companyIds = await this.resolveWarmupCompanyIds(companyLimit);
    await this.mapWithConcurrency(
      companyIds,
      concurrency,
      async (companyId) => {
        try {
          await this.runInCompanyScope(companyId, async () => {
            await this.snapshotService.ensureSnapshotsAvailable({
              companyId,
              shouldCollect: true,
            });
            await this.documentPendenciesService.warmPreparedBaseCache({
              companyId,
            });
          });
        } catch (error) {
          this.logger.warn({
            event: 'dashboard_document_availability_warmup_company_failed',
            companyId,
            errorMessage:
              error instanceof Error ? error.message : String(error),
          });
        }
      },
    );

    this.logger.log({
      event: 'dashboard_document_availability_warmup_finished',
      companyCount: companyIds.length,
    });
  }

  /**
   * Primeiro as empresas com gente usando agora, depois as mais novas. Passa
   * pela conexão privilegiada: a da aplicação só enxerga uma empresa por vez, e
   * aqui leria zero linhas sem erro.
   */
  private resolveWarmupCompanyIds(companyLimit: number): Promise<string[]> {
    return this.privilegedDb.withRequiredPrivilegedClient(
      'dashboard_warmup_companies',
      async (client) => {
        // Sem a marca, o banco esconde as sessões, e a ordem seria só por data.
        await client.query('BEGIN READ ONLY');
        await client.query("SET LOCAL app.is_super_admin = 'true'");
        try {
          const { rows } = await client.query<{ id: string }>(
            `SELECT c.id FROM companies c
             LEFT JOIN user_sessions s ON s.company_id = c.id
               AND s.is_active AND s.revoked_at IS NULL AND s.expires_at > now()
            WHERE c.status AND c.deleted_at IS NULL
            GROUP BY c.id
            ORDER BY max(s.last_active) DESC NULLS LAST, c.created_at DESC
            LIMIT $1`,
            [companyLimit],
          );
          return rows.map(({ id }) => id);
        } finally {
          await client.query('ROLLBACK');
        }
      },
    );
  }

  private getNumberEnv(name: string, fallback: number): number {
    const raw = process.env[name];
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed > 0
      ? Math.floor(parsed)
      : fallback;
  }

  private isUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  private async mapWithConcurrency<T>(
    values: T[],
    limit: number,
    worker: (value: T, index: number) => Promise<void>,
  ): Promise<void> {
    if (values.length === 0) {
      return;
    }

    const normalizedLimit = Math.max(1, Math.floor(limit));
    let nextIndex = 0;

    await Promise.all(
      Array.from(
        { length: Math.min(normalizedLimit, values.length) },
        async () => {
          while (true) {
            const currentIndex = nextIndex++;
            if (currentIndex >= values.length) {
              return;
            }

            await worker(values[currentIndex], currentIndex);
          }
        },
      ),
    );
  }
}
