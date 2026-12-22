import {
  BadRequestException,
  ConflictException,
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
  IsNull,
  LessThan,
  type FindManyOptions,
  type FindOptionsSelect,
  type FindOptionsWhere,
  In,
  Repository,
} from 'typeorm';
import { jsonToExcelBuffer } from '../../shared/utils/excel.util';
import { Training } from './entities/training.entity';
import { excludeSupersededTrainings } from './training-supersession';
import { lockAndAssertRowVersion } from '../../shared/database/row-version.util';
import { CreateTrainingDto } from './dto/create-training.dto';
import { UpdateTrainingDto } from './dto/update-training.dto';
import { TenantService } from '../../shared/tenant/tenant.service';
import { DocumentUser, User } from '../users/entities/user.entity';
import { assertTenantOwnedUserReference } from '../../shared/tenant/assert-tenant-owned-user-reference';
import {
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
import { SignaturesService } from '../signatures/signatures.service';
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
  'user_id',
  'auditado_por_id',
  'data_auditoria',
  'resultado_auditoria',
  'notas_auditoria',
] as const satisfies ReadonlyArray<keyof UpdateTrainingDto>;

function pickDefinedTrainingChanges(dto: UpdateTrainingDto): Partial<Training> {
  const changes: Record<string, unknown> = {};
  for (const field of TRAINING_UPDATABLE_FIELDS) {
    if (dto[field] !== undefined) {
      changes[field] = dto[field];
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
      company_id: tenantId,
    });
    const saved = await this.trainingsRepository.save(training);
    this.metricsService?.incrementTrainingRegistered(
      saved.company_id,
      saved.nr_codigo || saved.nome,
    );
    return saved;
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
        relations: ['user', 'company'],
        select: { ...TRAINING_LIST_SELECT, company: COMPANY_SUMMARY_SELECT },
        order: { data_vencimento: 'ASC' },
        skip,
        take: limit,
      });

      return toOffsetPage(await this.restoreNames(data), total, page, limit);
    }

    const query = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .where('training.company_id = :tenantId', { tenantId })
      .andWhere('training.deleted_at IS NULL')
      .orderBy('training.data_vencimento', 'ASC')
      .skip(skip)
      .take(limit);
    this.applyUserSiteScope(query, 'user', scope);

    const [data, total] = await query.getManyAndCount();

    return toOffsetPage(await this.restoreNames(data), total, page, limit);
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
        relations: ['user', 'company'],
        select: { ...TRAINING_LIST_SELECT, company: COMPANY_SUMMARY_SELECT },
        order: { data_vencimento: 'ASC' },
        skip,
        take: limit,
      });

      return toOffsetPage(await this.restoreNames(data), total, page, limit);
    }

    const query = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .where('training.company_id = :tenantId', { tenantId })
      .andWhere('training.deleted_at IS NULL')
      .orderBy('training.data_vencimento', 'ASC')
      .skip(skip)
      .take(limit);
    this.applyUserSiteScope(query, 'user', scope);

    const [data, total] = await query.getManyAndCount();

    return toOffsetPage(await this.restoreNames(data), total, page, limit);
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

    const rows = await this.restoreNames(await qb.getMany());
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
        relations: ['user', 'company'],
        select: { company: COMPANY_SUMMARY_SELECT },
      });
      if (!training) {
        throw new NotFoundException(`Treinamento com ID ${id} não encontrado`);
      }
      return (await this.restoreNames([training]))[0];
    }

    const qb = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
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
    return (await this.restoreNames([training]))[0];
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

  async update(id: string, updateTrainingDto: UpdateTrainingDto) {
    if (updateTrainingDto.company_id !== undefined) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }
    const training = await this.findOne(id);
    await this.assertTrainingUnsigned(training);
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
      await this.assertUserInCurrentScope(
        updateTrainingDto.user_id,
        this.getSiteAccessScopeOrThrow(),
      );
    }
    this.assertTrainingDateOrder(
      updateTrainingDto.data_conclusao ?? training.data_conclusao,
      updateTrainingDto.data_vencimento ?? training.data_vencimento,
    );
    Object.assign(training, pickDefinedTrainingChanges(updateTrainingDto));
    // Sem isto, um `attachPdf` confirmado entre a leitura e este `save` seria
    // desfeito (o `save` reverte `pdf_file_key`/hash para os valores lidos).
    return this.trainingsRepository.manager.transaction(async (manager) => {
      await lockAndAssertRowVersion(
        manager,
        Training,
        training.id,
        loadedVersion,
        'O treinamento',
      );
      await this.assertTrainingUnsigned(training);
      return manager.getRepository(Training).save(training);
    });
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
      'TREINAMENTO',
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
    const now = new Date();
    const limitDate = new Date();
    limitDate.setDate(now.getDate() + 30);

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
            data_vencimento: LessThan(now),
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
            data_vencimento: Between(now, limitDate),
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
    const future = new Date();
    future.setDate(now.getDate() + days);

    const qb = this.trainingsRepository
      .createQueryBuilder('training')
      .leftJoinAndSelect('training.user', 'user')
      .leftJoin('training.company', 'company')
      .addSelect(companySummaryColumns('company'))
      .where('training.data_vencimento BETWEEN :now AND :future', {
        now,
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
      .where('training.data_vencimento < :now', { now })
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
    const trainings = await this.findByUserId(userId);
    const now = new Date();
    const expired = excludeSupersededTrainings(
      trainings.filter((t) => new Date(t.data_vencimento) < now),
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
      const vencimento = t.data_vencimento ? new Date(t.data_vencimento) : null;
      const status = !vencimento
        ? 'Sem validade'
        : vencimento < now
          ? 'Vencido'
          : (vencimento.getTime() - now.getTime()) / (1000 * 60 * 60 * 24) <= 30
            ? 'Vencendo em breve'
            : 'Em dia';
      return {
        'Código NR': t.nr_codigo ?? '',
        Nome: t.nome,
        Status: status,
        'Data de Vencimento': vencimento
          ? vencimento.toLocaleDateString('pt-BR')
          : '',
        'Data de Conclusão': t.data_conclusao
          ? new Date(t.data_conclusao).toLocaleDateString('pt-BR')
          : '',
        'Carga Horária (h)': t.carga_horaria ?? '',
        Funcionário: t.user?.nome ?? '',
      };
    });

    return jsonToExcelBuffer(rows, 'Treinamentos');
  }
}
