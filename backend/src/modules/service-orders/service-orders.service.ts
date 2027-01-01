import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import {
  DOCUMENT_NUMBER_MAX_ATTEMPTS,
  waitBeforeDocumentNumberRetry,
} from '../../shared/utils/document-number-retry.util';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { jsonToExcelBuffer } from '../../shared/utils/excel.util';
import { ServiceOrder } from './entities/service-order.entity';
import { User } from '../users/entities/user.entity';
import { Site } from '../sites/entities/site.entity';
import { assertActiveCatalogEntityId } from '../../shared/utils/document-catalog.util';
import { lockAndAssertRowVersion } from '../../shared/database/row-version.util';
import { CreateServiceOrderDto } from './dto/create-service-order.dto';
import { UpdateServiceOrderDto } from './dto/update-service-order.dto';
import { TenantService } from '../../shared/tenant/tenant.service';
import { readFromMasterAcrossCompanySites } from '../../shared/tenant/read-across-company-sites';
import { assertTenantOwnedUserReference } from '../../shared/tenant/assert-tenant-owned-user-reference';
import {
  ResolvedSiteAccessScope,
  isSiteVisibleToScope,
  resolveSiteAccessScopeFromTenantService,
} from '../../shared/tenant/site-access-scope.util';
import {
  normalizeOffsetPagination,
  OffsetPage,
  toOffsetPage,
} from '../../shared/utils/offset-pagination.util';
import { dropStaleRelations } from '../../shared/database/stale-relations.util';

const ALLOWED_STATUS_TRANSITIONS: Record<string, string[]> = {
  ativo: ['concluido', 'cancelado'],
  concluido: [],
  cancelado: [],
};

const SERVICE_ORDER_UPDATABLE_FIELDS = [
  'titulo',
  'descricao_atividades',
  'riscos_identificados',
  'epis_necessarios',
  'responsabilidades',
  'status',
  'data_emissao',
  'data_inicio',
  'data_fim_previsto',
  'responsavel_id',
] as const;

function applyDefinedServiceOrderUpdates(
  order: ServiceOrder,
  dto: UpdateServiceOrderDto,
  siteId?: string | null,
): void {
  const target = order as unknown as Record<string, unknown>;
  for (const field of SERVICE_ORDER_UPDATABLE_FIELDS) {
    if (dto[field] !== undefined) {
      target[field] = dto[field];
    }
  }
  if (siteId !== undefined) {
    target.site_id = siteId;
  }
}

const STATUS_LABEL: Record<string, string> = {
  ativo: 'Ativo',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

@Injectable()
export class ServiceOrdersService {
  private readonly logger = new Logger(ServiceOrdersService.name);

  constructor(
    @InjectRepository(ServiceOrder)
    private readonly serviceOrdersRepository: Repository<ServiceOrder>,
    private readonly tenantService: TenantService,
    @Optional()
    @InjectRepository(Site)
    private readonly sitesRepository?: Repository<Site>,
  ) {}

  private getTenantIdOrThrow(): string {
    const tenantId = this.tenantService.getTenantId();
    if (!tenantId) {
      throw new UnauthorizedException(
        'Contexto de empresa não identificado para ordens de serviço.',
      );
    }
    return tenantId;
  }

  private getSiteAccessScopeOrThrow(): ResolvedSiteAccessScope {
    return resolveSiteAccessScopeFromTenantService(
      this.tenantService,
      'ordens de serviço',
    );
  }

  private resolveWritableSiteId(
    siteId: string | null | undefined,
    scope: ResolvedSiteAccessScope,
  ): string | null | undefined {
    if (scope.hasCompanyWideAccess) {
      return siteId;
    }
    if (siteId && !scope.siteIds.includes(siteId)) {
      throw new ForbiddenException('Obra fora do escopo do usuário atual.');
    }
    return siteId ?? scope.siteId;
  }

  private async generateNumero(companyId: string): Promise<string> {
    const now = new Date();
    const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const prefix = `OS-${yyyymm}-`;
    // A sequência é extraída e comparada como NÚMERO. `MAX()` sobre a coluna
    // texto falha ao cruzar uma fronteira de dígitos ('OS-…-999' > 'OS-…-1000'
    // na ordem lexicográfica): a partir da 1000ª OS do mês o máximo voltava a
    // 999 e todo `create` seguinte recalculava um número já existente. Mesma
    // abordagem de `RdosService.generateNumero`. Sufixos não numéricos (números
    // importados) contam como 0 em vez de quebrar a geração.
    // `withDeleted`: o número de uma OS excluída não pode ser emitido de novo, e
    // o TypeORM filtra a exclusão lógica também em `createQueryBuilder`.
    const rows = await readFromMasterAcrossCompanySites(
      this.serviceOrdersRepository.manager.connection,
      this.tenantService,
      companyId,
      (qr) =>
        this.serviceOrdersRepository
          .createQueryBuilder('so')
          .setQueryRunner(qr)
          .withDeleted()
          .select('so.numero', 'numero')
          .where('so.company_id = :companyId', { companyId })
          .andWhere('so.numero LIKE :prefix', { prefix: `${prefix}%` })
          .getRawMany<{ numero: string }>(),
    );
    const lastSeq = rows.reduce((max, row) => {
      const seq = Number(row.numero.slice(prefix.length)) || 0;
      return seq > max ? seq : max;
    }, 0);
    return `${prefix}${String(lastSeq + 1).padStart(3, '0')}`;
  }

  private isDuplicateNumeroError(error: unknown): boolean {
    if (error instanceof QueryFailedError) {
      const driverError = (
        error as QueryFailedError & { driverError?: unknown }
      ).driverError as
        | {
            code?: string;
            constraint?: string;
            detail?: string;
          }
        | undefined;

      if (driverError?.code === '23505') {
        const constraint = String(
          driverError.constraint || driverError.detail || '',
        ).toLowerCase();
        return constraint.includes('uq_service_orders_company_numero');
      }
    }

    const message =
      error instanceof Error
        ? error.message.toLowerCase()
        : typeof error === 'string'
          ? error.toLowerCase()
          : '';

    return (
      message.includes('uq_service_orders_company_numero') ||
      message.includes('duplicate key')
    );
  }

  async create(dto: CreateServiceOrderDto): Promise<ServiceOrder> {
    const scope = this.getSiteAccessScopeOrThrow();
    const companyId = scope.companyId;
    if (dto.company_id !== undefined) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }
    const siteId = this.resolveWritableSiteId(dto.site_id, scope);
    if (siteId && this.sitesRepository) {
      await assertActiveCatalogEntityId(
        this.sitesRepository,
        companyId,
        siteId,
        'Obra/setor',
      );
    }
    await assertTenantOwnedUserReference(
      this.serviceOrdersRepository.manager.getRepository(User),
      dto.responsavel_id,
      scope,
    );

    // O número é gerado pelo servidor (lê o maior existente e soma 1), então
    // duas criações simultâneas podem calcular o mesmo valor e uma delas
    // esbarra no índice único. Isso não é um erro do usuário: recalcula e tenta
    // de novo, algumas vezes, antes de desistir.
    for (
      let attempt = 1;
      attempt <= DOCUMENT_NUMBER_MAX_ATTEMPTS;
      attempt += 1
    ) {
      const numero = await this.generateNumero(companyId);
      const order = this.serviceOrdersRepository.create({
        numero,
        titulo: dto.titulo,
        descricao_atividades: dto.descricao_atividades,
        riscos_identificados: dto.riscos_identificados ?? null,
        epis_necessarios: dto.epis_necessarios ?? null,
        responsabilidades: dto.responsabilidades ?? null,
        data_emissao: dto.data_emissao,
        data_inicio: dto.data_inicio,
        data_fim_previsto: dto.data_fim_previsto,
        responsavel_id: dto.responsavel_id ?? null,
        company_id: companyId,
        site_id: siteId ?? null,
        status: dto.status ?? 'ativo',
      });

      try {
        return await this.serviceOrdersRepository.save(order);
      } catch (error) {
        if (!this.isDuplicateNumeroError(error)) {
          throw error;
        }
        this.logger.warn({
          event: 'service_order_create_duplicate_numero_retry',
          companyId,
          attempt,
        });
        if (attempt < DOCUMENT_NUMBER_MAX_ATTEMPTS) {
          await waitBeforeDocumentNumberRetry(attempt);
        }
      }
    }

    throw new BadRequestException(
      'Não foi possível gerar um número único para a ordem de serviço. Tente novamente.',
    );
  }

  async findPaginated(opts?: {
    page?: number;
    limit?: number;
    status?: string;
    site_id?: string;
  }): Promise<OffsetPage<ServiceOrder>> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    const qb = this.serviceOrdersRepository
      .createQueryBuilder('so')
      .leftJoinAndSelect('so.responsavel', 'responsavel')
      .leftJoinAndSelect('so.site', 'site')
      .orderBy('so.data_emissao', 'DESC')
      .skip(skip)
      .take(limit);

    qb.where('so.company_id = :tenantId', { tenantId }).andWhere(
      'so.deleted_at IS NULL',
    );
    if (opts?.status)
      qb.andWhere('so.status = :status', { status: opts.status });
    if (scope.hasCompanyWideAccess && opts?.site_id) {
      qb.andWhere('so.site_id = :site_id', { site_id: opts.site_id });
    }
    if (!scope.hasCompanyWideAccess) {
      if (opts?.site_id && !scope.siteIds.includes(opts.site_id)) {
        throw new ForbiddenException('Obra fora do escopo do usuário atual.');
      }
      if (opts?.site_id) {
        qb.andWhere('so.site_id = :site_id', { site_id: opts.site_id });
      } else {
        qb.andWhere('so.site_id IN (:...siteIds)', { siteIds: scope.siteIds });
      }
    }

    const [data, total] = await qb.getManyAndCount();
    return toOffsetPage(data, total, page, limit);
  }

  async findOne(id: string): Promise<ServiceOrder> {
    const scope = this.getSiteAccessScopeOrThrow();
    const order = await this.serviceOrdersRepository.findOne({
      where: { id, company_id: scope.companyId },
      relations: ['responsavel', 'site'],
    });
    if (!order || !isSiteVisibleToScope(order.site_id, scope)) {
      throw new NotFoundException(
        `Ordem de Serviço com ID ${id} não encontrada`,
      );
    }
    return order;
  }

  /** Quem já responde pela OS continua nela depois de sair do cadastro. */
  private async assertNewResponsavel(
    order: ServiceOrder,
    responsavelId: string | undefined,
    scope: ResolvedSiteAccessScope,
  ): Promise<void> {
    if (responsavelId === undefined || responsavelId === order.responsavel_id) {
      return;
    }
    await assertTenantOwnedUserReference(
      this.serviceOrdersRepository.manager.getRepository(User),
      responsavelId,
      scope,
    );
  }

  private async resolveSiteForUpdate(
    order: ServiceOrder,
    dto: UpdateServiceOrderDto,
    scope: ResolvedSiteAccessScope,
  ): Promise<string | null | undefined> {
    // Sem `site_id` no payload a OS fica na obra em que está: cair na obra
    // principal do usuário a moveria quando ele tem mais de uma.
    const rawSiteId = scope.hasCompanyWideAccess
      ? dto.site_id
      : dto.site_id || order.site_id;
    const siteId = this.resolveWritableSiteId(rawSiteId, scope);
    if (siteId && siteId !== order.site_id && this.sitesRepository) {
      await assertActiveCatalogEntityId(
        this.sitesRepository,
        order.company_id,
        siteId,
        'Obra/setor',
      );
    }
    return siteId;
  }

  async update(id: string, dto: UpdateServiceOrderDto): Promise<ServiceOrder> {
    if (dto.company_id !== undefined) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }
    const order = await this.findOne(id);
    // Capturada ANTES do preenchimento dos campos: é a versão sobre a qual esta edição foi feita.
    const loadedVersion = order.row_version;
    const scope = this.getSiteAccessScopeOrThrow();
    const siteId = await this.resolveSiteForUpdate(order, dto, scope);
    await this.assertNewResponsavel(order, dto.responsavel_id, scope);
    applyDefinedServiceOrderUpdates(order, dto, siteId);
    await this.saveWithRowVersionCheck(
      dropStaleRelations(order),
      loadedVersion,
    );
    return this.findOne(id);
  }

  /**
   * Grava a OS numa transação que antes trava a linha e confere que
   * `row_version` ainda é a lida (ver `lockAndAssertRowVersion`): sem isso, o
   * `save` da entidade inteira reverteria colunas gravadas por outra
   * requisição (por exemplo o PDF final) entre a leitura e a gravação.
   */
  private saveWithRowVersionCheck(
    order: ServiceOrder,
    loadedVersion: number,
  ): Promise<ServiceOrder> {
    return this.serviceOrdersRepository.manager.transaction(async (manager) => {
      await lockAndAssertRowVersion(
        manager,
        ServiceOrder,
        order.id,
        loadedVersion,
        'A ordem de serviço',
      );
      return manager.getRepository(ServiceOrder).save(order);
    });
  }

  async updateStatus(id: string, newStatus: string): Promise<ServiceOrder> {
    const order = await this.findOne(id);
    const loadedVersion = order.row_version;
    const allowed = ALLOWED_STATUS_TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(newStatus)) {
      throw new BadRequestException(
        `Transição inválida: ${order.status} → ${newStatus}`,
      );
    }
    order.status = newStatus;
    return this.saveWithRowVersionCheck(order, loadedVersion);
  }

  async remove(id: string): Promise<void> {
    // Soft delete: entidade tem @DeleteDateColumn; hard delete destruiria
    // o histórico de ordens de serviço sem necessidade (mesmo padrão do
    // restante do sistema).
    await this.findOne(id);
    await this.serviceOrdersRepository.softDelete(id);
  }

  async exportExcel(): Promise<Buffer> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const qb = this.serviceOrdersRepository
      .createQueryBuilder('so')
      .leftJoinAndSelect('so.responsavel', 'responsavel')
      .leftJoinAndSelect('so.site', 'site')
      .orderBy('so.data_emissao', 'DESC');
    qb.where('so.company_id = :tenantId', { tenantId }).andWhere(
      'so.deleted_at IS NULL',
    );
    if (!scope.hasCompanyWideAccess) {
      qb.andWhere('so.site_id IN (:...siteIds)', { siteIds: scope.siteIds });
    }
    const orders = await qb.getMany();

    const rows = orders.map((o) => ({
      Número: o.numero,
      Título: o.titulo,
      Obra: o.site?.nome ?? '',
      Responsável: o.responsavel?.nome ?? '',
      Status: STATUS_LABEL[o.status] ?? o.status,
      'Data Emissão': new Date(o.data_emissao).toLocaleDateString('pt-BR'),
      'Data Início': o.data_inicio
        ? new Date(o.data_inicio).toLocaleDateString('pt-BR')
        : '',
      'Data Fim Previsto': o.data_fim_previsto
        ? new Date(o.data_fim_previsto).toLocaleDateString('pt-BR')
        : '',
    }));

    return jsonToExcelBuffer(rows, 'Ordens de Serviço');
  }
}
