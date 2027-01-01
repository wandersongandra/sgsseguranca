import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Between,
  type EntityManager,
  IsNull,
  LessThan,
  type FindManyOptions,
  type FindOptionsSelect,
  type FindOptionsWhere,
  In,
  Repository,
} from 'typeorm';
import { jsonToExcelBuffer } from '../../shared/utils/excel.util';
import { Training, type TrainingInstructor } from './entities/training.entity';
import { excludeSupersededTrainings } from './training-supersession';
import {
  evaluateTrainingCertificateReadiness,
  type TrainingCertificateReadiness,
} from './training-certificate-readiness';
import { lockAndAssertRowVersion } from '../../shared/database/row-version.util';
import { CreateTrainingDto } from './dto/create-training.dto';
import { UpdateTrainingDto } from './dto/update-training.dto';
import { ReplaceTrainingSignaturesDto } from './dto/replace-training-signatures.dto';
import { TenantService } from '../../shared/tenant/tenant.service';
import { DocumentUser, User } from '../users/entities/user.entity';
import { assertTenantOwnedUserReference } from '../../shared/tenant/assert-tenant-owned-user-reference';
import {
  isSiteVisibleToScope,
  ResolvedSiteAccessScope,
  resolveSiteAccessScopeFromTenantService,
} from '../../shared/tenant/site-access-scope.util';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { DocumentGovernanceService } from '../document-registry/document-governance.service';
import { DocumentRegistryService } from '../document-registry/document-registry.service';
import { cleanupUploadedFile } from '../../shared/storage/storage-compensation.util';
import {
  normalizeOffsetPagination,
  OffsetPage,
  toOffsetPage,
} from '../../shared/utils/offset-pagination.util';
import {
  CursorPaginatedResponse,
  decodeCursorToken,
  toCursorPaginatedResponse,
} from '../../shared/utils/cursor-pagination.util';
import { MetricsService } from '../../shared/observability/metrics.service';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import {
  formatBrazilDate,
  getBrazilCivilDateStartAsUtc,
  isBrazilCivilDateExpired,
  resolveBrazilCivilDateEndOfDay,
} from '../../shared/utils/document-calendar.util';
import {
  type RemovedSignatureEvidence,
  SignaturesService,
} from '../signatures/signatures.service';
import { Signature } from '../signatures/entities/signature.entity';
import {
  COMPANY_SUMMARY_SELECT,
  companySummaryColumns,
} from '../companies/company-summary.select';
import { restoreRetainedNames } from '../users/document-people';

export interface BlockingTrainingUser {
  user: Training['user'];
  blockingTrainings: Training[];
}

type TrainingPdfAccessAvailability =
  'not_emitted' | 'ready' | 'registered_without_signed_url';

export type TrainingPdfAccessResponse = {
  entityId: string;
  hasFinalPdf: boolean;
  availability: TrainingPdfAccessAvailability;
  message: string;
  degraded: boolean;
  fileKey: string | null;
  folderPath: string | null;
  originalName: string | null;
  fileHash: string | null;
  documentCode: string | null;
  url: string | null;
};

const TRAINING_LIST_SELECT: FindOptionsSelect<Training> = {
  id: true,
  nome: true,
  nr_codigo: true,
  carga_horaria: true,
  obrigatorio_para_funcao: true,
  bloqueia_operacao_quando_vencido: true,
  data_conclusao: true,
  data_vencimento: true,
  certificado_url: true,
  conteudo_programatico: true,
  local_realizacao: true,
  instrutores: true,
  responsavel_tecnico_id: true,
  user_id: true,
  company_id: true,
  auditado_por_id: true,
  data_auditoria: true,
  resultado_auditoria: true,
  notas_auditoria: true,
  pdf_file_key: true,
  created_at: true,
  updated_at: true,
};

// Fields a training update may change. Anything else in the payload is ignored.
const TRAINING_UPDATABLE_FIELDS = [
  'nome',
  'nr_codigo',
  'carga_horaria',
  'obrigatorio_para_funcao',
  'bloqueia_operacao_quando_vencido',
  'data_conclusao',
  'data_vencimento',
  'certificado_url',
  'conteudo_programatico',
  'local_realizacao',
  'instrutores',
  'responsavel_tecnico_id',
  'user_id',
  'auditado_por_id',
  'data_auditoria',
  'resultado_auditoria',
  'notas_auditoria',
] as const satisfies ReadonlyArray<keyof UpdateTrainingDto>;

const TRAINING_SCALAR_SIGNED_FIELDS = [
  'nome',
  'nr_codigo',
  'carga_horaria',
  'obrigatorio_para_funcao',
  'bloqueia_operacao_quando_vencido',
  'certificado_url',
  'conteudo_programatico',
  'local_realizacao',
  'responsavel_tecnico_id',
  'user_id',
] as const;

function normalizeInstructors(
  instructors: TrainingInstructor[] | null | undefined,
): TrainingInstructor[] | null | undefined {
  if (instructors === undefined || instructors === null) {
    return instructors;
  }
  return instructors.map((item) => ({
    nome: String(item.nome ?? '').trim(),
    qualificacao: String(item.qualificacao ?? '').trim(),
  }));
}

function toIsoDateOnly(value: Date | string | null | undefined): string {
  if (!value) {
    return '';
  }
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  return value.toISOString().slice(0, 10);
}

function addUtcCalendarDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function getTrainingSignatureResetReasons(
  training: Training,
  dto: UpdateTrainingDto,
): string[] {
  const reasons: string[] = [];

  for (const field of TRAINING_SCALAR_SIGNED_FIELDS) {
    const nextValue = dto[field];
    if (nextValue === undefined) {
      continue;
    }
    const currentNormalized = training[field] ?? null;
    const nextNormalized = nextValue ?? null;
    if (nextNormalized !== currentNormalized) {
      reasons.push(`${field}_changed`);
    }
  }

  if (
    dto.data_conclusao !== undefined &&
    toIsoDateOnly(dto.data_conclusao) !== toIsoDateOnly(training.data_conclusao)
  ) {
    reasons.push('data_conclusao_changed');
  }
  if (
    dto.data_vencimento !== undefined &&
    toIsoDateOnly(dto.data_vencimento) !==
      toIsoDateOnly(training.data_vencimento)
  ) {
    reasons.push('data_vencimento_changed');
  }
  if (dto.instrutores !== undefined) {
    const currentList = normalizeInstructors(training.instrutores) ?? [];
    const nextList = normalizeInstructors(dto.instrutores) ?? [];
    if (JSON.stringify(currentList) !== JSON.stringify(nextList)) {
      reasons.push('instrutores_changed');
    }
  }

  return reasons;
}

function pickDefinedTrainingChanges(dto: UpdateTrainingDto): Partial<Training> {
  const changes: Record<string, unknown> = {};
  for (const field of TRAINING_UPDATABLE_FIELDS) {
    if (dto[field] !== undefined) {
      changes[field] =
        field === 'instrutores'
          ? normalizeInstructors(dto.instrutores)
          : dto[field];
    }
  }
  return changes;
}

@Injectable()
export class TrainingsService {
  private readonly logger = new Logger(TrainingsService.name);

  constructor(
    @InjectRepository(Training)
    private trainingsRepository: Repository<Training>,
    private tenantService: TenantService,
    private readonly documentStorageService: DocumentStorageService,
    private readonly documentGovernanceService: DocumentGovernanceService,
    private readonly documentRegistryService: DocumentRegistryService,
    private readonly publicValidationGrantService: PublicValidationGrantService,
    @Inject(forwardRef(() => SignaturesService))
    private readonly signaturesService: SignaturesService,
    @Optional() private readonly metricsService?: MetricsService,
  ) {}

  /**
   * Código documental + token de validação pública (grant). O código é
   * determinístico (o mesmo do anexo do PDF final), então o token vale
   * antes e depois da emissão. Um certificado já registrado mantém o código
   * com que foi emitido, mesmo que o formato atual seja outro.
   */
  async getValidationContext(
    id: string,
  ): Promise<{ documentCode: string; token: string | null }> {
    const training = await this.findOne(id);
    const registryEntry = await this.documentRegistryService.findByDocument(
      'training',
      training.id,
      'pdf',
      training.company_id,
      true,
    );
    const documentCode =
      registryEntry?.document_code || this.buildPdfDocumentCode(training);
    let token: string | null = null;

    try {
      token = await this.publicValidationGrantService.issueToken({
        code: documentCode,
        companyId: training.company_id,
        portal: 'training_public_validation',
        documentId: training.id,
      });
    } catch (error) {
      this.logger.warn({
        event: 'training_validation_token_unavailable',
        trainingId: training.id,
        companyId: training.company_id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }

    return { documentCode, token };
  }

  private getTenantIdOrThrow(): string {
    const tenantId = this.tenantService.getTenantId();
    if (!tenantId) {
      throw new UnauthorizedException(
        'Contexto de empresa não identificado para treinamentos.',
      );
    }
    return tenantId;
  }

  private getSiteAccessScopeOrThrow(): ResolvedSiteAccessScope {
    return resolveSiteAccessScopeFromTenantService(
      this.tenantService,
      'treinamentos',
    );
  }

  private withUserSiteScope(
    where: FindOptionsWhere<Training>,
    scope: ResolvedSiteAccessScope,
  ): FindOptionsWhere<Training> | FindOptionsWhere<Training>[] {
    if (scope.hasCompanyWideAccess) {
      return where;
    }

    const person = where.user as FindOptionsWhere<DocumentUser> | undefined;
    return [
      { ...where, user: { ...person, site_id: In(scope.siteIds) } },
      {
        ...where,
        user: {
          ...person,
          site_links: {
            company_id: scope.companyId,
            site_id: In(scope.siteIds),
          },
        },
      },
    ];
  }

  private applyUserSiteScope(
    query: {
      andWhere: (
        condition: string,
        params?: Record<string, unknown>,
      ) => unknown;
    },
    userAlias: string,
    scope: ResolvedSiteAccessScope,
  ) {
    if (scope.hasCompanyWideAccess) {
      return;
    }

    if (scope.siteIds.length === 0) {
      query.andWhere('1 = 0');
      return;
    }

    // Same rule as assertTenantOwnedUserReference: the user's primary site or
    // one of the user's site links must be inside the actor's authorized sites.
    query.andWhere(
      // Identifiers are quoted on purpose: `user` is a reserved word in
      // PostgreSQL and TypeORM only rewrites `alias.property` when a space,
      // `=`, `,` or `)` follows it, so a bare `user.id` before a line break
      // reached the database as invalid SQL.
      `("${userAlias}"."site_id" IN (:...scopeSiteIds) OR EXISTS (
        SELECT 1 FROM user_sites scope_user_site
        WHERE scope_user_site.user_id = "${userAlias}"."id"
          AND scope_user_site.company_id = :scopeCompanyId
          AND scope_user_site.site_id IN (:...scopeSiteIds)
      ))`,
      { scopeSiteIds: scope.siteIds, scopeCompanyId: scope.companyId },
    );
  }

  private async assertUserInCurrentScope(
    userId: string,
    scope: ResolvedSiteAccessScope,
  ): Promise<void> {
    await assertTenantOwnedUserReference(
      this.trainingsRepository.manager.getRepository(User),
      userId,
      scope,
    );
  }

  /**
   * Responsável técnico e auditor podem ser de qualquer obra, mas da empresa.
   * Quem já estava no registro não é conferido de novo: se a pessoa saiu da
   * empresa, o treinamento continua editável.
   */
  private async assertReferencedUsersInCompany(
    dto: Pick<UpdateTrainingDto, 'responsavel_tecnico_id' | 'auditado_por_id'>,
    companyId: string,
    current?: Pick<Training, 'responsavel_tecnico_id' | 'auditado_por_id'>,
  ): Promise<void> {
    for (const field of [
      'responsavel_tecnico_id',
      'auditado_por_id',
    ] as const) {
      if (dto[field] && dto[field] !== current?.[field]) {
        await assertTenantOwnedUserReference(
          this.trainingsRepository.manager.getRepository(User),
          dto[field],
          { companyId, hasCompanyWideAccess: true, siteIds: [] },
        );
      }
    }
  }

  private async loadSignerIdsForTraining(
    training: Pick<Training, 'id' | 'company_id'>,
  ): Promise<Set<string>> {
    if (typeof this.signaturesService?.findSignerIds !== 'function') {
      return new Set<string>();
    }
    return this.signaturesService.findSignerIds(
      training.id,
      'TRAINING',
      training.company_id,
    );
  }

  private async attachReadinessToList(
    trainings: Training[],
    companyId: string,
  ): Promise<Training[]> {
    if (trainings.length === 0) {
      return trainings;
    }
    const signerMap =
      typeof this.signaturesService?.findSignerIdsByDocuments === 'function'
        ? await this.signaturesService.findSignerIdsByDocuments(
            trainings.map((item) => item.id),
            'TRAINING',
            companyId,
          )
        : new Map<string, Set<string>>();

    for (const training of trainings) {
      training.certificate_readiness = evaluateTrainingCertificateReadiness(
        training,
        signerMap.get(training.id) ?? [],
      );
    }
    return trainings;
  }

  private resolveKnownSignatureScope(
    training: Training,
    scope: ResolvedSiteAccessScope,
  ): { companyId: string; siteId: string | null } {
    const workerSiteId = training.user?.site_id ?? null;
    const siteId =
      workerSiteId && isSiteVisibleToScope(workerSiteId, scope)
        ? workerSiteId
        : (scope.siteIds[0] ?? null);
    return { companyId: training.company_id, siteId };
  }

  private buildPdfDocumentCode(training: Training): string {
    const parsedDate = new Date(training.data_conclusao);
    const year = Number.isNaN(parsedDate.getTime())
      ? new Date().getFullYear()
      : parsedDate.getFullYear();
    // O código identifica um certificado: o código da NR se repete entre
    // colaboradores, o id não.
    const reference = training.id
      .replace(/[^A-Za-z0-9]+/g, '')
      .slice(0, 12)
      .toUpperCase();

    return `TRN-${year}-${reference}`;
  }

  private buildPdfTitle(training: Training): string {
    return `Treinamento: ${training.nome}`;
  }

  private buildPdfOriginalName(training: Training): string {
    const safeName = String(training.nome || training.nr_codigo || training.id)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    const parsedDate = new Date(training.data_conclusao);
    const dateLabel = Number.isNaN(parsedDate.getTime())
      ? 'sem-data'
      : parsedDate.toISOString().slice(0, 10);

    return `TREINAMENTO_${safeName || training.id}_${dateLabel}.pdf`;
  }

  async create(createTrainingDto: CreateTrainingDto): Promise<Training> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    if (createTrainingDto.company_id !== undefined) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }
    await this.assertUserInCurrentScope(createTrainingDto.user_id, scope);
    await this.assertReferencedUsersInCompany(createTrainingDto, tenantId);
    if (
      createTrainingDto.data_conclusao &&
      createTrainingDto.data_vencimento &&
      new Date(createTrainingDto.data_vencimento) <=
        new Date(createTrainingDto.data_conclusao)
    ) {
      throw new BadRequestException(
        'Data de vencimento não pode ser anterior à data de conclusão.',
      );
    }
    const training = this.trainingsRepository.create({
      ...createTrainingDto,
      instrutores: normalizeInstructors(createTrainingDto.instrutores),
      company_id: tenantId,
    });
    const saved = await this.trainingsRepository.save(training);
    this.metricsService?.incrementTrainingRegistered(
      saved.company_id,
      saved.nr_codigo || saved.nome,
    );
    return this.findOne(saved.id);
  }

  async findAll(opts?: {
    page?: number;
    limit?: number;
  }): Promise<OffsetPage<Training>> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    if (scope.hasCompanyWideAccess) {
      const [data, total] = await this.trainingsRepository.findAndCount({
        where: { company_id: tenantId },
        relations: ['user', 'company', 'responsavel_tecnico'],
        select: { ...TRAINING_LIST_SELECT, company: COMPANY_SUMMARY_SELECT },
        order: { data_vencimento: 'ASC' },
        skip,
        take: limit,
      });

      const restored = await this.restoreNames(data);
      return toOffsetPage(
        await this.attachReadinessToList(restored, tenantId),
        total,
        page,
        limit,
      );
    }

    const query = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoinAndSelect('training.responsavel_tecnico', 'responsavel_tecnico')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .where('training.company_id = :tenantId', { tenantId })
      .andWhere('training.deleted_at IS NULL')
      .orderBy('training.data_vencimento', 'ASC')
      .skip(skip)
      .take(limit);
    this.applyUserSiteScope(query, 'user', scope);

    const [data, total] = await query.getManyAndCount();
    const restored = await this.restoreNames(data);
    return toOffsetPage(
      await this.attachReadinessToList(restored, tenantId),
      total,
      page,
      limit,
    );
  }

  // Carrega todos os registros para uso interno (exportações, relatórios).
  // Sem relação de user; apenas campos essenciais; take: 5000 como teto.
  async findAllForExport(): Promise<Training[]> {
    const scope = this.getSiteAccessScopeOrThrow();
    if (scope.hasCompanyWideAccess) {
      return this.restoreNames(
        await this.trainingsRepository.find({
          where: { company_id: scope.companyId },
          select: TRAINING_LIST_SELECT,
          order: { data_vencimento: 'ASC' },
          take: 5000,
        }),
      );
    }

    const qb = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoin('training.user', 'user')
      .select([
        'training.id',
        'training.nome',
        'training.nr_codigo',
        'training.carga_horaria',
        'training.obrigatorio_para_funcao',
        'training.bloqueia_operacao_quando_vencido',
        'training.data_conclusao',
        'training.data_vencimento',
        'training.certificado_url',
        'training.conteudo_programatico',
        'training.local_realizacao',
        'training.instrutores',
        'training.responsavel_tecnico_id',
        'training.user_id',
        'training.company_id',
        'training.auditado_por_id',
        'training.data_auditoria',
        'training.resultado_auditoria',
        'training.notas_auditoria',
        'training.created_at',
        'training.updated_at',
      ])
      .where('training.company_id = :tenantId', { tenantId: scope.companyId })
      .andWhere('training.deleted_at IS NULL')
      .orderBy('training.data_vencimento', 'ASC')
      .take(5000);
    this.applyUserSiteScope(qb, 'user', scope);
    return this.restoreNames(await qb.getMany());
  }

  async findPaginated(opts?: {
    page?: number;
    limit?: number;
  }): Promise<OffsetPage<Training>> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    if (scope.hasCompanyWideAccess) {
      const [data, total] = await this.trainingsRepository.findAndCount({
        where: { company_id: tenantId },
        relations: ['user', 'company', 'responsavel_tecnico'],
        select: { ...TRAINING_LIST_SELECT, company: COMPANY_SUMMARY_SELECT },
        order: { data_vencimento: 'ASC' },
        skip,
        take: limit,
      });

      const restored = await this.restoreNames(data);
      return toOffsetPage(
        await this.attachReadinessToList(restored, tenantId),
        total,
        page,
        limit,
      );
    }

    const query = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoinAndSelect('training.responsavel_tecnico', 'responsavel_tecnico')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .where('training.company_id = :tenantId', { tenantId })
      .andWhere('training.deleted_at IS NULL')
      .orderBy('training.data_vencimento', 'ASC')
      .skip(skip)
      .take(limit);
    this.applyUserSiteScope(query, 'user', scope);

    const [data, total] = await query.getManyAndCount();
    const restored = await this.restoreNames(data);
    return toOffsetPage(
      await this.attachReadinessToList(restored, tenantId),
      total,
      page,
      limit,
    );
  }

  async findByCursor(opts?: {
    cursor?: string;
    limit?: number;
  }): Promise<CursorPaginatedResponse<Training>> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const { limit } = normalizeOffsetPagination(
      { page: 1, limit: opts?.limit },
      {
        defaultLimit: 20,
        maxLimit: 100,
      },
    );

    const decodedCursor = decodeCursorToken(opts?.cursor);
    if (opts?.cursor && !decodedCursor) {
      throw new BadRequestException(
        'Cursor inválido para listagem de treinamentos.',
      );
    }

    const qb = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoinAndSelect('training.responsavel_tecnico', 'responsavel_tecnico')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .where('training.deleted_at IS NULL')
      .select([
        'training.id',
        'training.nome',
        'training.nr_codigo',
        'training.carga_horaria',
        'training.obrigatorio_para_funcao',
        'training.bloqueia_operacao_quando_vencido',
        'training.data_conclusao',
        'training.data_vencimento',
        'training.certificado_url',
        'training.conteudo_programatico',
        'training.local_realizacao',
        'training.instrutores',
        'training.responsavel_tecnico_id',
        'training.user_id',
        'training.company_id',
        'training.auditado_por_id',
        'training.data_auditoria',
        'training.resultado_auditoria',
        'training.notas_auditoria',
        'training.created_at',
        'training.updated_at',
        'user.id',
        'user.nome',
        'responsavel_tecnico.id',
        'responsavel_tecnico.nome',
      ])
      .orderBy('training.created_at', 'DESC')
      .addOrderBy('training.id', 'DESC')
      .take(limit + 1);

    qb.andWhere('training.company_id = :tenantId', { tenantId });
    this.applyUserSiteScope(qb, 'user', scope);

    if (decodedCursor) {
      qb.andWhere(
        '(training.created_at < :cursorCreatedAt OR (training.created_at = :cursorCreatedAt AND training.id < :cursorId))',
        {
          cursorCreatedAt: decodedCursor.created_at,
          cursorId: decodedCursor.id,
        },
      );
    }

    const rows = await this.attachReadinessToList(
      await this.restoreNames(await qb.getMany()),
      tenantId,
    );
    return toCursorPaginatedResponse({
      rows,
      limit,
      getCreatedAt: (row) => row.created_at,
    });
  }

  /** Certificado guarda o nome de quem pediu exclusão pelo prazo da norma. */
  private async restoreNames(trainings: Training[]): Promise<Training[]> {
    await restoreRetainedNames(
      this.trainingsRepository.manager,
      'training',
      trainings,
    );
    return trainings;
  }

  async findOne(id: string): Promise<Training> {
    const scope = this.getSiteAccessScopeOrThrow();
    if (scope.hasCompanyWideAccess) {
      const training = await this.trainingsRepository.findOne({
        where: { id, company_id: scope.companyId },
        relations: ['user', 'company', 'responsavel_tecnico', 'auditado_por'],
        select: { company: COMPANY_SUMMARY_SELECT },
      });
      if (!training) {
        throw new NotFoundException(`Treinamento com ID ${id} não encontrado`);
      }
      const [restored] = await this.restoreNames([training]);
      restored.certificate_readiness = evaluateTrainingCertificateReadiness(
        restored,
        await this.loadSignerIdsForTraining(restored),
      );
      return restored;
    }

    const qb = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoinAndSelect('training.responsavel_tecnico', 'responsavel_tecnico')
      .leftJoinAndSelect('training.auditado_por', 'auditado_por')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .where('training.id = :id', { id })
      .andWhere('training.company_id = :tenantId', {
        tenantId: scope.companyId,
      })
      .andWhere('training.deleted_at IS NULL');
    this.applyUserSiteScope(qb, 'user', scope);
    const training = await qb.getOne();
    if (!training) {
      throw new NotFoundException(`Treinamento com ID ${id} não encontrado`);
    }
    const [restored] = await this.restoreNames([training]);
    restored.certificate_readiness = evaluateTrainingCertificateReadiness(
      restored,
      await this.loadSignerIdsForTraining(restored),
    );
    return restored;
  }

  async attachPdf(
    id: string,
    file: Express.Multer.File,
    actorId?: string,
  ): Promise<{
    trainingId: string;
    hasFinalPdf: boolean;
    availability: TrainingPdfAccessAvailability;
    message: string;
    degraded: boolean;
    fileKey: string;
    folderPath: string;
    originalName: string;
    documentCode: string;
    fileHash: string;
  }> {
    const training = await this.findOne(id);
    if (
      training.pdf_file_key ||
      (await this.documentRegistryService.findByDocument(
        'training',
        training.id,
        'pdf',
        training.company_id,
      ))
    ) {
      throw new ConflictException(
        'Treinamento já possui certificado final governado e não pode ser substituído.',
      );
    }
    const originalName =
      file.originalname?.trim() || this.buildPdfOriginalName(training);
    const fileKey = this.documentStorageService.generateDocumentKey(
      training.company_id,
      'trainings',
      training.id,
      originalName,
    );
    const folderPath = fileKey.split('/').slice(0, -1).join('/');
    const documentCode = this.buildPdfDocumentCode(training);

    const uploadedReference =
      await this.documentStorageService.uploadFileWithCapability(
        this.documentStorageService.referenceForExistingObject(
          fileKey,
          { resourceType: 'training', resourceId: training.id },
          'p1-document-storage-uploadFile',
        ),
        file.buffer,
        file.mimetype,
      );

    try {
      const { hash, registryEntry } =
        await this.documentGovernanceService.registerFinalDocument({
          companyId: training.company_id,
          module: 'training',
          entityId: training.id,
          title: this.buildPdfTitle(training),
          documentDate: training.data_conclusao || training.created_at,
          documentCode,
          fileKey,
          folderPath,
          originalName,
          mimeType: file.mimetype || 'application/pdf',
          fileBuffer: file.buffer,
          createdBy: actorId || null,
          persistEntityMetadata: async (manager, computedHash) => {
            await manager.getRepository(Training).update(training.id, {
              pdf_file_key: fileKey,
              pdf_folder_path: folderPath,
              pdf_original_name: originalName,
              pdf_file_hash: computedHash,
              pdf_generated_at: new Date(),
            });
          },
        });

      return {
        trainingId: training.id,
        hasFinalPdf: true,
        availability: 'ready',
        message: 'PDF final do treinamento emitido e governado com sucesso.',
        degraded: false,
        fileKey,
        folderPath,
        originalName,
        documentCode:
          registryEntry.document_code || this.buildPdfDocumentCode(training),
        fileHash: hash,
      };
    } catch (error) {
      await cleanupUploadedFile(
        this.logger,
        `trainings.attachPdf:${training.id}`,
        fileKey,
        (key) =>
          uploadedReference.key === key
            ? this.documentStorageService.deleteFile(uploadedReference)
            : Promise.resolve(),
      );
      throw error;
    }
  }

  async getPdfAccess(id: string): Promise<TrainingPdfAccessResponse> {
    const training = await this.findOne(id);
    const registryEntry = await this.documentRegistryService.findByDocument(
      'training',
      training.id,
      'pdf',
      training.company_id,
    );

    if (!training.pdf_file_key) {
      return {
        entityId: training.id,
        hasFinalPdf: false,
        availability: 'not_emitted',
        message:
          'O treinamento ainda não possui PDF final emitido. Gere o documento oficial para habilitar envio e acesso governado.',
        degraded: false,
        fileKey: null,
        folderPath: null,
        originalName: null,
        fileHash: null,
        documentCode:
          registryEntry?.document_code || this.buildPdfDocumentCode(training),
        url: null,
      };
    }

    let url: string | null = null;
    let availability: TrainingPdfAccessAvailability = 'ready';
    let degraded = false;
    let message = 'PDF final governado disponível para acesso.';

    try {
      url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          training.pdf_file_key,
          {
            resourceType: 'training',
            resourceId: training.id,
          },
          'p1-document-storage-getSignedUrl',
        ),
      );
    } catch (error) {
      availability = 'registered_without_signed_url';
      degraded = true;
      message =
        'PDF final registrado, mas a URL segura não está disponível no momento. Tente novamente quando o storage estiver saudável.';
      this.logger.warn(
        `URL assinada indisponível para PDF final do treinamento ${training.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return {
      entityId: training.id,
      hasFinalPdf: true,
      availability,
      message,
      degraded,
      fileKey: training.pdf_file_key,
      folderPath: training.pdf_folder_path || null,
      originalName: training.pdf_original_name || null,
      fileHash: registryEntry?.file_hash || training.pdf_file_hash || null,
      documentCode:
        registryEntry?.document_code || this.buildPdfDocumentCode(training),
      url,
    };
  }

  private assertTrainingDateOrder(
    conclusao: Date | string | null | undefined,
    vencimento: Date | string | null | undefined,
  ): void {
    if (
      conclusao &&
      vencimento &&
      new Date(vencimento) <= new Date(conclusao)
    ) {
      throw new BadRequestException(
        'Data de vencimento não pode ser anterior à data de conclusão.',
      );
    }
  }

  private assertTrainingSignatureResetConfirmed(
    hasActiveSignatures: boolean,
    signatureResetReasons: string[],
    confirmSignatureReset?: boolean,
  ): void {
    if (
      hasActiveSignatures &&
      signatureResetReasons.length > 0 &&
      !confirmSignatureReset
    ) {
      throw new BadRequestException({
        message:
          'Treinamento assinado não pode ser alterado sem confirmar o reset das assinaturas. Reenvie a requisição com confirm_signature_reset: true para confirmar.',
        details: { signatureResetReasons },
      });
    }
  }

  private assertTrainingSignatureInput(
    training: Training,
    dto: ReplaceTrainingSignaturesDto,
  ): void {
    if (!dto.signatures || dto.signatures.length === 0) {
      throw new BadRequestException(
        'Informe ao menos uma assinatura para o treinamento.',
      );
    }
    const signerIds = dto.signatures.map((signature) => signature.user_id);
    if (new Set(signerIds).size !== signerIds.length) {
      throw new BadRequestException(
        'Cada signatário pode possuir somente uma assinatura ativa no treinamento.',
      );
    }
    const allowedSignerIds = new Set<string>([training.user_id]);
    if (training.responsavel_tecnico_id) {
      allowedSignerIds.add(training.responsavel_tecnico_id);
    }
    if (signerIds.some((userId) => !allowedSignerIds.has(userId))) {
      throw new ForbiddenException(
        'Somente o colaborador e o responsável técnico vinculados ao treinamento podem assinar este documento.',
      );
    }
  }

  private async persistTrainingSignatures(
    training: Training,
    loadedVersion: number,
    dto: ReplaceTrainingSignaturesDto,
    authenticatedUserId: string,
    manager: EntityManager,
    createdSignatureFiles: Array<{
      id: string;
      signature_data_key: string | null;
    }>,
  ): Promise<Set<string>> {
    await lockAndAssertRowVersion(
      manager,
      Training,
      training.id,
      loadedVersion,
      'O treinamento',
    );

    const existing = await manager.getRepository(Signature).find({
      where: {
        document_id: training.id,
        document_type: 'TRAINING',
        company_id: training.company_id,
        deleted_at: IsNull(),
      },
      select: ['id', 'user_id', 'signature_data_key'],
    });
    const existingSignerIds = new Set(existing.map((item) => item.user_id));
    if (dto.signatures.some((item) => existingSignerIds.has(item.user_id))) {
      throw new ConflictException(
        'Signatário já possui assinatura registrada neste treinamento.',
      );
    }

    for (const signature of dto.signatures) {
      const saved = await this.signaturesService.createWithManager(
        {
          user_id: signature.user_id,
          signer_user_id: signature.user_id,
          signature_data:
            signature.type === 'hmac'
              ? 'HMAC_PENDING'
              : signature.signature_data,
          type: signature.type,
          pin:
            signature.type === 'hmac'
              ? (signature.pin ?? signature.signature_data)
              : undefined,
          company_id: training.company_id,
          document_id: training.id,
          document_type: 'TRAINING',
        },
        authenticatedUserId,
        manager,
        signature.user_id,
      );
      createdSignatureFiles.push(saved);
      existingSignerIds.add(signature.user_id);
    }
    return existingSignerIds;
  }

  async replaceSignatures(
    id: string,
    dto: ReplaceTrainingSignaturesDto,
    authenticatedUserId: string,
  ): Promise<{
    entityId: string;
    replaced: number;
    certificate_readiness: TrainingCertificateReadiness;
  }> {
    const training = await this.findOne(id);
    const loadedVersion = training.row_version;
    if (
      training.pdf_file_key ||
      (await this.documentRegistryService.findByDocument(
        'training',
        training.id,
        'pdf',
        training.company_id,
      ))
    ) {
      throw new ConflictException(
        'Treinamento com certificado (PDF) final emitido não aceita alterações de assinatura.',
      );
    }
    this.assertTrainingSignatureInput(training, dto);

    const createdSignatureFiles: Array<{
      id: string;
      signature_data_key: string | null;
    }> = [];
    let allSignerIds: Set<string>;

    try {
      allSignerIds = await this.trainingsRepository.manager.transaction(
        async (manager) =>
          this.persistTrainingSignatures(
            training,
            loadedVersion,
            dto,
            authenticatedUserId,
            manager,
            createdSignatureFiles,
          ),
      );
    } catch (error) {
      if (
        createdSignatureFiles.length > 0 &&
        typeof this.signaturesService?.cleanupRemovedSignatureEvidence ===
          'function'
      ) {
        await this.signaturesService.cleanupRemovedSignatureEvidence(
          createdSignatureFiles,
          training.id,
        );
      }
      throw error;
    }

    return {
      entityId: training.id,
      replaced: createdSignatureFiles.length,
      certificate_readiness: evaluateTrainingCertificateReadiness(
        training,
        allSignerIds,
      ),
    };
  }

  private clearStaleRelationObjects(
    training: Training,
    changes: Partial<Training>,
  ): void {
    if (changes.user_id !== undefined && changes.user_id !== training.user_id) {
      delete (training as Partial<Training>).user;
    }
    if (
      changes.responsavel_tecnico_id !== undefined &&
      changes.responsavel_tecnico_id !== training.responsavel_tecnico_id
    ) {
      delete (training as Partial<Training>).responsavel_tecnico;
    }
    if (
      changes.auditado_por_id !== undefined &&
      changes.auditado_por_id !== training.auditado_por_id
    ) {
      delete (training as Partial<Training>).auditado_por;
    }
  }

  async update(id: string, updateTrainingDto: UpdateTrainingDto) {
    if (updateTrainingDto.company_id !== undefined) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }
    const scope = this.getSiteAccessScopeOrThrow();
    const training = await this.findOne(id);
    // O certificado emitido (hash e QR de validação pública) não acompanha
    // edições. Um `attachPdf` concorrente é barrado pela `row_version` abaixo.
    if (training.pdf_file_key) {
      throw new BadRequestException(
        'Treinamento com certificado (PDF) final emitido não pode ser editado. Para renovar, registre um novo treinamento para o colaborador com o mesmo nome.',
      );
    }
    // Capturada ANTES de qualquer `Object.assign`: é a versão sobre a qual esta
    // edição foi feita.
    const loadedVersion = training.row_version;
    if (
      updateTrainingDto.user_id &&
      updateTrainingDto.user_id !== training.user_id
    ) {
      await this.assertUserInCurrentScope(updateTrainingDto.user_id, scope);
    }
    await this.assertReferencedUsersInCompany(
      updateTrainingDto,
      scope.companyId,
      training,
    );
    this.assertTrainingDateOrder(
      updateTrainingDto.data_conclusao ?? training.data_conclusao,
      updateTrainingDto.data_vencimento ?? training.data_vencimento,
    );

    const signatureResetReasons = getTrainingSignatureResetReasons(
      training,
      updateTrainingDto,
    );
    const activeSignaturesBefore =
      signatureResetReasons.length > 0
        ? await this.signaturesService.findByDocument(training.id, 'TRAINING')
        : [];
    this.assertTrainingSignatureResetConfirmed(
      activeSignaturesBefore.length > 0,
      signatureResetReasons,
      updateTrainingDto.confirm_signature_reset,
    );

    const changes = pickDefinedTrainingChanges(updateTrainingDto);
    const knownScope = this.resolveKnownSignatureScope(training, scope);
    this.clearStaleRelationObjects(training, changes);
    Object.assign(training, changes);

    // Sem isto, um `attachPdf` confirmado entre a leitura e este `save` seria
    // desfeito (o `save` reverte `pdf_file_key`/hash para os valores lidos).
    const { saved, signatureReset } =
      await this.trainingsRepository.manager.transaction(async (manager) => {
        await lockAndAssertRowVersion(
          manager,
          Training,
          training.id,
          loadedVersion,
          'O treinamento',
        );
        const activeInside =
          signatureResetReasons.length > 0
            ? await this.signaturesService.findByDocument(
                training.id,
                'TRAINING',
              )
            : [];
        this.assertTrainingSignatureResetConfirmed(
          activeInside.length > 0,
          signatureResetReasons,
          updateTrainingDto.confirm_signature_reset,
        );
        const persisted = await manager.getRepository(Training).save(training);
        const resetResult: RemovedSignatureEvidence =
          activeInside.length > 0 && signatureResetReasons.length > 0
            ? await this.signaturesService.removeByDocumentSystem(
                manager,
                training.id,
                'TRAINING',
                knownScope,
              )
            : { removedCount: 0, evidenceFiles: [] };
        return { saved: persisted, signatureReset: resetResult };
      });

    if (signatureReset.evidenceFiles.length > 0) {
      await this.signaturesService.cleanupRemovedSignatureEvidence(
        signatureReset.evidenceFiles,
        training.id,
      );
    }

    return this.findOne(saved.id);
  }

  async remove(id: string): Promise<void> {
    const training = await this.findOne(id);
    await this.assertTrainingUnsigned(training);
    if (training.pdf_file_key) {
      throw new BadRequestException(
        'Somente treinamentos sem certificado (PDF) final podem ser removidos. Use os fluxos formais de cancelamento para registros já emitidos.',
      );
    }
    // Mesmo sem PDF final, garante que nenhuma entrada de registry órfã
    // permaneça publicamente validável por QR após a remoção do treinamento.
    await this.documentGovernanceService.removeFinalDocumentReference({
      companyId: training.company_id,
      module: 'training',
      entityId: training.id,
      removeEntityState: async (manager) => {
        await this.assertTrainingUnsigned(training);
        await manager.getRepository(Training).softDelete(training.id);
      },
    });
  }

  private async assertTrainingUnsigned(
    training: Pick<Training, 'id'>,
  ): Promise<void> {
    const signatures = await this.signaturesService.findByDocument(
      training.id,
      'TRAINING',
    );
    if (signatures.length > 0) {
      throw new ConflictException(
        'Treinamento assinado não pode ser alterado. Registre uma nova revisão para retificação.',
      );
    }
  }

  async findByUserId(userId: string): Promise<Training[]> {
    const scope = this.getSiteAccessScopeOrThrow();
    if (scope.hasCompanyWideAccess) {
      return this.trainingsRepository.find({
        where: { user_id: userId, company_id: scope.companyId },
      });
    }

    const qb = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoin('training.user', 'user')
      .where('training.user_id = :userId', { userId })
      .andWhere('training.company_id = :tenantId', {
        tenantId: scope.companyId,
      })
      .andWhere('training.deleted_at IS NULL');
    this.applyUserSiteScope(qb, 'user', scope);
    return qb.getMany();
  }

  async findExpirySummary() {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    // O banco compara datas civis; a substituição compara instantes.
    const now = new Date();
    const today = getBrazilCivilDateStartAsUtc(now);
    const limitDate = addUtcCalendarDays(today, 30);

    const supersessionSelect = {
      id: true,
      user_id: true,
      nome: true,
      nr_codigo: true,
      data_conclusao: true,
      data_vencimento: true,
      bloqueia_operacao_quando_vencido: true,
    };

    // Quem saiu do cadastro continua no certificado, mas não gera pendência.
    const [total, expiredRaw, expiringSoonRaw] = await Promise.all([
      this.count({ where: { user: { deletedAt: IsNull() } } }),
      this.trainingsRepository.find({
        where: this.withUserSiteScope(
          {
            company_id: tenantId,
            data_vencimento: LessThan(today),
            user: { deletedAt: IsNull() },
          },
          scope,
        ),
        select: supersessionSelect,
      }),
      this.trainingsRepository.find({
        where: this.withUserSiteScope(
          {
            company_id: tenantId,
            data_vencimento: Between(today, limitDate),
            user: { deletedAt: IsNull() },
          },
          scope,
        ),
        select: supersessionSelect,
      }),
    ]);

    const userIds = [
      ...new Set([
        ...expiredRaw.map((t) => t.user_id),
        ...expiringSoonRaw.map((t) => t.user_id),
      ]),
    ];
    const records = userIds.length
      ? await this.trainingsRepository.find({
          where: { company_id: tenantId, user_id: In(userIds) },
          select: supersessionSelect,
        })
      : [];

    const expired = excludeSupersededTrainings(expiredRaw, records, now).length;
    const expiringSoon = excludeSupersededTrainings(
      expiringSoonRaw,
      records,
      now,
    ).length;

    return {
      total,
      expired,
      expiringSoon,
      valid: total - expired - expiringSoon,
    };
  }

  async findExpiring(days: number) {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const now = new Date();
    const today = getBrazilCivilDateStartAsUtc(now);
    const future = addUtcCalendarDays(today, days);

    const qb = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .where('training.data_vencimento BETWEEN :today AND :future', {
        today,
        future,
      });

    qb.andWhere('training.deleted_at IS NULL');
    qb.andWhere('user.deletedAt IS NULL');
    qb.andWhere('training.company_id = :tenantId', { tenantId });
    this.applyUserSiteScope(qb, 'user', scope);

    const expiring = await qb.getMany();
    const userIds = [...new Set(expiring.map((t) => t.user_id))];
    const records = userIds.length
      ? await this.trainingsRepository.find({
          where: { company_id: tenantId, user_id: In(userIds) },
          select: {
            id: true,
            user_id: true,
            nome: true,
            nr_codigo: true,
            data_conclusao: true,
            data_vencimento: true,
            bloqueia_operacao_quando_vencido: true,
          },
        })
      : [];
    return excludeSupersededTrainings(expiring, records, now);
  }

  async dispatchExpiryNotifications(days: number) {
    const expiring = await this.findExpiring(days);
    // Simulação de envio de notificações
    return {
      dispatched: expiring.length,
      timestamp: new Date(),
    };
  }

  async findBlockingUsers() {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const now = new Date();

    const qb = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .where('training.data_vencimento < :today', {
        today: getBrazilCivilDateStartAsUtc(now),
      })
      .andWhere('training.bloqueia_operacao_quando_vencido = :blocking', {
        blocking: true,
      });

    qb.andWhere('training.deleted_at IS NULL');
    qb.andWhere('user.deletedAt IS NULL');
    qb.andWhere('training.company_id = :tenantId', { tenantId });
    this.applyUserSiteScope(qb, 'user', scope);

    const expired = await qb.getMany();
    const userIds = [...new Set(expired.map((t) => t.user_id))];
    const records = userIds.length
      ? await this.trainingsRepository.find({
          where: { company_id: tenantId, user_id: In(userIds) },
          select: {
            id: true,
            user_id: true,
            nome: true,
            nr_codigo: true,
            data_conclusao: true,
            data_vencimento: true,
            bloqueia_operacao_quando_vencido: true,
          },
        })
      : [];
    const trainings = excludeSupersededTrainings(expired, records, now);

    const usersMap = new Map<string, BlockingTrainingUser>();
    trainings.forEach((t) => {
      if (!usersMap.has(t.user_id)) {
        usersMap.set(t.user_id, {
          user: t.user,
          blockingTrainings: [],
        });
      }

      const userEntry = usersMap.get(t.user_id);
      if (userEntry) {
        userEntry.blockingTrainings.push(t);
      }
    });

    return Array.from(usersMap.values());
  }

  async getComplianceByUser(userId: string) {
    // Sem isto, alguém de outra obra ou inexistente sairia como "em dia".
    await this.assertUserInCurrentScope(
      userId,
      this.getSiteAccessScopeOrThrow(),
    );
    const trainings = await this.findByUserId(userId);
    const now = new Date();
    const expired = excludeSupersededTrainings(
      trainings.filter((t) => isBrazilCivilDateExpired(t.data_vencimento, now)),
      trainings,
      now,
    );

    return {
      userId,
      isCompliant: expired.length === 0,
      totalTrainings: trainings.length,
      expiredCount: expired.length,
      expiredTrainings: expired,
    };
  }

  async count(options?: FindManyOptions<Training>): Promise<number> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;

    const scopedWhere = options?.where;
    const where = (
      Array.isArray(scopedWhere) ? scopedWhere : [scopedWhere ?? {}]
    ).flatMap((clause) =>
      this.withUserSiteScope({ ...clause, company_id: tenantId }, scope),
    );

    return this.trainingsRepository.count({
      ...(options ?? {}),
      where,
    });
  }

  async exportExcel(): Promise<Buffer> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const qb = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .select([
        'training.nr_codigo',
        'training.nome',
        'training.data_vencimento',
        'training.data_conclusao',
        'training.carga_horaria',
        'training.created_at',
        'user.nome',
      ])
      .where('training.deleted_at IS NULL')
      .orderBy('training.data_vencimento', 'ASC');
    qb.andWhere('training.company_id = :tenantId', { tenantId });
    this.applyUserSiteScope(qb, 'user', scope);
    const trainings = await this.restoreNames(await qb.getMany());

    const now = new Date();
    const rows = trainings.map((t) => {
      const expirationEnd = resolveBrazilCivilDateEndOfDay(t.data_vencimento);
      const status = !t.data_vencimento
        ? 'Sem validade'
        : isBrazilCivilDateExpired(t.data_vencimento, now)
          ? 'Vencido'
          : expirationEnd &&
              (expirationEnd.getTime() - now.getTime()) /
                (1000 * 60 * 60 * 24) <=
                30
            ? 'Vencendo em breve'
            : 'Em dia';
      return {
        'Código NR': t.nr_codigo ?? '',
        Nome: t.nome,
        Status: status,
        'Data de Vencimento': formatBrazilDate(t.data_vencimento),
        'Data de Conclusão': formatBrazilDate(t.data_conclusao),
        'Carga Horária (h)': t.carga_horaria ?? '',
        Funcionário: t.user?.nome ?? '',
      };
    });

    return jsonToExcelBuffer(rows, 'Treinamentos');
  }
}
