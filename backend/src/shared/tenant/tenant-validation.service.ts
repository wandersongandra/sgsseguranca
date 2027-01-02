import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  UnauthorizedException,
} from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { PrivilegedDbService } from '../database/privileged-db.service';

/**
 * Vale para cada camada. Um processo pode ler o cache compartilhado no último
 * instante dele e ainda guardar a resposta na memória: entre suspender uma
 * empresa e ela parar de entrar em todos os processos passam até 60 s.
 */
const TENANT_VALIDATION_CACHE_TTL_MS = 30_000;
const DEFAULT_TENANT_VALIDATION_WARMUP_DELAY_MS = 5000;
const DEFAULT_TENANT_VALIDATION_WARMUP_COMPANY_LIMIT = 50;

@Injectable()
export class TenantValidationService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(TenantValidationService.name);
  private readonly localValidTenants = new Map<string, number>();
  private readonly inFlight = new Map<string, Promise<void>>();
  private warmupTimer?: NodeJS.Timeout;

  constructor(
    @Inject(CACHE_MANAGER)
    private readonly cacheManager: Cache,
    private readonly privilegedDb: PrivilegedDbService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.TENANT_VALIDATION_WARMUP_ENABLED === 'false') {
      return;
    }

    const delayMs = this.getNumberEnv(
      'TENANT_VALIDATION_WARMUP_DELAY_MS',
      DEFAULT_TENANT_VALIDATION_WARMUP_DELAY_MS,
    );

    this.clearWarmupTimer();
    this.warmupTimer = setTimeout(() => {
      this.warmupTimer = undefined;
      void this.warmActiveTenants().catch((error) => {
        this.logger.warn({
          event: 'tenant_validation_warmup_failed',
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      });
    }, delayMs);
    this.warmupTimer.unref();
  }

  onModuleDestroy(): void {
    this.clearWarmupTimer();
  }

  async assertTenantIsValid(companyId: string): Promise<void> {
    if (!this.isUuid(companyId)) {
      throw new UnauthorizedException(
        'Contexto de empresa inválido. Faça login novamente.',
      );
    }

    if (this.isLocallyValid(companyId)) {
      return;
    }

    const cacheKey = this.getCacheKey(companyId);
    const cached = await this.readDistributedCache(cacheKey);
    if (cached) {
      this.markLocallyValid(companyId);
      return;
    }

    const existing = this.inFlight.get(companyId);
    if (existing) {
      return existing;
    }

    const validationPromise = this.loadAndCacheTenant(companyId).finally(() => {
      this.inFlight.delete(companyId);
    });
    this.inFlight.set(companyId, validationPromise);
    return validationPromise;
  }

  async primeValidTenants(companyIds: string[]): Promise<void> {
    const validCompanyIds = [
      ...new Set(companyIds.filter((value) => this.isUuid(value))),
    ];
    if (validCompanyIds.length === 0) {
      return;
    }

    await Promise.all(
      validCompanyIds.map(async (companyId) => {
        this.markLocallyValid(companyId);
        try {
          await this.cacheManager.set(
            this.getCacheKey(companyId),
            true,
            TENANT_VALIDATION_CACHE_TTL_MS,
          );
        } catch {
          // melhor esforço
        }
      }),
    );
  }

  private async warmActiveTenants(): Promise<void> {
    const companyLimit = this.getNumberEnv(
      'TENANT_VALIDATION_WARMUP_COMPANY_LIMIT',
      DEFAULT_TENANT_VALIDATION_WARMUP_COMPANY_LIMIT,
    );

    this.logger.log({
      event: 'tenant_validation_warmup_started',
      companyLimit,
    });

    const companies = await this.loadActiveTenantIds(companyLimit);

    await this.primeValidTenants(companies);

    this.logger.log({
      event: 'tenant_validation_warmup_finished',
      companyCount: companies.length,
    });
  }

  private async loadAndCacheTenant(companyId: string): Promise<void> {
    const company = await this.loadActiveTenant(companyId);

    if (!company) {
      throw new UnauthorizedException(
        'Contexto de empresa inválido. Faça login novamente ou selecione uma empresa válida.',
      );
    }

    this.markLocallyValid(companyId);

    try {
      await this.cacheManager.set(
        this.getCacheKey(companyId),
        true,
        TENANT_VALIDATION_CACHE_TTL_MS,
      );
    } catch {
      // melhor esforço
    }
  }

  private async loadActiveTenant(companyId: string): Promise<string | null> {
    const sql = `SELECT id
       FROM companies
      WHERE id = $1
        AND status = true
        AND (
          account_status = 'active'
          OR (
            account_status = 'trialing'
            AND (trial_ends_at IS NULL OR trial_ends_at > now())
          )
        )
      LIMIT 1`;

    return this.privilegedDb.withRequiredPrivilegedClient(
      'tenant_validation',
      async (client) => {
        await client.query('BEGIN READ ONLY');
        try {
          await client.query("SET LOCAL app.is_super_admin = 'true'");
          const result = await client.query<{ id: string }>(sql, [companyId]);
          await client.query('COMMIT');
          return result.rows[0]?.id ?? null;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      },
    );
  }

  private async loadActiveTenantIds(limit: number): Promise<string[]> {
    const sql = `SELECT id
       FROM companies
      WHERE status = true
        AND (
          account_status = 'active'
          OR (
            account_status = 'trialing'
            AND (trial_ends_at IS NULL OR trial_ends_at > now())
          )
        )
      ORDER BY created_at DESC
      LIMIT $1`;

    return this.privilegedDb.withRequiredPrivilegedClient(
      'tenant_validation_warmup',
      async (client) => {
        await client.query('BEGIN READ ONLY');
        try {
          await client.query("SET LOCAL app.is_super_admin = 'true'");
          const result = await client.query<{ id: string }>(sql, [limit]);
          await client.query('COMMIT');
          return result.rows.map((row) => row.id);
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      },
    );
  }

  private async readDistributedCache(cacheKey: string): Promise<boolean> {
    try {
      return (await this.cacheManager.get<boolean>(cacheKey)) === true;
    } catch {
      return false;
    }
  }

  private markLocallyValid(companyId: string): void {
    this.localValidTenants.set(
      companyId,
      Date.now() + TENANT_VALIDATION_CACHE_TTL_MS,
    );
  }

  private isLocallyValid(companyId: string): boolean {
    const expiresAt = this.localValidTenants.get(companyId);
    if (!expiresAt) {
      return false;
    }

    if (expiresAt <= Date.now()) {
      this.localValidTenants.delete(companyId);
      return false;
    }

    return true;
  }

  private getCacheKey(companyId: string): string {
    return `tenant:valid:${companyId}`;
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

  private clearWarmupTimer(): void {
    if (!this.warmupTimer) {
      return;
    }
    clearTimeout(this.warmupTimer);
    this.warmupTimer = undefined;
  }
}
