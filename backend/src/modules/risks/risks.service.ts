import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Cache } from 'cache-manager';
import { EntityManager, FindOptionsWhere, Repository } from 'typeorm';
import { Risk } from './entities/risk.entity';
import { TenantService } from '../../shared/tenant/tenant.service';
import { BaseService } from '../../shared/base/base.service';
import { RiskHistory } from './entities/risk-history.entity';
import { RiskCalculationService } from '../../shared/services/risk-calculation.service';
import { RequestContext } from '../../shared/middleware/request-context.middleware';
import { AuditService } from '../audit-trail/audit.service';
import { AuditAction } from '../audit-trail/enums/audit-action.enum';
import {
  normalizeOffsetPagination,
  OffsetPage,
  toOffsetPage,
} from '../../shared/utils/offset-pagination.util';
import { normalizeOptionalSearchQuery } from '../../shared/utils/query-normalization.util';
import { escapeLikePattern } from '../../shared/utils/sql.util';

@Injectable()
export class RisksService extends BaseService<Risk> {
  private readonly risksLogger = new Logger(RisksService.name);
  private readonly catalogCacheTtlMs = 30 * 60 * 1000;

  constructor(
    @InjectRepository(Risk)
    private readonly risksRepository: Repository<Risk>,
    @InjectRepository(RiskHistory)
    private readonly risksHistoryRepository: Repository<RiskHistory>,
    private readonly riskCalculationService: RiskCalculationService,
    private readonly auditService: AuditService,
    @Inject(CACHE_MANAGER)
    private readonly cacheManager: Cache,
    tenantService: TenantService,
  ) {
    super(risksRepository, tenantService, 'Risco');
  }

  override async findAll(
    where: FindOptionsWhere<Risk> = {},
    options?: { take?: number; select?: (keyof Risk)[] },
  ): Promise<Risk[]> {
    const tenantId = this.tenantService.getTenantId();
    const hasFilters = Object.keys(where || {}).length > 0;
    if (!tenantId || hasFilters) {
      return super.findAll(where, options);
    }

    const cacheKey = this.buildCatalogCacheKey(tenantId);
    const variantKey = this.buildCatalogVariantKey(options);
    const cachedByVariant =
      await this.cacheManager.get<Record<string, Risk[]>>(cacheKey);
    const cachedVariant = cachedByVariant?.[variantKey];
    if (cachedVariant) {
      return cachedVariant;
    }

    const data = await this.risksRepository.find({
      where: { company_id: tenantId },
      ...(options?.take !== undefined ? { take: options.take } : { take: 500 }),
      ...(options?.select?.length ? { select: options.select } : {}),
      order: { nome: 'ASC' },
    });

    await this.cacheManager.set(
      cacheKey,
      {
        ...(cachedByVariant || {}),
        [variantKey]: data,
      },
      this.catalogCacheTtlMs,
    );

    return data;
  }

  // `create`, `update` e `remove` gravam o risco, o histórico (`risk_history`) e
  // o registro de auditoria na MESMA transação. Antes eram três gravações
  // independentes: uma falha depois da primeira devolvia 500 com o risco já
  // gravado (e, no `create`, convidava o usuário a reenviar e duplicar), e a
  // exclusão não registrava histórico nem auditoria. A cache do catálogo é
  // invalidada só depois do commit.

  override async create(data: Partial<Risk>): Promise<Risk> {
    const payload = this.normalizeRiskPayload(data);
    const tenantId = this.getTenantId('create');

    const created = await this.risksRepository.manager.transaction(
      async (manager) => {
        const risks = manager.getRepository(Risk);
        const risk = await risks.save(
          risks.create({
            ...this.sanitizeWritePayload(payload),
            company_id: tenantId,
          }),
        );

        await this.recordChange(manager, {
          risk,
          action: AuditAction.CREATE,
          before: null,
          after: this.toHistorySnapshot(risk),
          historyOld: {},
          historyNew: payload,
        });
        return risk;
      },
    );

    await this.invalidateCatalogCache(created.company_id);
    return created;
  }

  override async update(id: string, data: Partial<Risk>): Promise<Risk> {
    const payload = this.normalizeRiskPayload(data);
    const tenantId = this.getTenantId('update');

    const updated = await this.risksRepository.manager.transaction(
      async (manager) => {
        const risks = manager.getRepository(Risk);
        // Lê com lock: o `old_value` do histórico é exatamente o estado que
        // esta transação substitui, mesmo com duas edições simultâneas.
        const current = await this.findForUpdate(manager, id, tenantId);
        const before = this.toHistorySnapshot(current);

        risks.merge(current, this.sanitizeWritePayload(payload));
        const risk = await risks.save(current);
        const after = this.toHistorySnapshot(risk);

        await this.recordChange(manager, {
          risk,
          action: AuditAction.UPDATE,
          before,
          after,
          historyOld: before,
          historyNew: after,
        });
        return risk;
      },
    );

    await this.invalidateCatalogCache(updated.company_id);
    return updated;
  }

  override async remove(id: string): Promise<void> {
    const tenantId = this.getTenantId('remove');

    const removed = await this.risksRepository.manager.transaction(
      async (manager) => {
        const current = await this.findForUpdate(manager, id, tenantId);
        const before = this.toHistorySnapshot(current);

        // Soft delete: riscos são referenciados por documentos de SST já
        // emitidos (apr_risks); ver BaseService.remove.
        await manager.getRepository(Risk).softDelete(id);

        await this.recordChange(manager, {
          risk: current,
          action: AuditAction.DELETE,
          before,
          after: null,
          historyOld: before,
          historyNew: { removed: true },
        });
        return current;
      },
    );

    await this.invalidateCatalogCache(removed.company_id);
  }

  /** Lê o risco do tenant atual com `FOR UPDATE` dentro da transação. */
  private async findForUpdate(
    manager: EntityManager,
    id: string,
    tenantId: string,
  ): Promise<Risk> {
    const risk = await manager.getRepository(Risk).findOne({
      where: { id, company_id: tenantId },
      lock: { mode: 'pessimistic_write' },
      loadEagerRelations: false,
    });
    if (!risk) {
      throw new NotFoundException(`${this.entityName} não encontrado(a).`);
    }
    return risk;
  }

  /** Grava histórico e auditoria na transação do chamador. */
  private async recordChange(
    manager: EntityManager,
    input: {
      risk: Risk;
      action: AuditAction;
      before: Record<string, unknown> | null;
      after: Record<string, unknown> | null;
      historyOld: Record<string, unknown>;
      historyNew: Record<string, unknown>;
    },
  ): Promise<void> {
    const history = manager.getRepository(RiskHistory);
    await history.save(
      history.create({
        risk_id: input.risk.id,
        changed_by: RequestContext.getUserId(),
        old_value: input.historyOld,
        new_value: input.historyNew,
      }),
    );
    await this.auditService.log(
      {
        userId: RequestContext.getUserId() || 'system',
        action: input.action,
        entity: 'Risk',
        entityId: input.risk.id,
        changes: { before: input.before, after: input.after },
        ip: (RequestContext.get('ip') as string) || 'unknown',
        userAgent: RequestContext.get('userAgent') || 'unknown',
        companyId: this.getTenantId(),
      },
      { manager },
    );
  }

  async findPaginated(opts?: {
    page?: number;
    limit?: number;
    search?: string;
  }): Promise<OffsetPage<Risk>> {
    const tenantId = this.getTenantId('findPaginated');
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    const query = this.risksRepository
      .createQueryBuilder('risk')
      .orderBy('risk.created_at', 'DESC')
      .skip(skip)
      .take(limit);

    query
      .where('risk.company_id = :tenantId', { tenantId })
      .andWhere('risk.deleted_at IS NULL');

    const searchTerm = normalizeOptionalSearchQuery(opts?.search);
    if (searchTerm) {
      const search = `%${escapeLikePattern(searchTerm.toLowerCase())}%`;
      const clause = `(
        LOWER(risk.nome) LIKE :search
        OR LOWER(COALESCE(risk.categoria, '')) LIKE :search
        OR LOWER(COALESCE(risk.descricao, '')) LIKE :search
      )`;
      query.andWhere(clause, { search });
    }

    const [data, total] = await query.getManyAndCount();
    return toOffsetPage(data, total, page, limit);
  }

  private normalizeRiskPayload(data: Partial<Risk>): Partial<Risk> {
    const probability = data.probability ?? null;
    const severity = data.severity ?? null;
    const exposure = data.exposure ?? null;
    const initialRisk = this.riskCalculationService.calculateScore(
      probability,
      severity,
      exposure,
    );
    const inferredResidual =
      data.residual_risk ||
      this.riskCalculationService.classifyByScore(initialRisk) ||
      null;

    return {
      ...data,
      probability,
      severity,
      exposure,
      initial_risk: initialRisk,
      residual_risk: inferredResidual,
      control_evidence: Boolean(data.control_evidence),
    };
  }

  private toHistorySnapshot(risk: Risk): Record<string, unknown> {
    return {
      id: risk.id,
      nome: risk.nome,
      categoria: risk.categoria,
      probability: risk.probability,
      severity: risk.severity,
      exposure: risk.exposure,
      initial_risk: risk.initial_risk,
      residual_risk: risk.residual_risk,
      control_hierarchy: risk.control_hierarchy,
      evidence_photo: risk.evidence_photo,
      evidence_document: risk.evidence_document,
      control_description: risk.control_description,
      control_evidence: risk.control_evidence,
      status: risk.status,
      updated_at: risk.updated_at,
    };
  }

  private buildCatalogCacheKey(tenantId: string): string {
    return `catalog:risks:${tenantId}`;
  }

  private buildCatalogVariantKey(options?: {
    take?: number;
    select?: (keyof Risk)[];
  }): string {
    const take = options?.take ?? 500;
    const select = Array.isArray(options?.select)
      ? options.select
          .map((field) => String(field))
          .sort()
          .join(',')
      : '';
    return `take:${take}|select:${select || '*'}`;
  }

  private async invalidateCatalogCache(
    tenantId?: string | null,
  ): Promise<void> {
    if (!tenantId) {
      return;
    }
    // Best-effort: roda DEPOIS do commit, então uma falha do cache (Redis fora)
    // não pode transformar uma escrita já confirmada em 500 (o que, no
    // `create`, convida o usuário a reenviar). Na pior hipótese o catálogo fica
    // desatualizado até o TTL expirar.
    try {
      await this.cacheManager.del(this.buildCatalogCacheKey(tenantId));
    } catch (error) {
      this.risksLogger.warn({
        event: 'risk_catalog_cache_invalidation_failed',
        tenantId,
        errorName: error instanceof Error ? error.name : 'unknown_error',
      });
    }
  }
}
