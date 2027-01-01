import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Readable } from 'node:stream';
import { In, IsNull, Repository } from 'typeorm';
import { TenantService } from '../../shared/tenant/tenant.service';
import { resolveSiteAccessScopeFromTenantService } from '../../shared/tenant/site-access-scope.util';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { DocumentGovernanceService } from '../document-registry/document-governance.service';
import {
  normalizeOffsetPagination,
  OffsetPage,
  toOffsetPage,
} from '../../shared/utils/offset-pagination.util';
import { normalizeOptionalSearchQuery } from '../../shared/utils/query-normalization.util';
import { escapeLikePattern } from '../../shared/utils/sql.util';
import {
  GovernedPdfAccessAvailability,
  GovernedPdfAccessResponseDto,
} from '../../shared/dto/governed-pdf-access-response.dto';
import { Site } from '../sites/entities/site.entity';
import { User } from '../users/entities/user.entity';
import {
  findRemovedPeople,
  restoreRetainedNames,
} from '../users/document-people';
import { assertActiveCatalogEntityId } from '../../shared/utils/document-catalog.util';
import { UserSite } from '../users/entities/user-site.entity';
import {
  cleanupUploadedFile,
  storageKeyFingerprint,
} from '../../shared/storage/storage-compensation.util';
import { FORENSIC_EVENT_TYPES } from '../forensic-trail/forensic-trail.constants';
import { Arr, ArrStatus, ARR_ALLOWED_TRANSITIONS } from './entities/arr.entity';
import { CreateArrDto } from './dto/create-arr.dto';
import { UpdateArrDto } from './dto/update-arr.dto';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { generateOfficialArrPdf } from './arr-official-pdf';
import { SignaturesService } from '../signatures/signatures.service';
import { buildPublicValidationUrl as buildSharedPublicValidationUrl } from '../../shared/security/public-app-origin.util';
import { postgresDateColumnToCivilDateString } from '../../shared/utils/document-calendar.util';

export type ArrPdfAccessAvailability = GovernedPdfAccessAvailability;

const ARR_PDF_SIGNED_URL_EXPIRY_SECONDS = parseInt(
  process.env.ARR_PDF_SIGNED_URL_EXPIRY_SECONDS || '900',
  10,
);

type ArrPdfEmissionContext = {
  userId?: string;
};

@Injectable()
export class ArrsService {
  private readonly logger = new Logger(ArrsService.name);

  constructor(
    @InjectRepository(Arr)
    private readonly arrRepository: Repository<Arr>,
    private readonly tenantService: TenantService,
    private readonly documentStorageService: DocumentStorageService,
    private readonly documentGovernanceService: DocumentGovernanceService,
    private readonly publicValidationGrantService: PublicValidationGrantService,
    @Inject(forwardRef(() => SignaturesService))
    private readonly signaturesService: SignaturesService,
  ) {}

  /**
   * Código documental + token de validação pública (grant) da ARR.
   * O código é determinístico (mesmo do anexo do PDF final), então o token
   * vale antes e depois da emissão.
   */
  async getValidationContext(
    id: string,
  ): Promise<{ documentCode: string; token: string | null }> {
    const arr = await this.findOne(id);
    const documentCode = arr.document_code || this.buildArrDocumentCode(arr);
    let token: string | null = null;

    try {
      token = await this.publicValidationGrantService.issueToken({
        code: documentCode,
        companyId: arr.company_id,
        portal: 'arr_public_validation',
        documentId: arr.id,
      });
    } catch (error) {
      this.logger.warn({
        event: 'arr_validation_token_unavailable',
        arrId: arr.id,
        companyId: arr.company_id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }

    return { documentCode, token };
  }

  private getSiteAccessScopeOrThrow(options?: {
    allowMissingSiteScope?: boolean;
  }) {
    return resolveSiteAccessScopeFromTenantService(
      this.tenantService,
      'ARR',
      options,
    );
  }

  private assertSiteAllowed(siteId: string): void {
    const scope = this.getSiteAccessScopeOrThrow();
    if (!scope.hasCompanyWideAccess && !scope.siteIds.includes(siteId)) {
      throw new ForbiddenException(
        'ARR fora do escopo de obra do usuário atual.',
      );
    }
  }

  private buildTenantScopedIdsWhere(ids: string[], tenantId: string) {
    return ids.map((id) => ({
      id,
      deleted_at: IsNull(),
      company_id: tenantId,
    }));
  }

  async create(createArrDto: CreateArrDto): Promise<Arr> {
    const { participants, company_id, ...rest } = createArrDto;
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;

    if (company_id !== undefined) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }
    this.assertSiteAllowed(rest.site_id);

    const participantIds = this.normalizeUniqueIds(participants);
    await this.assertRelationsBelongToCompany({
      companyId: tenantId,
      siteId: rest.site_id,
      responsavelId: rest.responsavel_id,
      participantIds,
    });

    const arr = this.arrRepository.create({
      ...rest,
      company_id: tenantId,
      nivel_risco: this.resolveNivelRisco(rest.probabilidade, rest.severidade),
      participants: participantIds.map((id) => ({ id }) as User),
    });

    const saved = await this.arrRepository.save(arr);
    this.logger.log({
      event: 'arr_created',
      arrId: saved.id,
      companyId: saved.company_id,
    });
    return saved;
  }

  async findPaginated(opts?: {
    page?: number;
    limit?: number;
    search?: string;
    status?: ArrStatus;
  }): Promise<OffsetPage<Arr>> {
    const scope = this.getSiteAccessScopeOrThrow({
      allowMissingSiteScope: true,
    });
    const tenantId = scope.companyId;
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    const idsQuery = this.arrRepository
      .createQueryBuilder('arr')
      .select('arr.id', 'id')
      .where('arr.deleted_at IS NULL')
      .orderBy('arr.created_at', 'DESC')
      .skip(skip)
      .take(limit);

    const countQuery = this.arrRepository
      .createQueryBuilder('arr')
      .where('arr.deleted_at IS NULL');

    idsQuery.andWhere('arr.company_id = :tenantId', { tenantId });
    countQuery.andWhere('arr.company_id = :tenantId', { tenantId });

    if (!scope.hasCompanyWideAccess) {
      if (scope.siteIds.length === 0) {
        idsQuery.andWhere('1 = 0');
        countQuery.andWhere('1 = 0');
      } else {
        idsQuery.andWhere('arr.site_id IN (:...currentSiteIds)', {
          currentSiteIds: scope.siteIds,
        });
        countQuery.andWhere('arr.site_id IN (:...currentSiteIds)', {
          currentSiteIds: scope.siteIds,
        });
      }
    }

    const searchTerm = normalizeOptionalSearchQuery(opts?.search);
    if (searchTerm) {
      const search = `%${escapeLikePattern(searchTerm.toLowerCase())}%`;
      const condition =
        "(LOWER(arr.titulo) LIKE :search ESCAPE '\\' OR LOWER(arr.atividade_principal) LIKE :search ESCAPE '\\' OR LOWER(COALESCE(arr.frente_trabalho, '')) LIKE :search ESCAPE '\\' OR LOWER(arr.risco_identificado) LIKE :search ESCAPE '\\')";
      idsQuery.andWhere(condition, { search });
      countQuery.andWhere(condition, { search });
    }

    if (opts?.status) {
      idsQuery.andWhere('arr.status = :status', { status: opts.status });
      countQuery.andWhere('arr.status = :status', { status: opts.status });
    }

    const [rows, total] = await Promise.all([
      idsQuery.getRawMany<{ id: string }>(),
      countQuery.getCount(),
    ]);

    const ids = rows.map((row) => row.id);
    if (ids.length === 0) {
      return toOffsetPage([], total, page, limit);
    }

    const data = await this.arrRepository.find({
      where: this.buildTenantScopedIdsWhere(ids, tenantId),
      relations: ['site', 'responsavel', 'participants', 'company'],
    });

    const ordered = ids
      .map((id) => data.find((item) => item.id === id))
      .filter((item): item is Arr => Boolean(item));
    await restoreRetainedNames(this.arrRepository.manager, 'arr', ordered);

    return toOffsetPage(ordered, total, page, limit);
  }

  async findOne(id: string): Promise<Arr> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const arr = await this.arrRepository.findOne({
      where: {
        id,
        company_id: tenantId,
        deleted_at: IsNull(),
        ...(!scope.hasCompanyWideAccess ? { site_id: In(scope.siteIds) } : {}),
      },
      relations: ['site', 'responsavel', 'participants', 'company'],
    });

    if (!arr) {
      throw new NotFoundException(
        `Análise de Risco Rápida com ID ${id} não encontrada.`,
      );
    }

    await restoreRetainedNames(this.arrRepository.manager, 'arr', [arr]);
    return arr;
  }

  async update(id: string, updateArrDto: UpdateArrDto): Promise<Arr> {
    // SGS-ARR-BE-009: company_id must not be accepted in update payloads
    const { participants, company_id, ...rest } =
      updateArrDto as UpdateArrDto & {
        company_id?: unknown;
      };
    if (company_id !== undefined) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }

    // SGS-ARR-CONC-008: acquire row-level lock to prevent lost-update races
    const arr = await this.arrRepository.manager.transaction(
      async (manager) => {
        const repo = manager.getRepository(Arr);
        const locked = await repo
          .createQueryBuilder('arr')
          .setLock('pessimistic_write', undefined, ['arr'])
          .where('arr.id = :id', { id })
          .andWhere('arr.deleted_at IS NULL')
          .getOne()
          .catch((err: { code?: string }) => {
            if (err?.code === '55P03') {
              throw new ConflictException(
                'ARR sendo editada simultaneamente. Tente novamente.',
              );
            }
            throw err;
          });

        if (!locked) {
          throw new NotFoundException(
            `Análise de Risco Rápida com ID ${id} não encontrada.`,
          );
        }

        await this.assertArrContentMutable(locked);

        if (rest.site_id) {
          this.assertSiteAllowed(rest.site_id);
        }
        // A linha travada vem sem os participantes: sem esta leitura, editar só
        // o título os apagaria.
        const current = await repo.findOne({
          select: { id: true, participants: { id: true } },
          where: { id: locked.id },
          relations: { participants: true },
        });
        const currentParticipantIds = current
          ? this.getParticipantIds(current)
          : [];
        const participantIds =
          participants !== undefined
            ? this.normalizeUniqueIds(participants)
            : currentParticipantIds;

        await this.assertRelationsBelongToCompany({
          companyId: locked.company_id,
          siteId: rest.site_id ?? locked.site_id,
          skipSiteCheck:
            rest.site_id === undefined || rest.site_id === locked.site_id,
          responsavelId: rest.responsavel_id ?? locked.responsavel_id,
          participantIds,
          alreadyInDocument: [locked.responsavel_id, ...currentParticipantIds],
        });

        Object.assign(locked, rest);

        // SGS-ARR-BR-002: always derive nivel_risco from the matrix
        locked.nivel_risco = this.resolveNivelRisco(
          locked.probabilidade,
          locked.severidade,
        );

        locked.participants = participantIds.map((participantId) => ({
          id: participantId,
        })) as User[];

        return repo.save(locked);
      },
    );

    this.logger.log({
      event: 'arr_updated',
      arrId: arr.id,
      companyId: arr.company_id,
    });
    return arr;
  }

  async updateStatus(id: string, status: ArrStatus): Promise<Arr> {
    // SGS-ARR-CONC-008: acquire lock before evaluating transitions
    const saved = await this.arrRepository.manager.transaction(
      async (manager) => {
        const repo = manager.getRepository(Arr);
        const arr = await repo
          .createQueryBuilder('arr')
          .setLock('pessimistic_write', undefined, ['arr'])
          .where('arr.id = :id', { id })
          .andWhere('arr.deleted_at IS NULL')
          .getOne()
          .catch((err: { code?: string }) => {
            if (err?.code === '55P03') {
              throw new ConflictException(
                'ARR sendo editada simultaneamente. Tente novamente.',
              );
            }
            throw err;
          });

        if (!arr) {
          throw new NotFoundException(
            `Análise de Risco Rápida com ID ${id} não encontrada.`,
          );
        }

        if (arr.status === ArrStatus.ARQUIVADA) {
          throw new BadRequestException(
            'Documento arquivado não pode ter o status alterado.',
          );
        }

        await this.assertArrContentMutable(arr);

        const allowed = ARR_ALLOWED_TRANSITIONS[arr.status] || [];
        if (!allowed.includes(status)) {
          throw new BadRequestException(
            `Transição inválida: ${arr.status} → ${status}. Permitidas: ${allowed.join(', ') || 'nenhuma'}`,
          );
        }

        arr.status = status;
        return repo.save(arr);
      },
    );

    this.logger.log({
      event: 'arr_status_updated',
      arrId: saved.id,
      companyId: saved.company_id,
      nextStatus: saved.status,
    });
    return saved;
  }

  async attachPdf(
    id: string,
    file: Express.Multer.File,
    context: ArrPdfEmissionContext = {},
  ): Promise<{
    fileKey: string;
    folderPath: string;
    originalName: string;
    storageMode: 's3';
    degraded: boolean;
    message: string;
  }> {
    const arr = await this.findOne(id);
    this.assertFinalDocumentMutable(arr);
    this.assertReadyForFinalDocument(arr);
    if (!arr.site_id) {
      throw new BadRequestException(
        'ARR sem obra/setor vinculado não pode receber PDF final.',
      );
    }

    const key = this.documentStorageService.generateDocumentKey(
      arr.company_id,
      'arr',
      arr.id,
      file.originalname,
      { folderSegments: ['sites', arr.site_id] },
    );
    const folder = key.split('/').slice(0, -1).join('/');
    const storageMode = 's3' as const;
    const documentCode = arr.document_code || this.buildArrDocumentCode(arr);
    const pdfGeneratedAt = new Date();

    const uploadedReference =
      await this.documentStorageService.uploadFileWithCapability(
        this.documentStorageService.referenceForExistingObject(
          key,
          { resourceType: 'arr', resourceId: arr.id },
          'p1-document-storage-uploadFile',
        ),
        file.buffer,
        file.mimetype,
      );

    try {
      const { hash } =
        await this.documentGovernanceService.registerFinalDocument({
          companyId: arr.company_id,
          module: 'arr',
          entityId: arr.id,
          title: arr.titulo || 'Análise de Risco Rápida',
          documentDate:
            postgresDateColumnToCivilDateString(arr.data) || arr.created_at,
          documentCode,
          fileKey: key,
          folderPath: folder,
          originalName: file.originalname,
          mimeType: file.mimetype,
          createdBy: context.userId,
          fileBuffer: file.buffer,
          persistEntityMetadata: async (manager, computedHash) => {
            const updateResult = await manager.getRepository(Arr).update(
              { id, pdf_file_key: IsNull() },
              {
                pdf_file_key: key,
                pdf_folder_path: folder,
                pdf_original_name: file.originalname,
                document_code: documentCode,
                final_pdf_hash_sha256: computedHash,
                pdf_generated_at: pdfGeneratedAt,
                emitted_by_user_id: context.userId ?? null,
                status:
                  arr.status === ArrStatus.ANALISADA
                    ? ArrStatus.TRATADA
                    : arr.status,
              },
            );
            if (updateResult.affected !== 1) {
              throw new ConflictException('A ARR já possui PDF final emitido.');
            }
          },
        });
      if (!hash) {
        throw new BadRequestException(
          'Falha ao registrar a integridade do PDF final da ARR.',
        );
      }
    } catch (error) {
      await cleanupUploadedFile(this.logger, `arr:${arr.id}`, key, (fileKey) =>
        uploadedReference.key === fileKey
          ? this.documentStorageService.deleteFile(uploadedReference)
          : Promise.resolve(),
      );
      throw error;
    }

    this.logger.log({
      event: 'arr_pdf_attached',
      arrId: arr.id,
      companyId: arr.company_id,
      keyFingerprint: storageKeyFingerprint(key),
      previousStatus: arr.status,
      nextStatus:
        arr.status === ArrStatus.ANALISADA ? ArrStatus.TRATADA : arr.status,
      documentCode,
      pdfGeneratedAt: pdfGeneratedAt.toISOString(),
      emittedByUserId: context.userId ?? null,
    });

    return {
      fileKey: key,
      folderPath: folder,
      originalName: file.originalname,
      storageMode,
      degraded: false,
      message:
        'PDF final da Análise de Risco Rápida emitido e registrado com sucesso.',
    };
  }

  /**
   * Emite o PDF final no backend e registra a mesma trilha governada usada
   * pelo upload legado. O browser nunca controla conteúdo, status ou hash.
   */
  async generateFinalPdf(
    id: string,
    userId?: string,
  ): Promise<
    GovernedPdfAccessResponseDto & {
      generated: boolean;
      degraded: boolean;
    }
  > {
    const arr = await this.findOne(id);

    if (arr.pdf_file_key) {
      return { ...(await this.getPdfAccess(id)), generated: false };
    }

    this.assertFinalDocumentMutable(arr);
    this.assertReadyForFinalDocument(arr);

    const validation = await this.getValidationContext(id);
    const documentDate =
      arr.data instanceof Date
        ? arr.data.toISOString().slice(0, 10)
        : String(arr.data).slice(0, 10);
    const generatedAt = arr.data
      ? `${documentDate}T12:00:00.000Z`
      : new Date().toISOString();
    let logoBase64: string | null = null;
    let logoFormat: 'PNG' | 'JPEG' = 'PNG';
    const logoKey = arr.company?.logo_storage_key;
    if (logoKey) {
      try {
        const logoBuf = await this.documentStorageService.downloadFileBuffer(
          this.documentStorageService.referenceForExistingObject(
            logoKey,
            { resourceType: 'company', resourceId: arr.company_id },
            'p1-document-storage-downloadFileBuffer',
          ),
        );
        logoBase64 = logoBuf.toString('base64');
        logoFormat = arr.company?.logo_content_type?.includes('png')
          ? 'PNG'
          : 'JPEG';
      } catch {
        // logo inacessível — segue com fallback textual
      }
    }
    const buffer = await generateOfficialArrPdf(
      arr,
      validation.documentCode,
      this.buildPublicValidationUrl(validation.documentCode, validation.token),
      generatedAt,
      { logoBase64, logoFormat },
    );

    const originalName = `${this.safePdfName(arr.titulo || arr.id)}.pdf`;
    const generatedFile = {
      fieldname: 'file',
      originalname: originalName,
      encoding: '7bit',
      mimetype: 'application/pdf',
      size: buffer.length,
      destination: '',
      filename: originalName,
      path: '',
      buffer,
      stream: Readable.from(buffer),
    };

    try {
      const access = await this.attachPdf(id, generatedFile, { userId });
      return { ...(await this.getPdfAccess(id)), generated: true, ...access };
    } catch (error) {
      const latest = await this.findOne(id).catch(() => null);
      if (latest?.pdf_file_key) {
        return { ...(await this.getPdfAccess(id)), generated: false };
      }
      throw error;
    }
  }

  async getPdfAccess(id: string): Promise<
    GovernedPdfAccessResponseDto & {
      degraded: boolean;
    }
  > {
    const arr = await this.findOne(id);

    if (!arr.pdf_file_key) {
      return {
        entityId: arr.id,
        hasFinalPdf: false,
        availability: 'not_emitted',
        message:
          'A Análise de Risco Rápida ainda não possui PDF final emitido.',
        degraded: false,
        fileKey: null,
        folderPath: null,
        originalName: null,
        url: null,
      };
    }

    let availability: ArrPdfAccessAvailability = 'ready';
    let degraded = false;
    let url: string | null = null;
    let message = 'PDF final governado disponível para acesso.';

    try {
      url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          arr.pdf_file_key,
          {
            resourceType: 'arr',
            resourceId: arr.id,
          },
          'p1-document-storage-getSignedUrl',
        ),
        ARR_PDF_SIGNED_URL_EXPIRY_SECONDS,
      );
    } catch {
      availability = 'registered_without_signed_url';
      degraded = true;
      message =
        'PDF final registrado, mas a URL segura não está disponível no momento.';
    }

    return {
      entityId: arr.id,
      hasFinalPdf: true,
      availability,
      message,
      degraded,
      fileKey: arr.pdf_file_key,
      folderPath: arr.pdf_folder_path,
      originalName: arr.pdf_original_name,
      url,
    };
  }

  async remove(id: string): Promise<void> {
    const arr = await this.findOne(id);
    if (arr.pdf_file_key) {
      throw new ConflictException(
        'Somente ARRs sem PDF final podem ser removidas. Use os fluxos formais de cancelamento/encerramento para registros já emitidos.',
      );
    }
    await this.assertArrContentMutable(arr);

    await this.documentGovernanceService.removeFinalDocumentReference({
      companyId: arr.company_id,
      module: 'arr',
      entityId: arr.id,
      trailEventType: FORENSIC_EVENT_TYPES.FINAL_DOCUMENT_REMOVED,
      trailMetadata: { removalMode: 'soft_delete' },
      removeEntityState: async (manager) => {
        await manager.getRepository(Arr).softDelete(id);
      },
      cleanupStoredFile: (fileKey) =>
        this.documentStorageService.deleteFile(
          this.documentStorageService.referenceForExistingObject(
            fileKey,
            { resourceType: 'arr', resourceId: arr.id },
            'p1-document-storage-deleteFile',
          ),
        ),
    });

    this.logger.log({
      event: 'arr_archived',
      arrId: arr.id,
      companyId: arr.company_id,
    });
  }

  private assertReadyForFinalDocument(arr: Arr): void {
    if (arr.status === ArrStatus.RASCUNHO) {
      throw new BadRequestException(
        'O documento precisa estar analisado ou tratado antes da emissão do PDF final.',
      );
    }

    if (arr.status === ArrStatus.ARQUIVADA) {
      throw new BadRequestException(
        'Documento arquivado não pode ter PDF final emitido.',
      );
    }

    if (this.getParticipantIds(arr).length === 0) {
      throw new BadRequestException(
        'O documento precisa ter participantes definidos antes da emissão do PDF final.',
      );
    }
  }

  private safePdfName(value: string): string {
    const normalized = String(value)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 100);
    return `ARR_${normalized || 'documento'}`;
  }

  private assertFinalDocumentMutable(arr: Arr): void {
    if (arr.pdf_file_key) {
      throw new ConflictException(
        'Documento com PDF final emitido. Gere um novo registro para alterações.',
      );
    }

    if (arr.status === ArrStatus.ARQUIVADA) {
      throw new BadRequestException(
        'Documento arquivado. Gere um novo registro para retomar o fluxo.',
      );
    }
  }

  private async assertArrContentMutable(arr: Arr): Promise<void> {
    this.assertFinalDocumentMutable(arr);
    const signatures = await this.signaturesService.findByDocument(
      arr.id,
      'ARR',
    );
    if (signatures.length > 0) {
      throw new ConflictException(
        'ARR assinada não pode ser alterada. Gere uma nova revisão para retificação.',
      );
    }
  }

  private resolveNivelRisco(probabilidade: string, severidade: string): string {
    // Matriz de risco 3x4: probabilidade × severidade → nível
    const matrix: Record<string, Record<string, string>> = {
      baixa: {
        leve: 'baixo',
        moderada: 'baixo',
        grave: 'medio',
        critica: 'alto',
      },
      media: {
        leve: 'baixo',
        moderada: 'medio',
        grave: 'alto',
        critica: 'critico',
      },
      alta: {
        leve: 'medio',
        moderada: 'alto',
        grave: 'critico',
        critica: 'critico',
      },
    };
    return matrix[probabilidade]?.[severidade] ?? 'alto';
  }

  private getParticipantIds(arr: Arr): string[] {
    return this.normalizeUniqueIds(
      (arr.participants || []).map((participant) => participant.id),
    );
  }

  private normalizeUniqueIds(ids?: string[]): string[] {
    return Array.from(new Set((ids || []).filter(Boolean)));
  }

  private async assertRelationsBelongToCompany(input: {
    companyId: string;
    siteId: string;
    skipSiteCheck?: boolean;
    responsavelId: string;
    participantIds: string[];
    /** Pessoas que já estão no documento: ficam nele depois de sair do cadastro. */
    alreadyInDocument?: string[];
  }): Promise<void> {
    const removedPeople = await findRemovedPeople(
      this.arrRepository.manager,
      input.alreadyInDocument ?? [],
    );
    const toCheck = (ids: string[]) =>
      ids.filter((id) => !removedPeople.has(id));

    if (!input.skipSiteCheck) {
      await this.assertSiteBelongsToCompany(input.siteId, input.companyId);
    }
    await this.assertUsersBelongToCompany(
      toCheck([input.responsavelId]),
      input.companyId,
      'Responsável',
      input.siteId,
    );
    await this.assertUsersBelongToCompany(
      toCheck(input.participantIds),
      input.companyId,
      'Participantes',
      input.siteId,
    );
  }

  private async assertSiteBelongsToCompany(
    siteId: string,
    companyId: string,
  ): Promise<void> {
    await assertActiveCatalogEntityId(
      this.arrRepository.manager.getRepository(Site),
      companyId,
      siteId,
      'Obra/setor',
      {
        missingMessage:
          'O site informado não pertence à empresa atual do documento.',
      },
    );
  }

  private async assertUsersBelongToCompany(
    userIds: string[],
    companyId: string,
    label: string,
    siteId: string,
  ): Promise<void> {
    const uniqueUserIds = this.normalizeUniqueIds(userIds);
    if (uniqueUserIds.length === 0) {
      return;
    }

    const siteLinks = await this.arrRepository.manager
      .getRepository(UserSite)
      .find({
        where: {
          user_id: In(uniqueUserIds),
          company_id: companyId,
          site_id: siteId,
        },
        select: ['user_id'],
      });

    const users = await this.arrRepository.manager.getRepository(User).find({
      where: [
        {
          id: In(uniqueUserIds),
          company_id: companyId,
          site_id: siteId,
          deletedAt: IsNull(),
        },
        {
          id: In(uniqueUserIds),
          company_id: companyId,
          site_id: IsNull(),
          deletedAt: IsNull(),
        },
        // O vínculo com a obra sobrevive à saída: a pessoa ainda precisa estar
        // no cadastro.
        {
          id: In(siteLinks.map((link) => link.user_id)),
          company_id: companyId,
          deletedAt: IsNull(),
        },
      ],
      select: ['id'],
    });

    const foundIds = new Set(users.map((user) => user.id));
    const missingIds = uniqueUserIds.filter((userId) => !foundIds.has(userId));

    if (missingIds.length > 0) {
      throw new BadRequestException(
        `${label} informado(s) não pertencem à obra/setor selecionada do documento.`,
      );
    }
  }

  private buildArrDocumentCode(
    arr: Pick<Arr, 'id' | 'titulo' | 'data' | 'created_at'>,
  ): string {
    const candidateDate = arr.data
      ? new Date(arr.data)
      : arr.created_at
        ? new Date(arr.created_at)
        : new Date();
    const year = Number.isNaN(candidateDate.getTime())
      ? new Date().getFullYear()
      : candidateDate.getFullYear();
    const reference = String(arr.id || arr.titulo || 'ARR')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(-8)
      .toUpperCase();

    return `ARR-${year}-${reference || String(Date.now()).slice(-6)}`;
  }

  private buildPublicValidationUrl(code: string, token: string | null): string {
    return buildSharedPublicValidationUrl(code, token);
  }

  private formatDocumentDate(value: string | Date): string {
    if (typeof value === 'string') {
      const dateOnlyMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:T|$)/);
      if (dateOnlyMatch) {
        return `${dateOnlyMatch[3]}/${dateOnlyMatch[2]}/${dateOnlyMatch[1]}`;
      }
    }

    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return `${String(value.getUTCDate()).padStart(2, '0')}/${String(
        value.getUTCMonth() + 1,
      ).padStart(2, '0')}/${value.getUTCFullYear()}`;
    }

    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return '—';

    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeZone: 'America/Araguaina',
    }).format(parsed);
  }
}
