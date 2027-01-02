import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { InjectRepository } from '@nestjs/typeorm';
import {
  EntityManager,
  FindManyOptions,
  FindOptionsWhere,
  In,
  IsNull,
  LessThan,
  MoreThan,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { queryToExcelBuffer } from '../../shared/utils/excel-export.util';
import { escapeLikePattern } from '../../shared/utils/sql.util';
import {
  Pt,
  PtStatus,
  PT_ALLOWED_TRANSITIONS,
  PtAtmosphericReading,
  PtEvidencePhoto,
  PtEvidencePhotoFase,
} from './entities/pt.entity';
import { PtProrrogacao } from './entities/pt-prorrogacao.entity';
import { PtAccess } from './entities/pt-acesso.entity';
import { CreatePtAccessDto } from './dto/create-pt-access.dto';
import {
  cleanupUploadedFile,
  storageKeyFingerprint,
} from '../../shared/storage/storage-compensation.util';
import { TenantService } from '../../shared/tenant/tenant.service';
import { resolveSiteAccessScopeFromTenantService } from '../../shared/tenant/site-access-scope.util';
import { CreatePtDto, PtAtmosphericReadingDto } from './dto/create-pt.dto';
import { UpdatePtDto } from './dto/update-pt.dto';
import { FinalizePtDto } from './dto/finalize-pt.dto';
import { ExtendPtDto } from './dto/extend-pt.dto';
import { LogPreApprovalReviewDto } from './dto/log-pre-approval-review.dto';
import { DocumentUser, User } from '../users/entities/user.entity';
import {
  findRemovedPeople,
  keepActiveOrSigned,
  restoreRetainedNames,
} from '../users/document-people';
import { Company } from '../companies/entities/company.entity';
import { Site } from '../sites/entities/site.entity';
import { Apr } from '../aprs/entities/apr.entity';
import { Training } from '../trainings/entities/training.entity';
import { Signature } from '../signatures/entities/signature.entity';
import { RiskCalculationService } from '../../shared/services/risk-calculation.service';
import { AuditService } from '../audit-trail/audit.service';
import { AuditAction } from '../audit-trail/enums/audit-action.enum';
import { AuditLog } from '../audit-trail/entities/audit-log.entity';
import { documentChanges } from '../audit-trail/document-changes.util';
import { RequestContext } from '../../shared/middleware/request-context.middleware';
import {
  WorkerOperationalStatusService,
  type WorkerOperationalStatus,
} from '../users/worker-operational-status.service';
import { UpdatePtApprovalRulesDto } from './dto/update-pt-approval-rules.dto';
import { ReplacePtSignaturesDto } from './dto/replace-pt-signatures.dto';
import { CreatePtSignatureDto } from './dto/create-pt-signature.dto';
import {
  normalizeOffsetPagination,
  OffsetPage,
  toOffsetPage,
} from '../../shared/utils/offset-pagination.util';
import { assertActiveCatalogEntityId } from '../../shared/utils/document-catalog.util';
import { DocumentBundleService } from '../../shared/services/document-bundle.service';
import {
  CursorPaginatedResponse,
  decodeCursorToken,
  toCursorPaginatedResponse,
} from '../../shared/utils/cursor-pagination.util';
import { WeeklyBundleFilters } from '../../shared/services/document-bundle.service';
import { DocumentGovernanceService } from '../document-registry/document-governance.service';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import type { StorageObjectReference } from '../../shared/storage/storage-object-reference';
import { SignaturesService } from '../signatures/signatures.service';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { ForensicTrailService } from '../forensic-trail/forensic-trail.service';
import { FORENSIC_EVENT_TYPES } from '../forensic-trail/forensic-trail.constants';
import { MetricsService } from '../../shared/observability/metrics.service';
import { Counter } from '@opentelemetry/api';
import {
  PtChecklistValidationError,
  evaluatePtChecklistReadiness,
  normalizeAndValidatePtChecklistsForWrite,
} from './pt-checklist-rules';
import { buildPublicValidationUrl } from '../../shared/security/public-app-origin.util';
import {
  buildPtDocumentCode as resolveCanonicalPtDocumentCode,
  generateOfficialPtPdf,
  type PtPdfSource,
} from './pt-official-pdf';
import {
  buildPetExtensionPrefill,
  computePetAccessState,
  getAtmosphericReadingViolations,
  resolvePetLimits,
  sortPetAccessesChronologically,
  type PetEffectiveLimits,
} from './pt-display';
import {
  assertPetAccessRecordingAllowed,
  assertPetCloseReasonAfterAbandono,
  assertPetNoWorkersInsideOnCancel,
  assertPetNoWorkersInsideOnClose,
  validateAndBuildPetAccessRecord,
} from './pet-access.rules';
import {
  assertPetExtensionWindow,
  assertValidPetApprovalRuleSettings,
  collectPetAtmosphericBlockers,
  collectPetHealthAndTrainingBlockers,
  collectPetIdentificationAndWindowBlockers,
  collectPetPeopleAndSignatureBlockers,
  findLatestAtmosphericReading,
  isCalibrationValidOnReadingDate,
  validatePetWriteFieldsOrThrow,
} from './pet-nr33.rules';

export const PTS_DOMAIN_METRICS = 'PTS_DOMAIN_METRICS';

// Throttle: evita UPDATE desnecessário quando múltiplas requests chegam simultaneamente.
// Valor em ms. Em produção com 2 instâncias cada uma tem seu próprio throttle
// — redundância intencional (ambas podem expirar, mas no máximo 1×/60s por instância).
const EXPIRE_REFRESH_THROTTLE_MS = 60_000;

import { GovernedPdfAccessAvailability } from '../../shared/dto/governed-pdf-access-response.dto';
import { assertNotEditedSince } from '../../shared/database/row-version.util';
import { dropStaleRelations } from '../../shared/database/stale-relations.util';
import {
  formatBrazilDate,
  formatBrazilDateTime,
} from '../../shared/utils/document-calendar.util';
import { RecordBusyException } from '../../shared/exceptions/conflict.exceptions';
import { editedValue } from '../../shared/utils/edited-value.util';

type PreApprovalChecklist = Record<string, unknown>;
type PtPdfAccessAvailability = GovernedPdfAccessAvailability;
type PreApprovalReviewPayload = {
  stage?: string;
  readyForRelease?: boolean;
  blockers?: unknown;
  unansweredChecklistItems?: number;
  adverseChecklistItems?: number;
  pendingSignatures?: number;
  hasRapidRiskBlocker?: boolean;
  warnings?: unknown;
  checklist?: unknown;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

// Coordenação de concorrência das transições de PT (espelha o módulo APR).
// FOR NO KEY UPDATE NOWAIT falha imediatamente com 55P03 quando outra
// transição já travou a linha; reprocessamos com backoff curto e, esgotadas
// as tentativas, devolvemos um 409 amigável em vez do erro cru do Postgres
// (500). NO KEY UPDATE (e não UPDATE) para não colidir com a checagem de FK
// de quem grava filhos da PT ao mesmo tempo.
const POSTGRES_LOCK_NOT_AVAILABLE_CODE = '55P03';
const PT_ROW_LOCK_RETRY_DELAYS_MS = [50, 100, 200] as const;
const PT_ALLOWED_ID_BATCH_SIZE = 1000;
const PT_EXPORT_PAGE_SIZE = 5000;

const PT_FINAL_PDF_ALLOWED_STATUSES = new Set<PtStatus>([
  PtStatus.APROVADA,
  PtStatus.ENCERRADA,
  PtStatus.EXPIRADA,
]);

// Fotos 'durante'/'depois' acontecem após a aprovação — por isso evidências
// continuam mutáveis em Aprovada/Expirada. O PDF final é o congelamento único.
const PT_EVIDENCE_MUTABLE_STATUSES = new Set<PtStatus>([
  PtStatus.PENDENTE,
  PtStatus.APROVADA,
  PtStatus.EXPIRADA,
]);

const GOVERNED_PT_PHOTO_REF_PREFIX = 'gst:pt-photo:';
const GOVERNED_PT_CHECKLIST_ANEXO_REF_PREFIX = 'gst:pt-checklist-anexo:';

type GovernedPtFileReferencePayload = {
  v: 1;
  kind: 'governed-storage';
  scope: 'evidence' | 'checklist-anexo';
  fileKey: string;
  originalName: string;
  mimeType: string;
  uploadedAt: string;
  sizeBytes?: number;
};

export const PT_CHECKLIST_ATTACHMENT_FIELDS = [
  'trabalho_altura_checklist',
  'trabalho_eletrico_checklist',
  'trabalho_quente_checklist',
  'trabalho_espaco_confinado_checklist',
  'trabalho_escavacao_checklist',
] as const;

export type PtChecklistAttachmentField =
  (typeof PT_CHECKLIST_ATTACHMENT_FIELDS)[number];

const isPtChecklistAttachmentField = (
  value: string,
): value is PtChecklistAttachmentField =>
  (PT_CHECKLIST_ATTACHMENT_FIELDS as readonly string[]).includes(value);

const PT_MUTABLE_FIELDS = [
  'numero',
  'titulo',
  'descricao',
  'data_hora_inicio',
  'data_hora_fim',
  'site_id',
  'apr_id',
  'responsavel_id',
  'trabalho_altura',
  'espaco_confinado',
  'trabalho_quente',
  'eletricidade',
  'escavacao',
  'identificacao_espaco_confinado',
  'objetivo_entrada',
  'probability',
  'severity',
  'exposure',
  'residual_risk',
  'evidence_photo',
  'evidence_document',
  'control_description',
  'control_evidence',
  'trabalho_altura_checklist',
  'trabalho_eletrico_checklist',
  'trabalho_quente_checklist',
  'trabalho_espaco_confinado_checklist',
  'trabalho_escavacao_checklist',
  'recomendacoes_gerais_checklist',
  'analise_risco_rapida_checklist',
  'analise_risco_rapida_observacoes',
  'medicoes_atmosfericas',
  'epis_obrigatorios',
  'contato_emergencia',
  'plano_resgate',
  'ponto_encontro',
  'vigia_user_id',
  'vigia_nome',
  'auditado_por_id',
  'data_auditoria',
  'resultado_auditoria',
  'notas_auditoria',
] as const satisfies readonly (keyof CreatePtDto)[];

const pickPtMutableFields = (
  input: Partial<CreatePtDto>,
): Partial<CreatePtDto> => {
  const fields: Partial<CreatePtDto> = {};
  for (const key of PT_MUTABLE_FIELDS) {
    const value = input[key];
    if (value !== undefined) {
      Object.assign(fields, { [key]: value });
    }
  }
  return fields;
};

@Injectable()
export class PtsService {
  private readonly logger = new Logger(PtsService.name);
  private readonly defaultApprovalRules = {
    blockCriticalRiskWithoutEvidence: true,
    blockWorkerWithoutValidMedicalExam: false,
    blockWorkerWithExpiredBlockingTraining: true,
    requireAtLeastOneExecutante: false,
    // Conformidade NR-33 — opt-in, default false para não quebrar fluxos atuais.
    blockConfinedSpaceWithoutAtmosphericReadings: false,
    blockConfinedSpaceWithoutWatch: false,
    blockConfinedSpaceWithoutRescuePlan: false,
    blockWithoutBeforeEvidence: false,
  };

  // Throttle map: companyId → timestamp do último refresh bem-sucedido
  private readonly expireRefreshThrottle = new Map<string, number>();

  constructor(
    @InjectRepository(Pt)
    private ptsRepository: Repository<Pt>,
    @InjectRepository(Company)
    private readonly companiesRepository: Repository<Company>,
    @InjectRepository(AuditLog)
    private readonly auditLogsRepository: Repository<AuditLog>,
    private tenantService: TenantService,
    private readonly riskCalculationService: RiskCalculationService,
    private readonly auditService: AuditService,
    private readonly workerOperationalStatusService: WorkerOperationalStatusService,
    private readonly documentStorageService: DocumentStorageService,
    private readonly documentGovernanceService: DocumentGovernanceService,
    private readonly documentBundleService: DocumentBundleService,
    @Inject(forwardRef(() => SignaturesService))
    private readonly signaturesService: SignaturesService,
    private readonly publicValidationGrantService: PublicValidationGrantService,
    private readonly forensicTrailService: ForensicTrailService,
    @Optional() private readonly metricsService?: MetricsService,
    @Optional()
    @Inject(PTS_DOMAIN_METRICS)
    private readonly domainMetrics?: Record<string, Counter>,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  private assertPtDocumentMutable(pt: Pick<Pt, 'pdf_file_key'>) {
    if (pt.pdf_file_key) {
      throw new ConflictException(
        'PT com PDF final anexado. Edição bloqueada. Gere uma nova PT para alterar o documento.',
      );
    }
  }

  /**
   * Detecta violação do índice único de número da PT (UQ_pts_company_numero)
   * — código 23505 do Postgres — para devolver um 409 amigável em vez do erro
   * cru (500). Cobre tanto reenvio simples do mesmo número quanto corrida.
   */
  private isDuplicatePtNumeroError(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) {
      return false;
    }
    const driverError = error.driverError as
      { code?: string; constraint?: string } | undefined;
    return (
      driverError?.code === '23505' &&
      (driverError.constraint ?? '').includes('pts_company_numero')
    );
  }

  private assertPtEditableStatus(status: string) {
    if (status !== PtStatus.PENDENTE.toString()) {
      throw new BadRequestException(
        'Somente PTs pendentes podem ser editadas pelo formulário. Use os fluxos formais de aprovação, cancelamento e encerramento.',
      );
    }
  }

  private assertPtReadyForFinalPdf(
    pt: Pick<Pt, 'status' | 'pdf_file_key' | 'espaco_confinado'>,
  ) {
    this.assertPtDocumentMutable(pt);

    if (pt.espaco_confinado) {
      if ((pt.status as PtStatus) !== PtStatus.ENCERRADA) {
        throw new BadRequestException(
          'O PDF final da PET só pode ser emitido após o encerramento da permissão (NR-33).',
        );
      }
      return;
    }

    if (!PT_FINAL_PDF_ALLOWED_STATUSES.has(pt.status as PtStatus)) {
      throw new BadRequestException(
        'A PT precisa estar aprovada, encerrada ou expirada antes do anexo do PDF final.',
      );
    }
  }

  private assertPtEvidenceMutable(pt: Pick<Pt, 'status' | 'pdf_file_key'>) {
    this.assertPtDocumentMutable(pt);

    if (!PT_EVIDENCE_MUTABLE_STATUSES.has(pt.status as PtStatus)) {
      throw new BadRequestException(
        'Evidências só podem ser alteradas enquanto a PT está pendente, aprovada ou expirada.',
      );
    }
  }

  private async assertPtUnsigned(
    pt: Pick<Pt, 'id' | 'company_id'>,
    message: string,
  ): Promise<void> {
    const signatures = await this.signaturesService.findByDocument(pt.id, 'PT');

    if (signatures.length > 0) {
      throw new ConflictException(message);
    }
  }

  private async assertPtContentMutable(
    pt: Pick<Pt, 'id' | 'company_id' | 'pdf_file_key'>,
  ): Promise<void> {
    this.assertPtDocumentMutable(pt);
    await this.assertPtUnsigned(
      pt,
      'PT assinada não pode ter conteúdo alterado',
    );
  }

  private encodeBase64Url(value: string): string {
    return Buffer.from(value, 'utf8').toString('base64url');
  }

  private decodeBase64Url(value: string): string {
    return Buffer.from(value, 'base64url').toString('utf8');
  }

  private buildGovernedPtFileReference(
    payload: GovernedPtFileReferencePayload,
  ): string {
    const prefix =
      payload.scope === 'evidence'
        ? GOVERNED_PT_PHOTO_REF_PREFIX
        : GOVERNED_PT_CHECKLIST_ANEXO_REF_PREFIX;
    return `${prefix}${this.encodeBase64Url(JSON.stringify(payload))}`;
  }

  private parseGovernedPtFileReference(
    value: string | null | undefined,
    expectedScope: GovernedPtFileReferencePayload['scope'],
  ): GovernedPtFileReferencePayload | null {
    const normalized = typeof value === 'string' ? value.trim() : '';
    const prefix =
      expectedScope === 'evidence'
        ? GOVERNED_PT_PHOTO_REF_PREFIX
        : GOVERNED_PT_CHECKLIST_ANEXO_REF_PREFIX;
    if (!normalized || !normalized.startsWith(prefix)) {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(
        this.decodeBase64Url(normalized.slice(prefix.length)),
      );
    } catch {
      throw new BadRequestException(
        'Referência de arquivo governado inválida.',
      );
    }

    const candidate = parsed as GovernedPtFileReferencePayload;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed) ||
      candidate.v !== 1 ||
      candidate.kind !== 'governed-storage' ||
      candidate.scope !== expectedScope ||
      typeof candidate.fileKey !== 'string' ||
      typeof candidate.originalName !== 'string' ||
      typeof candidate.mimeType !== 'string' ||
      typeof candidate.uploadedAt !== 'string'
    ) {
      throw new BadRequestException(
        'Referência de arquivo governado inválida.',
      );
    }

    return candidate;
  }

  /**
   * Referências governadas de anexo são server-authoritative: o valor
   * persistido sempre vence o enviado pelo cliente (item casado por id) —
   * impede forjar `anexo_ref` apontando para arquivos de outros documentos.
   */
  private preservePersistedChecklistAnexoRefs(
    existing: Pt,
    incoming: Partial<Pick<Pt, PtChecklistAttachmentField>>,
  ): void {
    for (const field of PT_CHECKLIST_ATTACHMENT_FIELDS) {
      const incomingItems = incoming[field];
      if (!Array.isArray(incomingItems)) {
        continue;
      }
      const persistedByItemId = new Map(
        (existing[field] ?? []).map((item) => [item.id, item.anexo_ref]),
      );
      for (const item of incomingItems) {
        const persistedRef = persistedByItemId.get(item.id);
        if (persistedRef) {
          item.anexo_ref = persistedRef;
        } else {
          delete item.anexo_ref;
        }
      }
    }
  }

  /**
   * Gera o código de documento canônico da PT.
   *
   * IMPORTANTE: precisa produzir EXATAMENTE o mesmo código que o frontend
   * imprime no QR/PDF (`frontend/src/lib/pdf/ptGenerator.ts` + `buildDocumentCode`
   * em `frontend/src/lib/pdf-system/core/format.ts`). Caso contrário, o código do
   * QR não bate com o `document_code` do registry e o `/validar` retorna
   * "inválido" para uma PT legítima. Regra espelhada:
   *   - Se `pt.numero` está presente → usa o número cru (trimado) como código.
   *   - Senão → `PT-{ano}-{últimos 8 alfanuméricos de id||titulo, uppercase}`.
   */
  private buildPtDocumentCode(
    pt: Pick<
      Pt,
      'id' | 'numero' | 'titulo' | 'data_hora_inicio' | 'created_at'
    >,
  ): string {
    return resolveCanonicalPtDocumentCode(pt);
  }

  private isMissingFinalPdfMetadataColumnsError(error: unknown): boolean {
    if (error instanceof QueryFailedError) {
      const driverError = (
        error as QueryFailedError & { driverError?: unknown }
      ).driverError as
        | {
            code?: string;
            column?: string;
            message?: string;
            detail?: string;
          }
        | undefined;
      const normalized = [
        driverError?.column,
        driverError?.message,
        driverError?.detail,
        error.message,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      if (driverError?.code === '42703') {
        return (
          normalized.includes('final_pdf_hash_sha256') ||
          normalized.includes('pdf_generated_at')
        );
      }
    }

    const message =
      error instanceof Error
        ? error.message.toLowerCase()
        : typeof error === 'string'
          ? error.toLowerCase()
          : '';

    return (
      message.includes('does not exist') &&
      (message.includes('final_pdf_hash_sha256') ||
        message.includes('pdf_generated_at'))
    );
  }

  private async persistFinalPdfMetadata(
    manager: EntityManager,
    pt: Pick<Pt, 'id' | 'company_id'>,
    file: { key: string; folderPath: string; originalName: string },
    hash: string,
  ): Promise<void> {
    const repository = manager.getRepository(Pt);
    const fallbackUpdate = {
      pdf_file_key: file.key,
      pdf_folder_path: file.folderPath,
      pdf_original_name: file.originalName,
    };

    try {
      await repository.update(pt.id, {
        ...fallbackUpdate,
        // Mantém o hash de integridade e o timestamp quando a base já está
        // migrada. Em produção antiga, degradamos para os metadados mínimos.
        final_pdf_hash_sha256: hash,
        pdf_generated_at: new Date(),
      });
    } catch (error) {
      if (!this.isMissingFinalPdfMetadataColumnsError(error)) {
        throw error;
      }

      this.logger.warn({
        event: 'pt_final_pdf_metadata_columns_missing',
        ptId: pt.id,
        companyId: pt.company_id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });

      await repository.update(pt.id, fallbackUpdate);
    }
  }

  private resolveStatusForGenericCreate(
    requestedStatus?: string | null,
  ): PtStatus {
    if (!requestedStatus || requestedStatus === PtStatus.PENDENTE.toString()) {
      return PtStatus.PENDENTE;
    }

    throw new BadRequestException(
      'O status da PT é controlado pelos fluxos formais de aprovação e cancelamento.',
    );
  }

  private resolveStatusForGenericUpdate(
    currentStatus: string,
    requestedStatus?: string | null,
  ): string {
    if (!requestedStatus || requestedStatus === currentStatus) {
      return currentStatus;
    }

    throw new BadRequestException(
      'O status da PT é controlado pelos fluxos formais de aprovação e cancelamento.',
    );
  }

  private async assertCompanyScopedEntityId<
    T extends { id: string; company_id: string },
  >(
    entity: { new (): T },
    companyId: string,
    id: string | null | undefined,
    manager?: EntityManager,
  ): Promise<void> {
    if (!id) {
      return;
    }

    const repo = (manager ?? this.ptsRepository.manager).getRepository(entity);
    if (entity === (Site as unknown)) {
      await assertActiveCatalogEntityId(repo, companyId, id, 'Obra/setor', {
        missingError: 'not_found',
        missingMessage: 'Referência não encontrada.',
      });
      return;
    }

    const exists = await repo.exist({
      where: { id, company_id: companyId } as never,
    });

    if (!exists) {
      throw new NotFoundException('Referência não encontrada.');
    }
  }

  private async assertAprScopedToSite(
    companyId: string,
    siteId: string | null | undefined,
    aprId: string | null | undefined,
    manager?: EntityManager,
  ): Promise<void> {
    if (!siteId || !aprId) {
      return;
    }

    const exists = await (manager ?? this.ptsRepository.manager)
      .getRepository(Apr)
      .exist({
        where: { id: aprId, company_id: companyId, site_id: siteId },
      });

    if (!exists) {
      throw new NotFoundException('Referência não encontrada.');
    }
  }

  private async assertCompanyScopedEntityIds<
    T extends { id: string; company_id: string },
  >(
    entity: { new (): T },
    companyId: string,
    ids: string[] | undefined,
    manager?: EntityManager,
  ): Promise<void> {
    const uniqueIds = Array.from(
      new Set(
        (ids || []).filter((id): id is string =>
          Boolean(String(id || '').trim()),
        ),
      ),
    );

    if (uniqueIds.length === 0) {
      return;
    }

    const count = await (manager ?? this.ptsRepository.manager)
      .getRepository(entity)
      .count({
        where: { id: In(uniqueIds), company_id: companyId } as never,
      });

    if (count !== uniqueIds.length) {
      throw new NotFoundException('Referência não encontrada.');
    }
  }

  private async assertUsersScopedToSite(
    companyId: string,
    siteId: string | null | undefined,
    ids: Array<string | null | undefined>,
    manager?: EntityManager,
  ): Promise<void> {
    if (!siteId) {
      return;
    }

    const uniqueIds = Array.from(
      new Set(
        ids.filter((id): id is string => Boolean(String(id || '').trim())),
      ),
    );
    if (uniqueIds.length === 0) {
      return;
    }

    const count = await (manager ?? this.ptsRepository.manager)
      .getRepository(User)
      .count({
        where: [
          {
            id: In(uniqueIds),
            company_id: companyId,
            site_id: siteId,
          },
          {
            id: In(uniqueIds),
            company_id: companyId,
            site_id: IsNull(),
          },
        ] as never,
      });

    if (count !== uniqueIds.length) {
      throw new NotFoundException('Referência não encontrada.');
    }
  }

  private async validateRelatedEntityScope(
    input: {
      companyId: string;
      siteId?: string | null;
      skipSiteCheck?: boolean;
      aprId?: string | null;
      responsavelId?: string | null;
      auditadoPorId?: string | null;
      executantes?: string[];
      supervisoresEntrada?: string[];
      vigias?: string[];
      vigiaUserId?: string | null;
    },
    manager?: EntityManager,
  ): Promise<void> {
    await Promise.all([
      input.skipSiteCheck
        ? Promise.resolve()
        : this.assertCompanyScopedEntityId(
            Site,
            input.companyId,
            input.siteId,
            manager,
          ),
      this.assertCompanyScopedEntityId(
        Apr,
        input.companyId,
        input.aprId,
        manager,
      ),
      this.assertCompanyScopedEntityId(
        User,
        input.companyId,
        input.responsavelId,
        manager,
      ),
      this.assertCompanyScopedEntityId(
        User,
        input.companyId,
        input.auditadoPorId,
        manager,
      ),
      this.assertCompanyScopedEntityIds(
        User,
        input.companyId,
        input.executantes,
        manager,
      ),
      this.assertCompanyScopedEntityIds(
        User,
        input.companyId,
        input.supervisoresEntrada,
        manager,
      ),
      this.assertCompanyScopedEntityIds(
        User,
        input.companyId,
        input.vigias,
        manager,
      ),
      // Valida vigia designado contra o tenant — impede cross-tenant (SGS-PT-SEC-007).
      this.assertCompanyScopedEntityId(
        User,
        input.companyId,
        input.vigiaUserId,
        manager,
      ),
    ]);

    await this.assertAprScopedToSite(
      input.companyId,
      input.siteId,
      input.aprId,
      manager,
    );

    await this.assertUsersScopedToSite(
      input.companyId,
      input.siteId,
      [
        input.responsavelId,
        input.auditadoPorId,
        ...(input.executantes ?? []),
        ...(input.supervisoresEntrada ?? []),
        ...(input.vigias ?? []),
        input.vigiaUserId,
      ],
      manager,
    );
  }

  private async refreshExpiredStatuses(companyId?: string): Promise<void> {
    const { siteIds, siteScope, isSuperAdmin } = this.getTenantContextOrThrow();
    // Throttle key inclui escopo de obra para evitar que uma requisição de obra A
    // impeça a expiração de obra B dentro da mesma empresa (SGS-PT-CON-009).
    const throttleKey = [
      companyId ?? '*',
      ...(!isSuperAdmin && siteScope !== 'all' ? siteIds : []),
    ].join(':');
    const lastRun = this.expireRefreshThrottle.get(throttleKey) ?? 0;

    if (Date.now() - lastRun < EXPIRE_REFRESH_THROTTLE_MS) {
      return; // Executado recentemente — pular para reduzir carga no banco
    }

    // Marcar antes de executar para que requests concorrentes não disparem em paralelo
    this.expireRefreshThrottle.set(throttleKey, Date.now());

    const where: FindOptionsWhere<Pt> = {
      status: PtStatus.APROVADA,
      data_hora_fim: LessThan(new Date()),
      deleted_at: IsNull(),
      ...(companyId ? { company_id: companyId } : {}),
      ...(!isSuperAdmin && siteScope !== 'all' ? { site_id: In(siteIds) } : {}),
    };

    const result = await this.ptsRepository.update(where, {
      status: PtStatus.EXPIRADA,
    });

    if ((result.affected ?? 0) > 0) {
      this.logger.log({
        event: 'pt_auto_expired',
        companyId: companyId || null,
        affected: result.affected ?? 0,
      });
    }
  }

  private getTenantContextOrThrow(): {
    companyId: string;
    siteId?: string;
    siteIds: string[];
    siteScope: 'single' | 'all';
    isSuperAdmin: boolean;
  } {
    const scope = resolveSiteAccessScopeFromTenantService(
      this.tenantService,
      'PT',
    );

    return {
      companyId: scope.companyId,
      siteId: scope.siteId,
      siteIds: scope.siteIds,
      siteScope: scope.siteScope,
      isSuperAdmin: scope.isSuperAdmin,
    };
  }

  private async getAllowedPtIdsForCurrentScope(): Promise<Set<string> | null> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();

    if (isSuperAdmin || siteScope === 'all') {
      return null;
    }

    // document_registry não possui site_id. Paginar a allow-list evita que
    // documentos autorizados desapareçam quando a empresa ultrapassa um
    // limite arbitrário de IDs carregados em memória.
    const allowedIds = new Set<string>();
    let lastId: string | undefined;

    while (true) {
      const scopedPts = await this.ptsRepository.find({
        select: ['id'],
        where: {
          company_id: companyId,
          site_id: In(siteIds),
          deleted_at: IsNull(),
          ...(lastId ? { id: MoreThan(lastId) } : {}),
        },
        order: { id: 'ASC' },
        take: PT_ALLOWED_ID_BATCH_SIZE,
      });

      for (const pt of scopedPts) {
        allowedIds.add(pt.id);
      }

      if (scopedPts.length < PT_ALLOWED_ID_BATCH_SIZE) {
        break;
      }

      const nextLastId = scopedPts[scopedPts.length - 1]?.id;
      if (!nextLastId || nextLastId === lastId) {
        break;
      }
      lastId = nextLastId;
    }

    return allowedIds;
  }

  private normalizePtChecklistsOrThrow<
    T extends Partial<
      Pick<
        CreatePtDto,
        | 'analise_risco_rapida_checklist'
        | 'recomendacoes_gerais_checklist'
        | 'trabalho_altura_checklist'
        | 'trabalho_eletrico_checklist'
        | 'trabalho_quente_checklist'
        | 'trabalho_espaco_confinado_checklist'
        | 'trabalho_escavacao_checklist'
      >
    >,
  >(input: T, existingPt: Pt | null, isCreate: boolean): T {
    try {
      return normalizeAndValidatePtChecklistsForWrite({
        incoming: input,
        existingPt,
        isCreate,
      });
    } catch (error) {
      if (error instanceof PtChecklistValidationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  async create(createPtDto: CreatePtDto, actorUserId?: string): Promise<Pt> {
    if ('company_id' in createPtDto) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }
    const { executantes, supervisores_entrada, vigias, status, ...rawRest } =
      createPtDto;
    const rest = this.normalizePtChecklistsOrThrow(rawRest, null, true);
    // PT recém-criada não pode ter anexos governados — descarta qualquer ref do cliente.
    for (const field of PT_CHECKLIST_ATTACHMENT_FIELDS) {
      rest[field]?.forEach((item) => delete item.anexo_ref);
    }
    if (new Date(rest.data_hora_fim) <= new Date(rest.data_hora_inicio)) {
      throw new BadRequestException(
        'A data/hora de término deve ser posterior à data/hora de início.',
      );
    }
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();

    if (
      !isSuperAdmin &&
      siteScope !== 'all' &&
      !siteIds.includes(createPtDto.site_id)
    ) {
      throw new BadRequestException(
        'PT deve ser criada na obra atual do tenant.',
      );
    }

    // A allow-list acima autoriza qualquer obra atribuída ao usuário; não
    // substitua a obra selecionada pela primeira obra do contexto.
    const effectiveSiteId = createPtDto.site_id;
    const companyRules = await this.getApprovalRulesForCompany(companyId);
    const resolvedActorId =
      actorUserId || RequestContext.getUserId() || undefined;
    await this.validateAndPreparePetCreateFields({
      rest,
      executantes,
      vigias,
      companyRules,
      companyId,
      actorUserId: resolvedActorId,
    });

    await this.validateRelatedEntityScope({
      companyId,
      siteId: effectiveSiteId,
      aprId: createPtDto.apr_id ?? null,
      responsavelId: createPtDto.responsavel_id,
      auditadoPorId: createPtDto.auditado_por_id ?? null,
      executantes,
      supervisoresEntrada: supervisores_entrada,
      vigias,
      vigiaUserId: createPtDto.vigia_user_id ?? null,
    });

    const initialRisk = this.riskCalculationService.calculateScore(
      rest.probability,
      rest.severity,
      rest.exposure,
    );
    const residualRisk =
      rest.residual_risk ||
      this.riskCalculationService.classifyByScore(initialRisk) ||
      null;

    const pt = this.ptsRepository.create({
      ...pickPtMutableFields(rest),
      status: this.resolveStatusForGenericCreate(status),
      initial_risk: initialRisk,
      residual_risk: residualRisk,
      control_evidence: Boolean(rest.control_evidence),
      company_id: companyId,
      site_id: effectiveSiteId,
      executantes: executantes?.map((id) => ({ id }) as unknown as User),
      supervisores_entrada: supervisores_entrada?.map(
        (id) => ({ id }) as unknown as DocumentUser,
      ),
      vigias: vigias?.map((id) => ({ id }) as unknown as DocumentUser),
    });

    let saved: Pt;
    try {
      saved = await this.ptsRepository.manager.transaction(async (manager) => {
        const persisted = await manager.getRepository(Pt).save(pt);
        await this.logAudit({
          action: AuditAction.CREATE,
          entityId: persisted.id,
          after: persisted,
          manager,
        });
        return persisted;
      });
    } catch (error) {
      if (this.isDuplicatePtNumeroError(error)) {
        throw new ConflictException(
          `Já existe uma PT com o número "${createPtDto.numero}" nesta empresa.`,
        );
      }
      throw error;
    }
    this.logger.log({
      event: 'pt_created',
      ptId: saved.id,
      companyId: saved.company_id,
    });
    try {
      this.domainMetrics?.pts_created?.add(1, {
        company_id: saved.company_id,
      });
    } catch (error) {
      this.logger.warn(
        `[PTS] Falha ao registrar pts_created no domínio: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      this.metricsService?.incrementPtCreated(saved.company_id);
    }
    return saved;
  }

  async findAll(opts?: {
    page?: number;
    limit?: number;
  }): Promise<OffsetPage<Pt>> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();
    this.refreshExpiredStatuses(companyId).catch((err: unknown) =>
      this.logger.warn({
        event: 'pt_expire_refresh_error',
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    // maxLimit: 1000 — limite de segurança para evitar OOM (5 JOINs em findOne)
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 20,
      maxLimit: 1000,
    });

    const qb = this.ptsRepository
      .createQueryBuilder('pt')
      .select([
        'pt.id',
        'pt.numero',
        'pt.titulo',
        'pt.descricao',
        'pt.data_hora_inicio',
        'pt.data_hora_fim',
        'pt.status',
        'pt.espaco_confinado',
        'pt.company_id',
        'pt.site_id',
        'pt.apr_id',
        'pt.responsavel_id',
        'pt.pdf_file_key',
        'pt.created_at',
        'pt.updated_at',
      ])
      .where('pt.deleted_at IS NULL')
      .orderBy('pt.created_at', 'DESC')
      .skip(skip)
      .take(limit);

    if (companyId) {
      qb.andWhere('pt.company_id = :companyId', { companyId });
    }
    if (!isSuperAdmin && siteScope !== 'all') {
      qb.andWhere('pt.site_id IN (:...siteIds)', { siteIds });
    }

    const [data, total] = await qb.getManyAndCount();
    await this.hydratePetTeamIdsForListings(data);
    return toOffsetPage(data, total, page, limit);
  }

  // Carrega todos os registros para uso interno (exportações, relatórios).
  // Sem relações e em páginas keyset para não truncar o resultado nem usar
  // offsets crescentes em empresas com grande volume histórico.
  async findAllForExport(): Promise<Pt[]> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();
    this.refreshExpiredStatuses(companyId).catch((err: unknown) =>
      this.logger.warn({
        event: 'pt_expire_refresh_error',
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    const exported: Pt[] = [];
    let cursorCreatedAt: Date | undefined;
    let cursorId: string | undefined;

    while (true) {
      const qb = this.ptsRepository
        .createQueryBuilder('pt')
        .select([
          'pt.id',
          'pt.numero',
          'pt.titulo',
          'pt.status',
          'pt.data_hora_inicio',
          'pt.data_hora_fim',
          'pt.company_id',
          'pt.created_at',
        ])
        .where('pt.deleted_at IS NULL')
        .orderBy('pt.created_at', 'DESC')
        .addOrderBy('pt.id', 'DESC')
        .take(PT_EXPORT_PAGE_SIZE);

      if (companyId) {
        qb.andWhere('pt.company_id = :companyId', { companyId });
      }
      if (!isSuperAdmin && siteScope !== 'all') {
        qb.andWhere('pt.site_id IN (:...siteIds)', { siteIds });
      }
      if (cursorCreatedAt && cursorId) {
        qb.andWhere(
          '(pt.created_at < :exportCursorCreatedAt OR (pt.created_at = :exportCursorCreatedAt AND pt.id < :exportCursorId))',
          {
            exportCursorCreatedAt: cursorCreatedAt,
            exportCursorId: cursorId,
          },
        );
      }

      const page = await qb.getMany();
      exported.push(...page);
      if (page.length < PT_EXPORT_PAGE_SIZE) {
        break;
      }

      const last = page[page.length - 1];
      if (!last?.created_at || !last.id) {
        throw new Error(
          'Exportação de PT interrompida: cursor de paginação ausente.',
        );
      }
      cursorCreatedAt = last.created_at;
      cursorId = last.id;
    }

    return exported;
  }

  async findPaginated(opts?: {
    page?: number;
    limit?: number;
    search?: string;
    status?: string;
  }): Promise<OffsetPage<Pt>> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();
    this.refreshExpiredStatuses(companyId).catch((err: unknown) =>
      this.logger.warn({
        event: 'pt_expire_refresh_error',
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    const qb = this.ptsRepository
      .createQueryBuilder('pt')
      .select([
        'pt.id',
        'pt.numero',
        'pt.titulo',
        'pt.descricao',
        'pt.data_hora_inicio',
        'pt.data_hora_fim',
        'pt.status',
        'pt.espaco_confinado',
        'pt.company_id',
        'pt.site_id',
        'pt.apr_id',
        'pt.responsavel_id',
        'pt.pdf_file_key',
        'pt.created_at',
        'pt.updated_at',
      ])
      .orderBy('pt.created_at', 'DESC')
      .skip(skip)
      .take(limit);

    qb.where('pt.deleted_at IS NULL');

    if (companyId) {
      qb.andWhere('pt.company_id = :companyId', { companyId });
    }
    if (!isSuperAdmin && siteScope !== 'all') {
      qb.andWhere('pt.site_id IN (:...siteIds)', { siteIds });
    }
    if (opts?.search) {
      qb.andWhere('(pt.titulo ILIKE :search OR pt.numero ILIKE :search)', {
        search: `%${escapeLikePattern(opts.search)}%`,
      });
    }
    if (opts?.status) {
      qb.andWhere('pt.status = :status', { status: opts.status });
    }

    const [data, total] = await qb.getManyAndCount();
    await this.hydratePetTeamIdsForListings(data);
    return toOffsetPage(data, total, page, limit);
  }

  async findByCursor(opts?: {
    cursor?: string;
    limit?: number;
    search?: string;
    status?: string;
  }): Promise<CursorPaginatedResponse<Pt>> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();
    this.refreshExpiredStatuses(companyId).catch((err: unknown) =>
      this.logger.warn({
        event: 'pt_expire_refresh_error',
        error: err instanceof Error ? err.message : String(err),
      }),
    );

    const { limit } = normalizeOffsetPagination(
      { page: 1, limit: opts?.limit },
      {
        defaultLimit: 20,
        maxLimit: 100,
      },
    );
    const decodedCursor = decodeCursorToken(opts?.cursor);
    if (opts?.cursor && !decodedCursor) {
      throw new BadRequestException('Cursor inválido para listagem de PT.');
    }

    const qb = this.ptsRepository
      .createQueryBuilder('pt')
      .select([
        'pt.id',
        'pt.numero',
        'pt.titulo',
        'pt.descricao',
        'pt.data_hora_inicio',
        'pt.data_hora_fim',
        'pt.status',
        'pt.espaco_confinado',
        'pt.company_id',
        'pt.site_id',
        'pt.apr_id',
        'pt.responsavel_id',
        'pt.pdf_file_key',
        'pt.created_at',
        'pt.updated_at',
      ])
      .where('pt.deleted_at IS NULL')
      .orderBy('pt.created_at', 'DESC')
      .addOrderBy('pt.id', 'DESC')
      .take(limit + 1);

    if (companyId) {
      qb.andWhere('pt.company_id = :companyId', { companyId });
    }
    if (!isSuperAdmin && siteScope !== 'all') {
      qb.andWhere('pt.site_id IN (:...siteIds)', { siteIds });
    }

    if (opts?.search) {
      qb.andWhere('(pt.titulo ILIKE :search OR pt.numero ILIKE :search)', {
        search: `%${escapeLikePattern(opts.search)}%`,
      });
    }

    if (opts?.status) {
      qb.andWhere('pt.status = :status', { status: opts.status });
    }

    if (decodedCursor) {
      qb.andWhere(
        '(pt.created_at < :cursorCreatedAt OR (pt.created_at = :cursorCreatedAt AND pt.id < :cursorId))',
        {
          cursorCreatedAt: decodedCursor.created_at,
          cursorId: decodedCursor.id,
        },
      );
    }

    const rows = await qb.getMany();
    await this.hydratePetTeamIdsForListings(rows);
    return toCursorPaginatedResponse({
      rows,
      limit,
      getCreatedAt: (row) => row.created_at,
    });
  }

  async findOne(id: string): Promise<Pt> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();
    this.refreshExpiredStatuses(companyId).catch((err: unknown) =>
      this.logger.warn({
        event: 'pt_expire_refresh_error',
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    const pt = await this.ptsRepository.findOne({
      where: { id, company_id: companyId },
      relations: [
        'site',
        'apr',
        'apr.risk_items',
        'apr.risks',
        'responsavel',
        'executantes',
        'supervisores_entrada',
        'vigias',
        'prorrogacoes',
        'prorrogacoes.prorrogado_por',
        'auditado_por',
        'aprovado_por',
        'reprovado_por',
        'vigia',
        'encerrado_por',
      ],
    });
    if (!pt) {
      throw new NotFoundException(`PT com ID ${id} não encontrada`);
    }
    if (!isSuperAdmin && siteScope !== 'all' && !siteIds.includes(pt.site_id)) {
      throw new NotFoundException(`PT com ID ${id} não encontrada`);
    }
    if (Array.isArray(pt.prorrogacoes)) {
      pt.prorrogacoes.sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );
    }
    pt.acessos = await this.loadPtAcessos(
      this.ptsRepository.manager,
      pt.id,
      pt.company_id,
    );
    await this.restorePtRetainedPeopleNames(this.ptsRepository.manager, pt);
    return this.withoutUnsignedRemovedExecutantes(pt);
  }

  private async hydratePetTeamIdsForListings(pts: Pt[]): Promise<void> {
    const petIds = pts
      .filter((pt) => Boolean(pt.espaco_confinado) && Boolean(pt.id))
      .map((pt) => pt.id);
    if (petIds.length === 0) return;

    const manager = this.ptsRepository?.manager;
    if (typeof manager?.query !== 'function') return;

    try {
      const [supRows, vigiaRows] = (await Promise.all([
        manager.query(
          `SELECT "pt_id", "user_id" FROM "pt_supervisores_entrada" WHERE "pt_id" = ANY($1::uuid[])`,
          [petIds],
        ),
        manager.query(
          `SELECT "pt_id", "user_id" FROM "pt_vigias" WHERE "pt_id" = ANY($1::uuid[])`,
          [petIds],
        ),
      ])) as [
        Array<{ pt_id: string; user_id: string }>,
        Array<{ pt_id: string; user_id: string }>,
      ];
      const supMap = this.groupUserIdsByPt(supRows);
      const vigiaMap = this.groupUserIdsByPt(vigiaRows);
      for (const pt of pts) {
        if (!pt.espaco_confinado) continue;
        pt.supervisores_entrada = (supMap.get(pt.id) ?? []).map(
          (uid) => ({ id: uid }) as DocumentUser,
        );
        pt.vigias = (vigiaMap.get(pt.id) ?? []).map(
          (uid) => ({ id: uid }) as DocumentUser,
        );
      }
    } catch {
      // Fallback silencioso caso mock de query builder não use Postgres real.
    }
  }

  private groupUserIdsByPt(rows: unknown): Map<string, string[]> {
    const grouped = new Map<string, string[]>();
    if (!Array.isArray(rows)) return grouped;
    for (const row of rows) {
      if (
        isRecord(row) &&
        typeof row.pt_id === 'string' &&
        typeof row.user_id === 'string'
      ) {
        const list = grouped.get(row.pt_id) ?? [];
        list.push(row.user_id);
        grouped.set(row.pt_id, list);
      }
    }
    return grouped;
  }

  private async restorePtRetainedPeopleNames(
    manager: EntityManager,
    pt: Pt,
  ): Promise<void> {
    type ExtensionActorHolder = {
      id: string;
      prorrogado_por: NonNullable<PtProrrogacao['prorrogado_por']>;
    };
    const extensionActorHolders = (pt.prorrogacoes ?? [])
      .map((item): ExtensionActorHolder | null =>
        item.prorrogado_por
          ? { id: pt.id, prorrogado_por: item.prorrogado_por }
          : null,
      )
      .filter((item): item is ExtensionActorHolder => item !== null);
    const accessPeopleHolders = (pt.acessos ?? []).flatMap((item) => {
      const holders: Array<{ id: string; user: DocumentUser }> = [];
      if (item.executante) {
        holders.push({ id: pt.id, user: item.executante });
      }
      if (item.registrado_por) {
        holders.push({ id: pt.id, user: item.registrado_por });
      }
      return holders;
    });
    await restoreRetainedNames(manager, 'pt', [
      pt,
      ...extensionActorHolders,
      ...accessPeopleHolders,
    ]);
  }

  private async withoutUnsignedRemovedExecutantes(pt: Pt): Promise<Pt> {
    const hasPeople =
      (pt.executantes?.length ?? 0) > 0 ||
      (pt.supervisores_entrada?.length ?? 0) > 0 ||
      (pt.vigias?.length ?? 0) > 0;
    if (!hasPeople) {
      return pt;
    }
    const fetchSigners = () =>
      this.signaturesService.findSignerIds(pt.id, 'PT', pt.company_id);
    if (Array.isArray(pt.executantes) && pt.executantes.length > 0) {
      pt.executantes = await keepActiveOrSigned(pt.executantes, fetchSigners);
    }
    if (
      Array.isArray(pt.supervisores_entrada) &&
      pt.supervisores_entrada.length > 0
    ) {
      pt.supervisores_entrada = await keepActiveOrSigned(
        pt.supervisores_entrada,
        fetchSigners,
      );
    }
    if (Array.isArray(pt.vigias) && pt.vigias.length > 0) {
      pt.vigias = await keepActiveOrSigned(pt.vigias, fetchSigners);
    }
    return pt;
  }

  private async findPtForUpdate(
    id: string,
    companyId: string,
    manager: EntityManager,
  ): Promise<Pt> {
    const pt = await manager.getRepository(Pt).findOne({
      where: { id, company_id: companyId },
      relations: [
        'site',
        'apr',
        'apr.risk_items',
        'apr.risks',
        'responsavel',
        'executantes',
        'supervisores_entrada',
        'vigias',
        'prorrogacoes',
        'prorrogacoes.prorrogado_por',
        'auditado_por',
        'aprovado_por',
        'reprovado_por',
        'vigia',
        'encerrado_por',
      ],
    });
    if (!pt) {
      throw new NotFoundException(`PT com ID ${id} não encontrada`);
    }
    return this.withoutUnsignedRemovedExecutantes(pt);
  }

  private assertPtUpdateSiteScope(
    pt: Pt,
    siteId: UpdatePtDto['site_id'],
  ): void {
    if (siteId === undefined || siteId === pt.site_id) {
      return;
    }

    const { siteIds, siteScope, isSuperAdmin } = this.getTenantContextOrThrow();
    if (!isSuperAdmin && siteScope !== 'all' && !siteIds.includes(siteId)) {
      throw new BadRequestException(
        'PT deve permanecer na obra atual do tenant. A obra só pode ser alterada por um administrador com acesso global.',
      );
    }
  }

  private assertPtUpdateDates(
    pt: Pt,
    updateFields: Omit<UpdatePtDto, 'executantes' | 'status'>,
  ): void {
    const effectiveInicio =
      updateFields.data_hora_inicio ?? pt.data_hora_inicio;
    const effectiveFim = updateFields.data_hora_fim ?? pt.data_hora_fim;
    if (
      effectiveFim &&
      effectiveInicio &&
      new Date(effectiveFim) <= new Date(effectiveInicio)
    ) {
      throw new BadRequestException(
        'A data/hora de término deve ser posterior à data/hora de início.',
      );
    }
  }

  private buildPtUpdateScope(
    pt: Pt,
    updateFields: Omit<
      UpdatePtDto,
      'executantes' | 'supervisores_entrada' | 'vigias' | 'status'
    >,
    executantes: string[] | undefined,
    supervisoresEntrada: string[] | undefined,
    vigias: string[] | undefined,
    removedPeople: Set<string>,
  ) {
    const keepIfRemoved = (id: string | null | undefined) =>
      id && removedPeople.has(id) ? undefined : id;

    return {
      companyId: pt.company_id,
      siteId: updateFields.site_id ?? pt.site_id,
      skipSiteCheck:
        updateFields.site_id === undefined ||
        updateFields.site_id === pt.site_id,
      aprId:
        updateFields.apr_id !== undefined ? updateFields.apr_id : pt.apr_id,
      responsavelId: keepIfRemoved(
        updateFields.responsavel_id ?? pt.responsavel_id,
      ),
      auditadoPorId: keepIfRemoved(
        updateFields.auditado_por_id !== undefined
          ? updateFields.auditado_por_id
          : pt.auditado_por_id,
      ),
      executantes:
        executantes ??
        (Array.isArray(pt.executantes)
          ? pt.executantes.map((executante) => executante.id)
          : []),
      supervisoresEntrada:
        supervisoresEntrada ??
        (Array.isArray(pt.supervisores_entrada)
          ? pt.supervisores_entrada.map((sup) => sup.id)
          : []),
      vigias:
        vigias ??
        (Array.isArray(pt.vigias) ? pt.vigias.map((vigia) => vigia.id) : []),
      vigiaUserId: keepIfRemoved(
        updateFields.vigia_user_id !== undefined
          ? updateFields.vigia_user_id
          : pt.vigia_user_id,
      ),
    };
  }

  private applyPtUpdateFields(
    pt: Pt,
    updateFields: Omit<
      UpdatePtDto,
      'executantes' | 'supervisores_entrada' | 'vigias' | 'status'
    >,
    requestedStatus: UpdatePtDto['status'],
    executantes?: string[],
    supervisoresEntrada?: string[],
    vigias?: string[],
  ): void {
    const initialRisk = this.riskCalculationService.calculateScore(
      editedValue(updateFields.probability, pt.probability),
      editedValue(updateFields.severity, pt.severity),
      editedValue(updateFields.exposure, pt.exposure),
    );
    const residualRisk =
      updateFields.residual_risk ||
      this.riskCalculationService.classifyByScore(initialRisk) ||
      (updateFields.residual_risk === undefined && pt.residual_risk) ||
      null;

    Object.assign(pt, {
      ...updateFields,
      status: this.resolveStatusForGenericUpdate(pt.status, requestedStatus),
      initial_risk: initialRisk,
      residual_risk: residualRisk,
      control_evidence:
        updateFields.control_evidence !== undefined
          ? Boolean(updateFields.control_evidence)
          : Boolean(pt.control_evidence),
    });

    if (executantes) {
      pt.executantes = executantes.map(
        (userId) => ({ id: userId }) as unknown as User,
      );
    }
    if (supervisoresEntrada) {
      pt.supervisores_entrada = supervisoresEntrada.map(
        (userId) => ({ id: userId }) as unknown as DocumentUser,
      );
    }
    if (vigias) {
      pt.vigias = vigias.map(
        (userId) => ({ id: userId }) as unknown as DocumentUser,
      );
    }
  }

  async update(
    id: string,
    updatePtDto: UpdatePtDto,
    actorUserId?: string,
  ): Promise<Pt> {
    if ('company_id' in updatePtDto) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }

    const saved = await this.executePtWorkflowTransition(
      id,
      async (lockedRow, manager) => {
        const pt = await this.findPtForUpdate(
          id,
          lockedRow.company_id,
          manager,
        );

        await this.assertPtContentMutable(pt);
        this.assertPtEditableStatus(pt.status);
        assertNotEditedSince(
          pt.updated_at,
          updatePtDto._conflict_guard_updated_at,
        );
        const {
          executantes,
          supervisores_entrada,
          vigias,
          status,
          ...requestedFields
        } = updatePtDto;
        const picked = pickPtMutableFields(requestedFields);
        const rest = this.normalizePtChecklistsOrThrow(picked, pt, false);
        this.preservePersistedChecklistAnexoRefs(pt, rest);
        this.assertPtUpdateSiteScope(pt, rest.site_id);
        this.assertPtUpdateDates(pt, rest);

        const resolvedActorId =
          actorUserId || RequestContext.getUserId() || undefined;
        await this.validateAndPreparePetUpdateFields({
          pt,
          rest,
          executantes,
          vigias,
          companyId: pt.company_id,
          actorUserId: resolvedActorId,
          manager,
        });

        const before = { ...pt };

        const removedPeople = await findRemovedPeople(manager, [
          pt.responsavel_id,
          pt.auditado_por_id,
          pt.vigia_user_id,
          ...(pt.supervisores_entrada ?? []).map((u) => u.id),
          ...(pt.vigias ?? []).map((u) => u.id),
        ]);
        await this.validateRelatedEntityScope(
          this.buildPtUpdateScope(
            pt,
            rest,
            executantes,
            supervisores_entrada,
            vigias,
            removedPeople,
          ),
          manager,
        );
        this.applyPtUpdateFields(
          pt,
          rest,
          status,
          executantes,
          supervisores_entrada,
          vigias,
        );
        dropStaleRelations(pt);

        const savedPt = await manager.getRepository(Pt).save(pt);
        await this.logAudit({
          action: AuditAction.UPDATE,
          entityId: savedPt.id,
          before,
          after: savedPt,
          manager,
        });
        return savedPt;
      },
    );
    this.logger.log({
      event: 'pt_updated',
      ptId: saved.id,
      companyId: saved.company_id,
    });
    return this.findOne(saved.id);
  }

  async attachPdf(
    id: string,
    file: Express.Multer.File,
    userId?: string,
  ): Promise<{ fileKey: string; folderPath: string; originalName: string }> {
    const pt = await this.findOne(id);
    this.assertPtReadyForFinalPdf(pt);
    if (!pt.site_id) {
      throw new BadRequestException(
        'PT sem obra/setor vinculado não pode receber PDF final.',
      );
    }

    const key = this.documentStorageService.generateDocumentKey(
      pt.company_id,
      'pts',
      id,
      file.originalname,
      { folderSegments: ['sites', pt.site_id] },
    );
    const folder = key.split('/').slice(0, -1).join('/');
    const createdBy = userId || RequestContext.getUserId() || undefined;
    let uploadedReference: StorageObjectReference | undefined;
    try {
      await this.executePtWorkflowTransition(id, async (lockedPt, manager) => {
        this.assertPtReadyForFinalPdf(lockedPt);
        if (
          lockedPt.company_id !== pt.company_id ||
          lockedPt.site_id !== pt.site_id
        ) {
          throw new ConflictException(
            'A obra da PT mudou durante o anexo do PDF. Tente novamente.',
          );
        }

        uploadedReference =
          await this.documentStorageService.uploadFileWithCapability(
            this.documentStorageService.referenceForExistingObject(
              key,
              { resourceType: 'pt', resourceId: lockedPt.id },
              'p1-document-storage-uploadFile',
            ),
            file.buffer,
            file.mimetype,
          );

        await this.documentGovernanceService.registerFinalDocument({
          companyId: lockedPt.company_id,
          module: 'pt',
          entityId: lockedPt.id,
          title: lockedPt.titulo || lockedPt.numero || 'PT',
          documentDate: lockedPt.data_hora_inicio || lockedPt.created_at,
          documentCode: this.buildPtDocumentCode(lockedPt),
          fileKey: key,
          folderPath: folder,
          originalName: file.originalname,
          mimeType: file.mimetype,
          createdBy,
          fileBuffer: file.buffer,
          transactionManager: manager,
          persistEntityMetadata: async (metadataManager, hash) => {
            await this.persistFinalPdfMetadata(
              metadataManager,
              lockedPt,
              {
                key,
                folderPath: folder,
                originalName: file.originalname,
              },
              hash,
            );
          },
        });
        return lockedPt;
      });
    } catch (error) {
      const reference = uploadedReference;
      if (reference) {
        await cleanupUploadedFile(this.logger, `pt:${pt.id}`, key, (fileKey) =>
          reference.key === fileKey
            ? this.documentStorageService.deleteFile(reference)
            : Promise.resolve(),
        );
      }
      throw error;
    }
    this.logger.log({
      event: 'pt_pdf_anexado',
      ptId: id,
      userId,
      keyFingerprint: storageKeyFingerprint(key),
    });

    return {
      fileKey: key,
      folderPath: folder,
      originalName: file.originalname,
    };
  }

  private async resolvePtCompanyLogoDataUrl(
    company: Company | null | undefined,
    companyId: string,
  ): Promise<string | null> {
    if (!company?.logo_storage_key) {
      return null;
    }
    try {
      const logoBuffer = await this.documentStorageService.downloadFileBuffer(
        this.documentStorageService.referenceForExistingObject(
          company.logo_storage_key,
          { resourceType: 'company', resourceId: companyId },
          'p1-document-storage-downloadFileBuffer',
        ),
      );
      const mimeType = company.logo_content_type?.includes('png')
        ? 'image/png'
        : 'image/jpeg';
      return `data:${mimeType};base64,${logoBuffer.toString('base64')}`;
    } catch {
      return null;
    }
  }

  private parseEvidencePhotoReferenceForRender(
    rawRef: string,
    strictEvidence: boolean,
  ): GovernedPtFileReferencePayload | null {
    const payload = this.parseGovernedPtFileReference(rawRef, 'evidence');
    if (!payload && strictEvidence && rawRef) {
      throw new Error('Referência de foto de evidência inválida.');
    }
    return payload;
  }

  private async loadPtEvidencePhotoDataUrl(
    ptId: string,
    photoIndex: number,
    photo: PtEvidencePhoto | undefined,
    strictEvidence: boolean,
  ): Promise<string | null> {
    if (!photo) {
      return null;
    }
    const rawRef = typeof photo.ref === 'string' ? photo.ref.trim() : '';
    try {
      const payload = this.parseEvidencePhotoReferenceForRender(
        rawRef,
        strictEvidence,
      );
      if (!payload) {
        return null;
      }
      const buffer = await this.documentStorageService.downloadFileBuffer(
        this.documentStorageService.referenceForExistingObject(
          payload.fileKey,
          { resourceType: 'pt-photo', resourceId: ptId },
          'p1-document-storage-downloadFileBuffer',
        ),
      );
      if (!buffer?.length) {
        throw new Error('Arquivo da foto de evidência vazio.');
      }
      const mimeType = payload.mimeType?.startsWith('image/')
        ? payload.mimeType
        : 'image/png';
      return `data:${mimeType};base64,${buffer.toString('base64')}`;
    } catch (error) {
      if (!strictEvidence) {
        return null;
      }
      this.logger.warn({
        event: 'pt_final_pdf_evidence_load_failed',
        ptId,
        photoIndex,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new ServiceUnavailableException(
        'Não foi possível carregar as fotos de evidência da PT. Tente emitir o PDF final novamente.',
      );
    }
  }

  private async preloadPtEvidencePhotos(
    pt: Pt,
    strictEvidence: boolean,
  ): Promise<Array<string | null>> {
    const photos = pt.fotos_evidencia ?? [];
    if (!photos.length) {
      return [];
    }
    return Promise.all(
      photos.map((photo, index) =>
        this.loadPtEvidencePhotoDataUrl(pt.id, index, photo, strictEvidence),
      ),
    );
  }

  private async loadPtPdfRenderInputs(
    pt: Pt,
    options: { strictEvidence: boolean },
  ) {
    const [company, signatures, preloadedPhotos] = await Promise.all([
      this.companiesRepository.findOne({ where: { id: pt.company_id } }),
      this.signaturesService.findByDocument(pt.id, 'PT'),
      this.preloadPtEvidencePhotos(pt, options.strictEvidence),
    ]);
    const logoDataUrl = await this.resolvePtCompanyLogoDataUrl(
      company ?? pt.company,
      pt.company_id,
    );
    const ptSource: PtPdfSource = {
      ...(pt as unknown as PtPdfSource),
      company: company ?? pt.company ?? null,
    };
    return {
      ptSource,
      signatures,
      logoDataUrl,
      resolveEvidencePhotoDataUrl: async (photoIndex: number) =>
        Promise.resolve(preloadedPhotos[photoIndex] ?? null),
    };
  }

  private async issuePtFinalValidationTokenOrThrow(
    pt: Pt,
    documentCode: string,
  ): Promise<string> {
    try {
      const issued = await this.publicValidationGrantService.issueToken({
        code: documentCode,
        companyId: pt.company_id,
        portal: 'pt_public_validation',
        documentId: pt.id,
      });
      const token = issued?.trim() ?? '';
      if (token) {
        return token;
      }
    } catch (error) {
      this.logger.error({
        event: 'pt_final_pdf_validation_token_error',
        ptId: pt.id,
        companyId: pt.company_id,
        documentCode,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    throw new ServiceUnavailableException(
      'Não foi possível obter o token de validação pública para emitir o PDF final da PT.',
    );
  }

  async generateFinalPdf(
    id: string,
    userId?: string,
  ): Promise<{
    entityId: string;
    hasFinalPdf: boolean;
    availability: PtPdfAccessAvailability;
    message: string;
    fileKey: string | null;
    folderPath: string | null;
    originalName: string | null;
    url: string | null;
    generated: boolean;
  }> {
    const pt = await this.findOne(id);
    if (pt.pdf_file_key) {
      return {
        ...(await this.getPdfAccess(id)),
        generated: false,
      };
    }

    this.assertPtReadyForFinalPdf(pt);
    if (!pt.site_id) {
      throw new BadRequestException(
        'PT sem obra/setor vinculado não pode receber PDF final.',
      );
    }

    const { ptSource, signatures, logoDataUrl, resolveEvidencePhotoDataUrl } =
      await this.loadPtPdfRenderInputs(pt, { strictEvidence: true });

    const documentCode = this.buildPtDocumentCode(pt);
    const token = await this.issuePtFinalValidationTokenOrThrow(
      pt,
      documentCode,
    );
    const validationUrl = buildPublicValidationUrl(
      documentCode,
      token,
      this.configService,
    );

    const { buffer, filename } = await generateOfficialPtPdf(
      ptSource,
      signatures,
      {
        code: documentCode,
        validationCode: documentCode,
        validationUrl,
        isDraft: false,
        logoDataUrl,
        resolveEvidencePhotoDataUrl,
        generatedAt: new Date(),
      },
    );

    const generatedFile: Express.Multer.File = {
      fieldname: 'file',
      originalname: filename,
      encoding: '7bit',
      mimetype: 'application/pdf',
      size: buffer.length,
      destination: '',
      filename,
      path: '',
      buffer,
      stream: Readable.from(buffer),
    };

    try {
      await this.attachPdf(id, generatedFile, userId);
      return {
        ...(await this.getPdfAccess(id)),
        generated: true,
      };
    } catch (error) {
      const latestPt = await this.findOne(id).catch(() => null);
      if (latestPt?.pdf_file_key) {
        return {
          ...(await this.getPdfAccess(id)),
          generated: false,
        };
      }
      throw error;
    }
  }

  async generateDraftPdf(
    id: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const pt = await this.findOne(id);
    if (pt.pdf_file_key) {
      throw new ConflictException(
        'PT já possui PDF final emitido. Baixe o documento oficial.',
      );
    }

    const documentCode = this.buildPtDocumentCode(pt);
    const { ptSource, signatures, logoDataUrl, resolveEvidencePhotoDataUrl } =
      await this.loadPtPdfRenderInputs(pt, { strictEvidence: false });

    return generateOfficialPtPdf(ptSource, signatures, {
      code: documentCode,
      validationCode: documentCode,
      validationUrl: '',
      isDraft: true,
      logoDataUrl,
      resolveEvidencePhotoDataUrl,
      generatedAt: new Date(),
    });
  }

  async getPdfAccess(id: string): Promise<{
    entityId: string;
    hasFinalPdf: boolean;
    availability: PtPdfAccessAvailability;
    message: string;
    fileKey: string | null;
    folderPath: string | null;
    originalName: string | null;
    url: string | null;
  }> {
    const pt = await this.findOne(id);
    if (!pt.pdf_file_key) {
      return {
        entityId: pt.id,
        hasFinalPdf: false,
        availability: 'not_emitted',
        message: 'A PT ainda não possui PDF final emitido.',
        fileKey: null,
        folderPath: null,
        originalName: null,
        url: null,
      };
    }

    let url: string | null;
    let availability: PtPdfAccessAvailability = 'ready';
    try {
      url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          pt.pdf_file_key,
          {
            resourceType: 'pt',
            resourceId: pt.id,
          },
          'p1-document-storage-getSignedUrl',
        ),
        3600,
      );
    } catch {
      url = null;
      availability = 'registered_without_signed_url';
    }

    return {
      entityId: pt.id,
      hasFinalPdf: true,
      availability,
      message:
        availability === 'ready'
          ? 'PDF final disponível.'
          : 'PDF final registrado, mas a URL segura não está disponível no momento.',
      fileKey: pt.pdf_file_key,
      folderPath: pt.pdf_folder_path,
      originalName: pt.pdf_original_name,
      url,
    };
  }

  /**
   * Contexto de validação pública da PT (espelha DdsService.getValidationContext):
   * retorna o código documental canônico, o hash de integridade do PDF final (se
   * já emitido) e um token de grant assinado on-demand para o portal público.
   * O frontend consome isto ao gerar o PDF para embutir o hash e o QR com token,
   * tornando a validação em `/validar` séria (autenticidade + tamper-evidence).
   */
  async getValidationContext(id: string): Promise<{
    documentCode: string;
    finalPdfHash: string | null;
    token: string | null;
  }> {
    const pt = await this.findOne(id);
    const documentCode = this.buildPtDocumentCode(pt);
    const finalPdfHash = pt.final_pdf_hash_sha256 ?? null;

    try {
      const token = await this.publicValidationGrantService.issueToken({
        code: documentCode,
        companyId: pt.company_id,
        portal: 'pt_public_validation',
        documentId: pt.id,
      });
      return {
        documentCode,
        finalPdfHash,
        token,
      };
    } catch (error) {
      this.logger.warn({
        event: 'pt_validation_token_unavailable',
        ptId: pt.id,
        companyId: pt.company_id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }

    return {
      documentCode,
      finalPdfHash,
      token: null,
    };
  }

  /**
   * Executa uma transição de status da PT de forma atômica com SELECT FOR UPDATE.
   * Previne race conditions quando múltiplos usuários tentam alterar o status
   * simultaneamente — o segundo request recebe ConflictException imediatamente.
   */
  private async executePtWorkflowTransition(
    id: string,
    fn: (pt: Pt, manager: EntityManager) => Promise<Pt>,
  ): Promise<Pt> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();

    const scoped = !isSuperAdmin && siteScope !== 'all';
    const siteClause = scoped ? ' AND "site_id" = ANY($3::uuid[])' : '';
    const params = scoped ? [id, companyId, siteIds] : [id, companyId];

    for (
      let attempt = 0;
      attempt <= PT_ROW_LOCK_RETRY_DELAYS_MS.length;
      attempt += 1
    ) {
      try {
        return await this.ptsRepository.manager.transaction(async (manager) => {
          const rows = await manager.query<Pt[]>(
            `SELECT * FROM "pts" WHERE "id" = $1 AND "company_id" = $2 AND "deleted_at" IS NULL${siteClause} FOR NO KEY UPDATE NOWAIT`,
            params,
          );

          if (!rows || rows.length === 0) {
            throw new NotFoundException(`PT com ID ${id} não encontrada`);
          }

          const pt = manager.getRepository(Pt).create({ ...rows[0] });
          pt.executantes = await this.loadPtJunctionUsers(
            manager,
            'pt_executantes',
            pt.id,
          );
          pt.supervisores_entrada = await this.loadPtJunctionUsers(
            manager,
            'pt_supervisores_entrada',
            pt.id,
          );
          pt.vigias = await this.loadPtJunctionUsers(
            manager,
            'pt_vigias',
            pt.id,
          );
          pt.prorrogacoes = await this.loadPtProrrogacoesLocked(manager, pt.id);
          pt.acessos = await this.loadPtAcessos(manager, pt.id, pt.company_id);
          await this.withoutUnsignedRemovedExecutantes(pt);
          return fn(pt, manager);
        });
      } catch (error: unknown) {
        if (!this.isPostgresLockNotAvailableError(error)) {
          throw error;
        }
        const retryDelayMs = PT_ROW_LOCK_RETRY_DELAYS_MS[attempt];
        if (retryDelayMs === undefined) {
          throw new RecordBusyException(
            'Outra operação está em andamento para esta PT. Tente novamente em instantes.',
          );
        }
        await this.waitForRetry(retryDelayMs);
      }
    }

    throw new RecordBusyException(
      'Outra operação está em andamento para esta PT. Tente novamente em instantes.',
    );
  }

  private isPostgresLockNotAvailableError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === POSTGRES_LOCK_NOT_AVAILABLE_CODE
    );
  }

  private waitForRetry(delayMs: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, delayMs);
    });
  }

  async approve(
    id: string,
    approvedByUserId: string,
    reason?: string,
  ): Promise<Pt> {
    const saved = await this.executePtWorkflowTransition(
      id,
      async (pt, manager) => {
        const before = { ...pt };
        this.assertPtDocumentMutable(pt);
        const allowed = PT_ALLOWED_TRANSITIONS[pt.status as PtStatus];
        if (!allowed?.includes(PtStatus.APROVADA)) {
          throw new BadRequestException(
            `Transição inválida: ${pt.status} → Aprovada. Permitidas: ${allowed?.join(', ') || 'nenhuma'}`,
          );
        }
        // SGS-PT-SM-006: reject approval of a PT whose validity window has
        // already closed — refreshExpiredStatuses only acts on already-APROVADA
        // PTs, so PENDENTE PTs with past data_hora_fim remain approval-eligible
        // indefinitely without this guard.
        if (pt.data_hora_fim && new Date(pt.data_hora_fim) <= new Date()) {
          throw new BadRequestException(
            'PT com janela de validade encerrada não pode ser aprovada. Emita uma nova PT.',
          );
        }
        await this.assertCanApprove(pt, pt.company_id, manager);
        pt.status = PtStatus.APROVADA;
        pt.aprovado_por_id = approvedByUserId;
        pt.aprovado_em = new Date();
        pt.aprovado_motivo = reason || undefined;
        pt.reprovado_por_id = null;
        pt.reprovado_em = undefined;
        pt.reprovado_motivo = undefined;
        const persisted = await manager.getRepository(Pt).save(pt);
        await this.logAudit({
          action: AuditAction.UPDATE,
          entityId: persisted.id,
          before,
          after: persisted,
          fallbackUserId: approvedByUserId,
          manager,
        });
        return persisted;
      },
    );
    this.logger.log({
      event: 'pt_approved',
      ptId: saved.id,
      companyId: saved.company_id,
      userId: approvedByUserId,
    });
    return saved;
  }

  async reject(
    id: string,
    rejectedByUserId: string,
    reason: string,
  ): Promise<Pt> {
    const saved = await this.executePtWorkflowTransition(
      id,
      async (pt, manager) => {
        const before = { ...pt };
        this.assertPtDocumentMutable(pt);
        const allowed = PT_ALLOWED_TRANSITIONS[pt.status as PtStatus];
        if (!allowed?.includes(PtStatus.CANCELADA)) {
          throw new BadRequestException(
            `Transição inválida: ${pt.status} → Cancelada. Permitidas: ${allowed?.join(', ') || 'nenhuma'}`,
          );
        }
        if (pt.espaco_confinado) {
          const acessos = await this.loadPtAcessos(
            manager,
            pt.id,
            pt.company_id,
          );
          assertPetNoWorkersInsideOnCancel(pt, acessos);
        }
        const previousStatus = pt.status;
        pt.status = PtStatus.CANCELADA;
        pt.reprovado_por_id = rejectedByUserId;
        pt.reprovado_em = new Date();
        pt.reprovado_motivo = reason;
        const persisted = await manager.getRepository(Pt).save(pt);
        await this.forensicTrailService.append(
          {
            eventType: FORENSIC_EVENT_TYPES.DOCUMENT_CANCELED,
            module: 'pt',
            entityId: persisted.id,
            companyId: persisted.company_id,
            userId: rejectedByUserId,
            metadata: {
              previousStatus,
              currentStatus: persisted.status,
              reason,
            },
          },
          { manager },
        );
        await this.logAudit({
          action: AuditAction.UPDATE,
          entityId: persisted.id,
          before,
          after: persisted,
          fallbackUserId: rejectedByUserId,
          manager,
        });
        return persisted;
      },
    );
    this.logger.log({
      event: 'pt_rejected',
      ptId: saved.id,
      companyId: saved.company_id,
      userId: rejectedByUserId,
    });
    return saved;
  }

  async finalize(
    id: string,
    finalizedByUserId: string,
    closure: FinalizePtDto,
  ): Promise<Pt> {
    const saved = await this.executePtWorkflowTransition(
      id,
      async (pt, manager) => {
        const before = { ...pt };
        const allowed = PT_ALLOWED_TRANSITIONS[pt.status as PtStatus];
        if (!allowed?.includes(PtStatus.ENCERRADA)) {
          throw new BadRequestException(
            `Transição inválida: ${pt.status} → Encerrada. Permitidas: ${allowed?.join(', ') || 'nenhuma'}`,
          );
        }
        // PDF final congelado não refletirá dados de encerramento — impedir (SGS-PT-INT-014).
        this.assertPtDocumentMutable(pt);
        this.assertPetClosableByActorAndReason(pt, finalizedByUserId, closure);
        const acessos = pt.espaco_confinado
          ? await this.loadPtAcessos(manager, pt.id, pt.company_id)
          : [];
        assertPetNoWorkersInsideOnClose(pt, acessos);
        assertPetCloseReasonAfterAbandono(
          pt,
          acessos,
          closure.motivo_encerramento,
        );

        const realFim = closure.data_hora_real_fim
          ? new Date(closure.data_hora_real_fim)
          : new Date();
        if (Number.isNaN(realFim.getTime())) {
          throw new BadRequestException('Data/hora real de término inválida.');
        }
        if (pt.data_hora_inicio && realFim < new Date(pt.data_hora_inicio)) {
          throw new BadRequestException(
            'A data/hora real de término não pode ser anterior ao início da PT.',
          );
        }

        pt.status = PtStatus.ENCERRADA;
        pt.encerrado_por_id = finalizedByUserId;
        pt.data_hora_real_fim = realFim;
        pt.condicao_area_encerramento = closure.condicao_area;
        pt.motivo_encerramento = closure.motivo_encerramento ?? null;
        pt.observacoes_encerramento = closure.observacoes?.trim() || null;
        const persisted = await manager.getRepository(Pt).save(pt);
        await this.logAudit({
          action: AuditAction.UPDATE,
          entityId: persisted.id,
          before,
          after: persisted,
          fallbackUserId: finalizedByUserId,
          manager,
        });
        return persisted;
      },
    );
    this.logger.log({
      event: 'pt_finalized',
      ptId: saved.id,
      companyId: saved.company_id,
      userId: finalizedByUserId,
      condicaoArea: saved.condicao_area_encerramento,
    });
    return saved;
  }

  async extend(
    id: string,
    extendedByUserId: string,
    dto: ExtendPtDto,
  ): Promise<Pt> {
    const saved = await this.executePtWorkflowTransition(
      id,
      async (pt, manager) => {
        const before = { ...pt };
        this.assertPtDocumentMutable(pt);
        const supervisorIds = this.assertPtExtendableByActor(
          pt,
          extendedByUserId,
        );
        const acessos = await this.loadPtAcessos(manager, pt.id, pt.company_id);
        if (computePetAccessState(acessos, pt.executantes ?? []).hasAbandono) {
          throw new BadRequestException(
            'Após ordem de abandono a PET não pode ser prorrogada. Registre a saída de todos e encerre a PET; para voltar ao espaço confinado, emita uma nova PET.',
          );
        }
        this.assertExtensionConditionsConfirmed(dto);
        const newFim = assertPetExtensionWindow(
          pt.data_hora_inicio,
          pt.data_hora_fim,
          dto.nova_data_hora_fim,
        );
        const rules = await this.getApprovalRulesForCompany(
          pt.company_id,
          manager,
        );
        const limits = resolvePetLimits(rules);
        const now = new Date();
        await this.assertPetTeamQualifiedForExtension({
          pt,
          companyId: pt.company_id,
          targetEnd: newFim,
          now,
          manager,
        });
        const usedReadingId = await this.resolveExtensionAtmosphericReading({
          pt,
          dto,
          limits,
          actorUserId: extendedByUserId,
          supervisorIds,
          now,
          manager,
        });

        const prorrogacaoRepo = manager.getRepository(PtProrrogacao);
        const created = prorrogacaoRepo.create({
          company_id: pt.company_id,
          pt_id: pt.id,
          prorrogado_por_id: extendedByUserId,
          data_hora_fim_anterior: new Date(pt.data_hora_fim),
          nova_data_hora_fim: newFim,
          mesmas_atividades_e_riscos: dto.mesmas_atividades_e_riscos,
          intervalos_parada_retomada: dto.intervalos_parada_retomada.trim(),
          mesmos_trabalhadores_vigias_supervisores:
            dto.mesmos_trabalhadores_vigias_supervisores,
          continuidade_e_substituicoes: dto.continuidade_e_substituicoes.trim(),
          monitoramento_continuo_atmosfera:
            dto.monitoramento_continuo_atmosfera,
          presenca_continua_vigia: dto.presenca_continua_vigia,
          medidas_prevencao_reavaliadas: dto.medidas_prevencao_reavaliadas,
          leitura_id: usedReadingId,
        });
        const savedProrrogacao = await prorrogacaoRepo.save(created);
        pt.data_hora_fim = newFim;
        const persisted = await manager.getRepository(Pt).save(pt);
        persisted.prorrogacoes = [...(pt.prorrogacoes ?? []), savedProrrogacao];
        await this.logAudit({
          action: AuditAction.UPDATE,
          entityId: persisted.id,
          before,
          after: {
            auditStage: 'pet_extension',
            pt: persisted,
            prorrogacao: savedProrrogacao,
          },
          fallbackUserId: extendedByUserId,
          manager,
        });
        return persisted;
      },
    );
    this.logger.log({
      event: 'pt_extended',
      ptId: saved.id,
      companyId: saved.company_id,
      userId: extendedByUserId,
      novaDataHoraFim: saved.data_hora_fim,
    });
    return saved;
  }

  async attachEvidencePhoto(
    id: string,
    buffer: Buffer,
    originalName: string,
    mimeType: string,
    meta: { fase: PtEvidencePhotoFase; legenda?: string },
    userId?: string,
  ): Promise<{
    entityId: string;
    photoIndex: number;
    storageMode: 'governed-storage';
    photoReference: string;
    fase: PtEvidencePhotoFase;
    legenda?: string;
    photo: { originalName: string; mimeType: string };
  }> {
    let fileKey = '';
    let uploadedReference: StorageObjectReference | undefined;
    let photoReference = '';
    let photo: PtEvidencePhoto | undefined;
    let saved: Pt;
    try {
      saved = await this.executePtWorkflowTransition(
        id,
        async (lockedPt, manager) => {
          this.assertPtEvidenceMutable(lockedPt);
          await this.assertPtUnsigned(
            lockedPt,
            'PT assinada não pode ter evidências alteradas',
          );
          if (!lockedPt.site_id) {
            throw new BadRequestException(
              'PT sem obra/setor vinculado não pode receber evidência fotográfica.',
            );
          }

          fileKey = this.documentStorageService.generateDocumentKey(
            lockedPt.company_id,
            'pt-photos',
            lockedPt.id,
            originalName,
            { folderSegments: ['sites', lockedPt.site_id] },
          );
          uploadedReference =
            await this.documentStorageService.uploadFileWithCapability(
              this.documentStorageService.referenceForExistingObject(
                fileKey,
                { resourceType: 'pt-photo', resourceId: lockedPt.id },
                'p1-document-storage-uploadFile',
              ),
              buffer,
              mimeType,
            );

          photoReference = this.buildGovernedPtFileReference({
            v: 1,
            kind: 'governed-storage',
            scope: 'evidence',
            fileKey,
            originalName,
            mimeType,
            uploadedAt: new Date().toISOString(),
            sizeBytes: buffer.byteLength,
          });
          photo = {
            ref: photoReference,
            legenda: meta.legenda?.trim() || undefined,
            fase: meta.fase,
            uploaded_by_id: userId || RequestContext.getUserId() || undefined,
            uploaded_at: new Date().toISOString(),
          };
          lockedPt.fotos_evidencia = [
            ...(lockedPt.fotos_evidencia ?? []),
            photo,
          ];
          const persisted = await manager.getRepository(Pt).save(lockedPt);
          await this.logAudit({
            action: AuditAction.UPDATE,
            entityId: persisted.id,
            after: { fotos_evidencia: persisted.fotos_evidencia },
            fallbackUserId: userId,
            manager,
          });
          return persisted;
        },
      );
    } catch (error) {
      if (uploadedReference && fileKey) {
        await cleanupUploadedFile(
          this.logger,
          `pt-photo:${id}`,
          fileKey,
          (key) =>
            uploadedReference?.key === key
              ? this.documentStorageService.deleteFile(uploadedReference)
              : Promise.resolve(),
        );
      }
      throw error;
    }

    if (!photo) {
      throw new Error(
        'Evidência fotográfica não foi preparada para persistência.',
      );
    }

    this.logger.log({
      event: 'pt_evidence_photo_uploaded',
      ptId: saved.id,
      companyId: saved.company_id,
      fase: meta.fase,
      userId,
    });

    return {
      entityId: saved.id,
      photoIndex: (saved.fotos_evidencia?.length ?? 1) - 1,
      storageMode: 'governed-storage',
      photoReference,
      fase: photo.fase,
      legenda: photo.legenda,
      photo: { originalName, mimeType },
    };
  }

  async getEvidencePhotoAccess(
    id: string,
    photoIndex: number,
  ): Promise<{
    entityId: string;
    photoIndex: number;
    fase: PtEvidencePhotoFase;
    legenda?: string;
    originalName: string;
    mimeType: string;
    url: string | null;
    degraded: boolean;
  }> {
    const pt = await this.findOne(id);
    const photo = pt.fotos_evidencia?.[photoIndex];
    if (!photo) {
      throw new NotFoundException('Foto de evidência não encontrada.');
    }

    const payload = this.parseGovernedPtFileReference(photo.ref, 'evidence');
    if (!payload) {
      throw new NotFoundException('Foto de evidência não encontrada.');
    }

    let url: string | null;
    try {
      url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          payload.fileKey,
          {
            resourceType: 'pt-photo',
            resourceId: pt.id,
          },
          'p1-document-storage-getSignedUrl',
        ),
        3600,
      );
    } catch {
      url = null;
    }

    return {
      entityId: pt.id,
      photoIndex,
      fase: photo.fase,
      legenda: photo.legenda,
      originalName: payload.originalName,
      mimeType: payload.mimeType,
      url,
      degraded: url === null,
    };
  }

  async removeEvidencePhoto(
    id: string,
    photoIndex: number,
    userId?: string,
  ): Promise<{ entityId: string; removed: true; remaining: number }> {
    let removedFileKey: string | undefined;
    const saved = await this.executePtWorkflowTransition(
      id,
      async (pt, manager) => {
        this.assertPtEvidenceMutable(pt);
        await this.assertPtUnsigned(
          pt,
          'PT assinada não pode ter evidências alteradas',
        );
        const photos = pt.fotos_evidencia ?? [];
        const photo = photos[photoIndex];
        if (!photo) {
          throw new NotFoundException('Foto de evidência não encontrada.');
        }

        const payload = this.parseGovernedPtFileReference(
          photo.ref,
          'evidence',
        );
        removedFileKey = payload?.fileKey;

        pt.fotos_evidencia = photos.filter((_, index) => index !== photoIndex);
        const persisted = await manager.getRepository(Pt).save(pt);
        await this.logAudit({
          action: AuditAction.UPDATE,
          entityId: persisted.id,
          before: { fotos_evidencia: photos },
          after: { fotos_evidencia: persisted.fotos_evidencia },
          fallbackUserId: userId,
          manager,
        });
        return persisted;
      },
    );

    if (removedFileKey) {
      await cleanupUploadedFile(
        this.logger,
        `pt-photo-remove:${saved.id}`,
        removedFileKey,
        (key) =>
          this.documentStorageService.deleteFile(
            this.documentStorageService.referenceForExistingObject(
              key,
              {
                resourceType: 'pt-photo',
                resourceId: saved.id,
              },
              'p1-document-storage-deleteFile',
            ),
          ),
      );
    }

    this.logger.log({
      event: 'pt_evidence_photo_removed',
      ptId: saved.id,
      companyId: saved.company_id,
      photoIndex,
      userId,
    });

    return {
      entityId: saved.id,
      removed: true,
      remaining: saved.fotos_evidencia?.length ?? 0,
    };
  }

  async attachChecklistItemAttachment(
    id: string,
    checklistField: string,
    itemIndex: number,
    buffer: Buffer,
    originalName: string,
    mimeType: string,
    userId?: string,
  ): Promise<{
    entityId: string;
    checklistField: PtChecklistAttachmentField;
    itemIndex: number;
    storageMode: 'governed-storage';
    anexoReference: string;
    anexoNome: string;
  }> {
    if (!isPtChecklistAttachmentField(checklistField)) {
      throw new BadRequestException('Checklist inválido para anexo.');
    }

    let fileKey = '';
    let uploadedReference: StorageObjectReference | undefined;
    let anexoReference = '';
    let previousFileKey: string | undefined;
    let saved: Pt;
    try {
      saved = await this.executePtWorkflowTransition(
        id,
        async (lockedPt, manager) => {
          this.assertPtDocumentMutable(lockedPt);
          this.assertPtEditableStatus(lockedPt.status);
          await this.assertPtUnsigned(
            lockedPt,
            'PT assinada não pode ter anexos alterados',
          );
          if (!lockedPt.site_id) {
            throw new BadRequestException(
              'PT sem obra/setor vinculado não pode receber anexo de checklist.',
            );
          }
          const items = lockedPt[checklistField] ?? [];
          const item = items[itemIndex];
          if (!item) {
            throw new NotFoundException('Item de checklist não encontrado.');
          }

          fileKey = this.documentStorageService.generateDocumentKey(
            lockedPt.company_id,
            'pt-checklist-anexos',
            lockedPt.id,
            originalName,
            { folderSegments: ['sites', lockedPt.site_id] },
          );
          uploadedReference =
            await this.documentStorageService.uploadFileWithCapability(
              this.documentStorageService.referenceForExistingObject(
                fileKey,
                {
                  resourceType: 'pt-checklist-attachment',
                  resourceId: lockedPt.id,
                },
                'p1-document-storage-uploadFile',
              ),
              buffer,
              mimeType,
            );

          anexoReference = this.buildGovernedPtFileReference({
            v: 1,
            kind: 'governed-storage',
            scope: 'checklist-anexo',
            fileKey,
            originalName,
            mimeType,
            uploadedAt: new Date().toISOString(),
            sizeBytes: buffer.byteLength,
          });

          const previousRef = this.parseGovernedPtFileReference(
            item.anexo_ref,
            'checklist-anexo',
          );
          previousFileKey = previousRef?.fileKey;

          const before = {
            checklistField,
            itemIndex,
            anexo_ref: item.anexo_ref ?? null,
            anexo_nome: item.anexo_nome ?? null,
          };
          item.anexo_ref = anexoReference;
          item.anexo_nome = originalName;
          lockedPt[checklistField] = [...items];
          const persisted = await manager.getRepository(Pt).save(lockedPt);
          await this.logAudit({
            action: AuditAction.UPDATE,
            entityId: persisted.id,
            before,
            after: {
              checklistField,
              itemIndex,
              anexo_ref: anexoReference,
              anexo_nome: originalName,
            },
            fallbackUserId: userId,
            manager,
          });
          return persisted;
        },
      );
    } catch (error) {
      if (uploadedReference && fileKey) {
        await cleanupUploadedFile(
          this.logger,
          `pt-checklist-anexo:${id}`,
          fileKey,
          (key) =>
            uploadedReference?.key === key
              ? this.documentStorageService.deleteFile(uploadedReference)
              : Promise.resolve(),
        );
      }
      throw error;
    }

    if (!uploadedReference || !fileKey || !anexoReference) {
      throw new Error(
        'Anexo de checklist não foi preparado para persistência.',
      );
    }

    if (previousFileKey) {
      await cleanupUploadedFile(
        this.logger,
        `pt-checklist-anexo-replace:${saved.id}`,
        previousFileKey,
        (key) =>
          this.documentStorageService.deleteFile(
            this.documentStorageService.referenceForExistingObject(
              key,
              {
                resourceType: 'pt-checklist-attachment',
                resourceId: saved.id,
              },
              'p1-document-storage-deleteFile',
            ),
          ),
      );
    }

    this.logger.log({
      event: 'pt_checklist_anexo_uploaded',
      ptId: saved.id,
      companyId: saved.company_id,
      checklistField,
      itemIndex,
      userId,
    });

    return {
      entityId: saved.id,
      checklistField,
      itemIndex,
      storageMode: 'governed-storage',
      anexoReference,
      anexoNome: originalName,
    };
  }

  async getChecklistItemAttachmentAccess(
    id: string,
    checklistField: string,
    itemIndex: number,
  ): Promise<{
    entityId: string;
    checklistField: PtChecklistAttachmentField;
    itemIndex: number;
    originalName: string;
    mimeType: string;
    url: string | null;
    degraded: boolean;
  }> {
    if (!isPtChecklistAttachmentField(checklistField)) {
      throw new BadRequestException('Checklist inválido para anexo.');
    }

    const pt = await this.findOne(id);
    const item = pt[checklistField]?.[itemIndex];
    const payload = this.parseGovernedPtFileReference(
      item?.anexo_ref,
      'checklist-anexo',
    );
    if (!item || !payload) {
      throw new NotFoundException('Anexo do item de checklist não encontrado.');
    }

    let url: string | null;
    try {
      url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          payload.fileKey,
          {
            resourceType: 'pt-checklist-attachment',
            resourceId: pt.id,
          },
          'p1-document-storage-getSignedUrl',
        ),
        3600,
      );
    } catch {
      url = null;
    }

    return {
      entityId: pt.id,
      checklistField,
      itemIndex,
      originalName: payload.originalName,
      mimeType: payload.mimeType,
      url,
      degraded: url === null,
    };
  }

  async appendAtmosphericReading(
    id: string,
    reading: PtAtmosphericReadingDto,
    userId?: string,
    permissions?: string[],
  ): Promise<Pt> {
    const saved = await this.executePtWorkflowTransition(
      id,
      async (pt, manager) => {
        this.assertPtDocumentMutable(pt);
        const status = pt.status as PtStatus;
        if (status !== PtStatus.PENDENTE && status !== PtStatus.APROVADA) {
          throw new BadRequestException(
            'Medições atmosféricas só podem ser registradas em PTs pendentes ou aprovadas.',
          );
        }

        const stamped = await this.prepareAppendedAtmosphericReading(
          pt,
          reading,
          userId,
          permissions,
          manager,
        );
        pt.medicoes_atmosfericas = [
          ...(pt.medicoes_atmosfericas ?? []),
          stamped,
        ];
        const persisted = await manager.getRepository(Pt).save(pt);
        await this.logAudit({
          action: AuditAction.UPDATE,
          entityId: persisted.id,
          after: { medicoes_atmosfericas: persisted.medicoes_atmosfericas },
          fallbackUserId: userId,
          manager,
        });
        return persisted;
      },
    );
    this.logger.log({
      event: 'pt_atmospheric_reading_appended',
      ptId: saved.id,
      companyId: saved.company_id,
      userId,
    });
    return saved;
  }

  async getAccessLog(id: string) {
    const pt = await this.findOne(id);
    if (!pt.espaco_confinado) {
      throw new BadRequestException(
        'Controle de entradas e saídas está disponível apenas para PET (espaço confinado).',
      );
    }
    return this.buildAccessLogSnapshot(pt, pt.acessos ?? []);
  }

  async recordAccessEvent(
    id: string,
    dto: CreatePtAccessDto,
    actorUserId?: string,
  ) {
    if (!actorUserId) {
      throw new ForbiddenException(
        'Usuário autenticado obrigatório para registrar evento do vigia.',
      );
    }

    let snapshot!: ReturnType<PtsService['buildAccessLogSnapshot']>;
    await this.executePtWorkflowTransition(id, async (pt, manager) => {
      const now = new Date();
      const existingAcessos = await this.loadPtAcessos(
        manager,
        pt.id,
        pt.company_id,
      );
      const hasWorkersInside =
        computePetAccessState(existingAcessos, pt.executantes ?? []).headcount >
        0;
      assertPetAccessRecordingAllowed(
        pt,
        actorUserId,
        now,
        dto.tipo,
        hasWorkersInside,
      );
      const payload = validateAndBuildPetAccessRecord({
        pt,
        existingAcessos,
        dto,
        actorUserId,
        now,
      });

      const accessRepo = manager.getRepository(PtAccess);
      const created = accessRepo.create(payload);
      await accessRepo.save(created);

      const updatedAcessos = await this.loadPtAcessos(
        manager,
        pt.id,
        pt.company_id,
      );
      pt.acessos = updatedAcessos;
      await this.restorePtRetainedPeopleNames(manager, pt);

      await this.logAudit({
        action: AuditAction.UPDATE,
        entityId: pt.id,
        after: {
          auditStage: 'pet_vigia_access',
          tipo: payload.tipo,
          executante_id: payload.executante_id ?? null,
          referencia_acesso_id: payload.referencia_acesso_id ?? null,
        },
        fallbackUserId: actorUserId,
        manager,
      });

      snapshot = this.buildAccessLogSnapshot(pt, pt.acessos);
      return pt;
    });

    this.logger.log({
      event: 'pet_access_event_recorded',
      ptId: id,
      tipo: dto.tipo,
      userId: actorUserId,
    });
    return snapshot;
  }

  private buildAccessLogSnapshot(pt: Pt, acessos: PtAccess[]) {
    const ordered = sortPetAccessesChronologically(acessos);
    const workers = pt.executantes ?? [];
    const computed = computePetAccessState(ordered, workers);
    const prefill = buildPetExtensionPrefill(ordered, workers);
    const annotated = ordered.map((item) => {
      const correction = computed.correctionByTargetId.get(item.id);
      return {
        ...item,
        corrigido_por_id: correction?.id ?? null,
        corrigido_motivo: correction?.motivo ?? null,
      };
    });

    return {
      pt,
      acessos: annotated,
      resumo: {
        operacao_status: computed.operacaoStatus,
        headcount: computed.headcount,
        dentro: computed.dentro,
        intervalos_parada_retomada: computed.intervalosParadaRetomada,
        prefill_extension: prefill,
      },
    };
  }

  async logPreApprovalReview(
    id: string,
    reviewedByUserId: string,
    payload: LogPreApprovalReviewDto,
  ) {
    const pt = await this.findOne(id);
    const snapshot = await this.computePtApprovalReadiness(
      pt,
      pt.company_id,
      undefined,
      { checkValidityWindow: true },
    );

    const serverReview = {
      stage: payload.stage,
      readyForRelease: snapshot.readyForRelease,
      blockers: snapshot.reasons,
      unansweredChecklistItems: snapshot.unansweredChecklistItems,
      adverseChecklistItems: snapshot.adverseChecklistItems,
      pendingSignatures: snapshot.pendingSignatures,
      hasRapidRiskBlocker: snapshot.hasRapidRiskBlocker,
      workerStatuses: snapshot.workerStatuses,
      warnings: snapshot.warnings,
      rules: snapshot.rules,
      ...(payload.checklist ? { checklist: payload.checklist } : {}),
    };

    await this.auditService.log({
      userId: reviewedByUserId,
      action: AuditAction.PRE_APPROVAL,
      entity: 'PT',
      entityId: pt.id,
      changes: {
        after: {
          auditStage: 'pre_approval_review',
          reviewStage: payload.stage,
          pt: {
            id: pt.id,
            numero: pt.numero,
            titulo: pt.titulo,
            status: pt.status,
          },
          review: serverReview,
        },
      },
      ip: (RequestContext.get('ip') as string) || 'unknown',
      userAgent: RequestContext.get('userAgent') || 'unknown',
      companyId: pt.company_id,
    });

    this.logger.log({
      event: 'pt_pre_approval_review_logged',
      ptId: pt.id,
      stage: payload.stage,
      userId: reviewedByUserId,
    });

    return { logged: true as const, review: serverReview };
  }

  async getPreApprovalHistory(id: string) {
    const pt = await this.findOne(id);
    const records = await this.auditLogsRepository.find({
      where: {
        entity: 'PT',
        entityId: pt.id,
        action: AuditAction.PRE_APPROVAL,
        companyId: pt.company_id,
      },
      order: {
        timestamp: 'DESC',
      },
      take: 20,
    });

    return records.map((record) => {
      const after = isRecord(record.after) ? record.after : null;
      const reviewSource = after?.review;
      const review: PreApprovalReviewPayload = isRecord(reviewSource)
        ? reviewSource
        : {};
      const checklist: PreApprovalChecklist | null = isRecord(review.checklist)
        ? review.checklist
        : null;

      return {
        id: record.id,
        action: record.action,
        userId: record.userId || null,
        createdAt: record.timestamp,
        stage: typeof review.stage === 'string' ? review.stage : null,
        readyForRelease:
          typeof review.readyForRelease === 'boolean'
            ? review.readyForRelease
            : null,
        blockers: isStringArray(review.blockers) ? review.blockers : [],
        unansweredChecklistItems:
          typeof review.unansweredChecklistItems === 'number'
            ? review.unansweredChecklistItems
            : 0,
        adverseChecklistItems:
          typeof review.adverseChecklistItems === 'number'
            ? review.adverseChecklistItems
            : 0,
        pendingSignatures:
          typeof review.pendingSignatures === 'number'
            ? review.pendingSignatures
            : 0,
        hasRapidRiskBlocker:
          typeof review.hasRapidRiskBlocker === 'boolean'
            ? review.hasRapidRiskBlocker
            : false,
        warnings: isStringArray(review.warnings) ? review.warnings : [],
        checklist,
      };
    });
  }

  async replaceSignatures(
    id: string,
    dto: ReplacePtSignaturesDto,
    authenticatedUserId: string,
  ): Promise<{ entityId: string; replaced: number }> {
    let replaced = 0;
    let replacedSignatureFiles: Array<{
      id: string;
      signature_data_key: string | null;
    }> = [];
    let createdSignatureFiles: Array<{
      id: string;
      signature_data_key: string | null;
    }> = [];

    try {
      await this.executePtWorkflowTransition(id, async (pt, manager) => {
        this.assertPtDocumentMutable(pt);

        const allowedSignerIds = await this.getAllowedPtSignerIds(
          pt.id,
          manager,
        );
        const signerIds = dto.signatures.map((signature) => signature.user_id);
        if (new Set(signerIds).size !== signerIds.length) {
          throw new BadRequestException(
            'Cada executante pode possuir somente uma assinatura ativa na PT.',
          );
        }
        if (signerIds.some((userId) => !allowedSignerIds.has(userId))) {
          throw new ForbiddenException(
            pt.espaco_confinado
              ? 'Somente supervisores de entrada, vigias ou executantes vinculados à PET podem assinar este documento.'
              : 'Somente executantes vinculados à PT podem assinar este documento.',
          );
        }

        const signatureRepository = manager.getRepository(Signature);
        replacedSignatureFiles = await signatureRepository.find({
          where: {
            document_id: pt.id,
            document_type: 'PT',
            company_id: pt.company_id,
            deleted_at: IsNull(),
          },
          select: ['id', 'signature_data_key'],
        });
        if (replacedSignatureFiles.length > 0) {
          throw new ConflictException(
            'PT assinada não pode ter assinaturas substituídas',
          );
        }
        await signatureRepository.softDelete({
          document_id: pt.id,
          document_type: 'PT',
          company_id: pt.company_id,
          deleted_at: IsNull(),
        });

        const persisted: Signature[] = [];
        createdSignatureFiles = persisted;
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
              company_id: pt.company_id,
              document_id: pt.id,
              document_type: 'PT',
            },
            authenticatedUserId,
            manager,
            signature.user_id,
          );
          persisted.push(saved);
        }
        replaced = persisted.length;
        return pt;
      });
    } catch (error) {
      await this.cleanupPtSignatureEvidenceFiles(
        createdSignatureFiles,
        `pt-signatures-replace-rollback:${id}`,
      );
      throw error;
    }

    // The shared signature service cannot know when this PT's outer workflow
    // transaction commits. Cleanup is therefore deliberately deferred until
    // executePtWorkflowTransition has returned successfully.
    await this.cleanupPtSignatureEvidenceFiles(
      replacedSignatureFiles,
      `pt-signatures-replace:${id}`,
    );

    return { entityId: id, replaced };
  }

  async createSignature(
    id: string,
    dto: CreatePtSignatureDto,
    authenticatedUserId: string,
  ): Promise<{ entityId: string; created: true }> {
    let createdSignatureFiles: Array<{
      id: string;
      signature_data_key: string | null;
    }> = [];

    try {
      await this.executePtWorkflowTransition(id, async (pt, manager) => {
        this.assertPtDocumentMutable(pt);

        const allowedSignerIds = await this.getAllowedPtSignerIds(
          pt.id,
          manager,
        );
        if (!allowedSignerIds.has(authenticatedUserId)) {
          throw new ForbiddenException(
            pt.espaco_confinado
              ? 'Somente supervisores de entrada, vigias ou executantes vinculados à PET podem assiná-la.'
              : 'Somente executantes vinculados à PT podem assiná-la.',
          );
        }

        const signatureRepository = manager.getRepository(Signature);
        const activeSignature = await signatureRepository.findOne({
          where: {
            document_id: pt.id,
            document_type: 'PT',
            company_id: pt.company_id,
            user_id: authenticatedUserId,
            deleted_at: IsNull(),
          },
        });
        if (activeSignature) {
          throw new ConflictException(
            'Usuário já possui uma assinatura ativa para esta PT.',
          );
        }

        const persisted = await this.signaturesService.createWithManager(
          {
            user_id: authenticatedUserId,
            signer_user_id: authenticatedUserId,
            signature_data: dto.signature_data,
            type: dto.type,
            pin: dto.pin,
            company_id: pt.company_id,
            document_id: pt.id,
            document_type: 'PT',
          },
          authenticatedUserId,
          manager,
          authenticatedUserId,
        );
        createdSignatureFiles = [persisted];
        return pt;
      });
    } catch (error) {
      await this.cleanupPtSignatureEvidenceFiles(
        createdSignatureFiles,
        `pt-signature-create-rollback:${id}`,
      );
      throw error;
    }

    return { entityId: id, created: true };
  }

  private async cleanupPtSignatureEvidenceFiles(
    signatures: Array<{
      id: string;
      signature_data_key: string | null;
    }>,
    context: string,
  ): Promise<void> {
    await Promise.all(
      signatures.map(async (signature) => {
        if (!signature.signature_data_key) {
          return;
        }

        await cleanupUploadedFile(
          this.logger,
          `${context}:${signature.id}`,
          signature.signature_data_key,
          (key) =>
            this.documentStorageService.deleteFile(
              this.documentStorageService.referenceForExistingObject(
                key,
                { resourceType: 'signature', resourceId: signature.id },
                'p1-document-storage-deleteFile',
              ),
            ),
        );
      }),
    );
  }

  async remove(id: string): Promise<void> {
    let removedFileKey: string | undefined;
    await this.executePtWorkflowTransition(id, async (pt, manager) => {
      await this.assertPtUnsigned(pt, 'PT assinada não pode ser removida');
      if (pt.pdf_file_key) {
        throw new ConflictException(
          'Somente PTs sem PDF final podem ser removidas. Use os fluxos formais de cancelamento/encerramento para registros já emitidos.',
        );
      }
      // SGS-PT-SM-008: PTs in terminal/active states must not be silently removed
      // even when they lack a PDF — Aprovada/Encerrada represent safety authorizations
      // and Cancelada/Expirada carry audit value.
      const nonRemovableStatuses: string[] = [
        PtStatus.APROVADA,
        PtStatus.ENCERRADA,
        PtStatus.CANCELADA,
        PtStatus.EXPIRADA,
      ];
      if (nonRemovableStatuses.includes(pt.status)) {
        throw new BadRequestException(
          `PT com status '${pt.status}' não pode ser removida. Somente PTs em rascunho ou pendentes sem PDF final podem ser excluídas.`,
        );
      }

      await this.documentGovernanceService.removeFinalDocumentReference({
        companyId: pt.company_id,
        module: 'pt',
        entityId: pt.id,
        trailEventType: FORENSIC_EVENT_TYPES.FINAL_DOCUMENT_REMOVED,
        trailMetadata: {
          removalMode: 'soft_delete',
        },
        removeEntityState: async (transactionManager) => {
          await transactionManager.getRepository(Pt).softDelete(id);
        },
        // O callback ocorre antes do commit quando transactionManager é usado.
        // Apenas capturamos a chave e removemos o objeto após o commit externo.
        cleanupStoredFile: (fileKey) => {
          removedFileKey = fileKey;
          return Promise.resolve();
        },
        transactionManager: manager,
      });

      return pt;
    });

    if (removedFileKey) {
      await cleanupUploadedFile(
        this.logger,
        `pt-remove:${id}`,
        removedFileKey,
        (fileKey) =>
          this.documentStorageService.deleteFile(
            this.documentStorageService.referenceForExistingObject(
              fileKey,
              { resourceType: 'pt', resourceId: id },
              'p1-document-storage-deleteFile',
            ),
          ),
      );
    }
    this.logger.log({ event: 'pt_soft_deleted', ptId: id });
  }

  async count(options?: FindManyOptions<Pt>): Promise<number> {
    // Sempre aplica tenant, obra e soft-delete — impede que alertas/contagens
    // revelem PTs fora do escopo multi-site atual (SGS-PT-SEC-013).
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();
    const raw = options?.where;
    const whereArr: FindOptionsWhere<Pt>[] = Array.isArray(raw)
      ? raw
      : [(raw as FindOptionsWhere<Pt>) ?? {}];
    return this.ptsRepository.count({
      ...options,
      where: whereArr.map((w) => ({
        ...w,
        company_id: companyId,
        ...(!isSuperAdmin && siteScope !== 'all'
          ? { site_id: In(siteIds) }
          : {}),
        deleted_at: IsNull(),
      })),
    });
  }

  async listStoredFiles(filters: WeeklyBundleFilters) {
    const files = await this.documentGovernanceService.listFinalDocuments(
      'pt',
      filters,
    );
    const allowedIds = await this.getAllowedPtIdsForCurrentScope();
    if (!allowedIds) {
      return files;
    }

    return files.filter((file) => allowedIds.has(file.entityId));
  }

  async getWeeklyBundle(filters: WeeklyBundleFilters) {
    const files = await this.listStoredFiles(filters);
    return this.documentBundleService.buildWeeklyPdfBundle(
      'PT',
      filters,
      files.map((file) => ({
        fileKey: file.fileKey,
        resourceType: 'pt',
        resourceId: file.entityId,
        title: file.title,
        originalName: file.originalName,
        date: file.date,
      })),
    );
  }

  async exportExcel(): Promise<Buffer> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();
    this.refreshExpiredStatuses(companyId).catch((err: unknown) =>
      this.logger.warn({
        event: 'pt_expire_refresh_error',
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    const qb = this.ptsRepository
      .createQueryBuilder('pt')
      .select([
        'pt.id',
        'pt.numero',
        'pt.titulo',
        'pt.status',
        'pt.data_hora_inicio',
        'pt.data_hora_fim',
        'pt.created_at',
      ])
      .where('pt.deleted_at IS NULL')
      .orderBy('pt.created_at', 'DESC');
    if (companyId) qb.andWhere('pt.company_id = :companyId', { companyId });
    if (!isSuperAdmin && siteScope !== 'all') {
      qb.andWhere('pt.site_id IN (:...siteIds)', { siteIds });
    }
    return queryToExcelBuffer(qb, 'PTs', (pts) =>
      pts.map((p) => ({
        Número: p.numero,
        Título: p.titulo,
        Status: p.status,
        'Data/Hora Início': formatBrazilDateTime(p.data_hora_inicio),
        'Data/Hora Fim': formatBrazilDateTime(p.data_hora_fim),
        'Criado em': formatBrazilDate(p.created_at),
      })),
    );
  }

  async getAnalyticsOverview(): Promise<{
    totalPts: number;
    aprovadas: number;
    pendentes: number;
    canceladas: number;
    encerradas: number;
    expiradas: number;
  }> {
    const { companyId, siteIds, siteScope, isSuperAdmin } =
      this.getTenantContextOrThrow();
    try {
      await this.refreshExpiredStatuses(companyId);
    } catch (err: unknown) {
      this.logger.warn({
        event: 'pt_expire_refresh_error',
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const baseWhere: FindOptionsWhere<Pt> = {
      company_id: companyId,
      deleted_at: IsNull(),
      ...(!isSuperAdmin && siteScope !== 'all' ? { site_id: In(siteIds) } : {}),
    };

    const countByStatus = (status: PtStatus) =>
      this.ptsRepository.count({
        where: {
          ...baseWhere,
          status,
        },
      });

    const [totalPts, aprovadas, pendentes, canceladas, encerradas, expiradas] =
      await Promise.all([
        this.ptsRepository.count({ where: baseWhere }),
        countByStatus(PtStatus.APROVADA),
        countByStatus(PtStatus.PENDENTE),
        countByStatus(PtStatus.CANCELADA),
        countByStatus(PtStatus.ENCERRADA),
        countByStatus(PtStatus.EXPIRADA),
      ]);

    return {
      totalPts,
      aprovadas,
      pendentes,
      canceladas,
      encerradas,
      expiradas,
    };
  }

  async getApprovalRules() {
    const company = await this.findCurrentCompanyOrFail();
    return this.normalizeApprovalRules(company.pt_approval_rules || undefined);
  }

  async updateApprovalRules(payload: UpdatePtApprovalRulesDto) {
    const { companyId } = this.getTenantContextOrThrow();
    if (!companyId) {
      throw new BadRequestException(
        'Contexto de empresa não identificado para configurar regras da PT.',
      );
    }

    return this.ptsRepository.manager.transaction(async (manager) => {
      const companyRepository = manager.getRepository(Company);
      const company = await companyRepository.findOne({
        where: { id: companyId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!company) {
        throw new NotFoundException(
          'Empresa não encontrada para configurar regras.',
        );
      }

      const merged = this.normalizeApprovalRules({
        ...(company.pt_approval_rules || {}),
        ...payload,
      });
      assertValidPetApprovalRuleSettings(resolvePetLimits(merged));
      company.pt_approval_rules = merged;
      await companyRepository.save(company);
      return merged;
    });
  }

  private async collectSignatureBlockers(
    pt: Pt,
    rules: NonNullable<Company['pt_approval_rules']>,
    reasons: string[],
  ): Promise<number> {
    const executantes = Array.isArray(pt.executantes) ? pt.executantes : [];
    if (rules.requireAtLeastOneExecutante && executantes.length === 0) {
      reasons.push('PT exige ao menos um executante vinculado');
    }
    if (executantes.length === 0) {
      return 0;
    }

    const signatures = await this.signaturesService.findByDocument(pt.id, 'PT');
    const signedIds = new Set(
      signatures
        .map((signature) => signature.user_id)
        .filter((userId): userId is string => Boolean(userId)),
    );
    const pendingExecutantes = executantes.filter(
      (executante) => !signedIds.has(executante.id),
    );
    if (pendingExecutantes.length > 0) {
      const pendingCount = pendingExecutantes.length;
      reasons.push(
        pendingCount === 1
          ? '1 executante sem assinatura'
          : `${pendingCount} executantes sem assinatura`,
      );
    }
    return pendingExecutantes.length;
  }

  private async collectWorkerBlockers(
    pt: Pt,
    rules: NonNullable<Company['pt_approval_rules']>,
    reasons: string[],
  ) {
    const roleMap = this.buildPtWorkerRoleMap(pt);
    const workerIds = Array.from(roleMap.keys());
    const rawWorkerStatuses =
      await this.workerOperationalStatusService.getByUserIds(workerIds);
    const workerStatusesList: WorkerOperationalStatus[] =
      rawWorkerStatuses instanceof Map
        ? Array.from(rawWorkerStatuses.values())
        : Array.isArray(rawWorkerStatuses)
          ? (rawWorkerStatuses as WorkerOperationalStatus[])
          : [];

    const statusMap = new Map<string, WorkerOperationalStatus>();
    let expiredWorkerCount = 0;
    const workerStatuses = workerStatusesList.map((status, index) => {
      const userId = status.user?.id || workerIds[index] || '';
      if (userId) statusMap.set(userId, status);
      const fallback = roleMap.get(userId);
      const nome = status.user?.nome || fallback?.nome || 'Trabalhador';
      const workerReasons: string[] = [];

      if (
        rules.blockWorkerWithExpiredBlockingTraining &&
        status.trainings.expiredBlocking.length > 0
      ) {
        expiredWorkerCount += 1;
        workerReasons.push(
          `${nome}: treinamentos vencidos (${status.trainings.expiredBlocking
            .map((item) => item.nome)
            .join(', ')}).`,
        );
      }

      return {
        userId,
        nome,
        roleLabel: fallback?.roleLabel || 'Executante',
        blocked: workerReasons.length > 0,
        reasons: workerReasons,
      };
    });

    if (expiredWorkerCount > 0) {
      reasons.push(
        expiredWorkerCount === 1
          ? '1 trabalhador com treinamento obrigatório vencido'
          : `${expiredWorkerCount} trabalhadores com treinamento obrigatório vencido`,
      );
    }

    return { workerStatuses, statusMap };
  }

  private collectNr33Blockers(
    pt: Pt,
    rules: NonNullable<Company['pt_approval_rules']>,
    reasons: string[],
    warnings: string[],
  ): void {
    if (!pt.espaco_confinado) {
      return;
    }
    const atmosphericReadings = Array.isArray(pt.medicoes_atmosfericas)
      ? pt.medicoes_atmosfericas
      : [];
    const hasWatch = Boolean(
      pt.vigia_user_id || String(pt.vigia_nome ?? '').trim() || pt.vigia?.id,
    );
    const hasRescuePlan = Boolean(
      String(pt.plano_resgate ?? '').trim() &&
      String(pt.contato_emergencia ?? '').trim(),
    );

    if (atmosphericReadings.length === 0) {
      if (rules.blockConfinedSpaceWithoutAtmosphericReadings) {
        reasons.push(
          'espaço confinado sem leitura atmosférica registrada (NR-33)',
        );
      } else {
        warnings.push(
          'Espaço confinado sem medição atmosférica registrada (NR-33). Registre a leitura inicial antes da entrada.',
        );
      }
    }
    if (rules.blockConfinedSpaceWithoutWatch && !hasWatch) {
      reasons.push('espaço confinado sem vigia designado (NR-33)');
    }
    if (rules.blockConfinedSpaceWithoutRescuePlan && !hasRescuePlan) {
      reasons.push(
        'espaço confinado sem plano de resgate e contato de emergência (NR-33)',
      );
    }
  }

  private collectBeforeEvidenceBlockers(
    pt: Pt,
    rules: NonNullable<Company['pt_approval_rules']>,
    reasons: string[],
    warnings: string[],
  ): void {
    const beforeEvidenceCount = Array.isArray(pt.fotos_evidencia)
      ? pt.fotos_evidencia.filter((photo) => photo?.fase === 'antes').length
      : 0;
    if (beforeEvidenceCount > 0) {
      return;
    }
    if (rules.blockWithoutBeforeEvidence) {
      reasons.push(
        'sem evidência fotográfica da condição inicial (fase "antes")',
      );
      return;
    }
    warnings.push(
      'Nenhuma foto "antes da atividade" anexada como evidência da área.',
    );
  }

  private async computePtApprovalReadiness(
    pt: Pt,
    companyId: string,
    manager?: EntityManager,
    options: { checkValidityWindow?: boolean } = {},
  ) {
    const reasons: string[] = [];
    const warnings: string[] = [];
    const rules = await this.getApprovalRulesForCompany(companyId, manager);
    const now = new Date();

    if (
      options.checkValidityWindow &&
      pt.data_hora_fim &&
      new Date(pt.data_hora_fim) <= now
    ) {
      reasons.push(
        'PT com janela de validade encerrada não pode ser aprovada. Emita uma nova PT.',
      );
    }

    const checklistSummary = evaluatePtChecklistReadiness(pt);
    reasons.push(...checklistSummary.blockers);

    if (
      rules.blockCriticalRiskWithoutEvidence &&
      pt.residual_risk === 'CRITICAL' &&
      !pt.control_evidence
    ) {
      reasons.push('risco residual crítico sem evidência de controle');
    }

    const { workerStatuses, statusMap } = await this.collectWorkerBlockers(
      pt,
      rules,
      reasons,
    );
    const pendingSignatures = pt.espaco_confinado
      ? await this.collectPetApprovalReadinessBlockers({
          pt,
          companyId,
          rules,
          statusMap,
          now,
          reasons,
          manager,
        })
      : await this.collectOrdinaryPtBlockers(pt, rules, reasons, warnings);

    this.collectBeforeEvidenceBlockers(pt, rules, reasons, warnings);

    return {
      readyForRelease: reasons.length === 0,
      reasons,
      warnings,
      rules,
      unansweredChecklistItems: checklistSummary.unansweredChecklistItems,
      adverseChecklistItems: checklistSummary.adverseChecklistItems,
      hasRapidRiskBlocker: checklistSummary.hasRapidRiskBlocker,
      pendingSignatures,
      workerStatuses,
    };
  }

  private async collectOrdinaryPtBlockers(
    pt: Pt,
    rules: NonNullable<Company['pt_approval_rules']>,
    reasons: string[],
    warnings: string[],
  ): Promise<number> {
    const pendingSignatures = await this.collectSignatureBlockers(
      pt,
      rules,
      reasons,
    );
    this.collectNr33Blockers(pt, rules, reasons, warnings);
    return pendingSignatures;
  }

  private async collectPetApprovalReadinessBlockers(params: {
    pt: Pt;
    companyId: string;
    rules: NonNullable<Company['pt_approval_rules']>;
    statusMap: Map<string, WorkerOperationalStatus>;
    now: Date;
    reasons: string[];
    manager?: EntityManager;
  }): Promise<number> {
    const { pt, companyId, rules, statusMap, now, reasons, manager } = params;
    const limits = resolvePetLimits(rules);
    await this.ensurePtAprLoadedForPet(pt, companyId, manager);
    collectPetIdentificationAndWindowBlockers(pt, limits, reasons);

    const signatures = await this.signaturesService.findByDocument(pt.id, 'PT');
    const signedIds = new Set(
      signatures
        .map((s) => s.user_id)
        .filter((uid): uid is string => Boolean(uid)),
    );
    const pendingSignatures = collectPetPeopleAndSignatureBlockers(
      pt,
      signedIds,
      reasons,
    );

    const supervisorIds = new Set(
      (pt.supervisores_entrada ?? []).map((u) => u.id),
    );
    collectPetAtmosphericBlockers(pt, limits, supervisorIds, now, reasons);

    const petPeopleIds = [
      ...(pt.supervisores_entrada ?? []).map((u) => u.id),
      ...(pt.vigias ?? []).map((u) => u.id),
      ...(pt.executantes ?? []).map((u) => u.id),
    ];
    const trainingsByUser = await this.loadNr33TrainingsByUser(
      petPeopleIds,
      companyId,
      manager,
    );
    collectPetHealthAndTrainingBlockers({
      pt,
      petPeopleIds,
      statusMap,
      trainingsByUser,
      now,
      reasons,
    });

    return pendingSignatures;
  }

  private async assertCanApprove(
    pt: Pt,
    companyId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const snapshot = await this.computePtApprovalReadiness(
      pt,
      companyId,
      manager,
    );

    if (snapshot.reasons.length > 0) {
      throw new BadRequestException({
        error: 'PT_APPROVAL_BLOCKED',
        message: 'A PT não pode ser aprovada. Corrija as pendências listadas.',
        details: {
          reasons: snapshot.reasons,
        },
      });
    }
  }

  private normalizeApprovalRules(
    rules?: Partial<Company['pt_approval_rules']>,
  ): NonNullable<Company['pt_approval_rules']> {
    const limits = resolvePetLimits(rules);
    return {
      blockCriticalRiskWithoutEvidence:
        rules?.blockCriticalRiskWithoutEvidence ??
        this.defaultApprovalRules.blockCriticalRiskWithoutEvidence,
      // Regra descontinuada para PT comum; em PET o ASO "apto" é sempre exigido.
      blockWorkerWithoutValidMedicalExam: false,
      blockWorkerWithExpiredBlockingTraining:
        rules?.blockWorkerWithExpiredBlockingTraining ??
        this.defaultApprovalRules.blockWorkerWithExpiredBlockingTraining,
      requireAtLeastOneExecutante:
        rules?.requireAtLeastOneExecutante ??
        this.defaultApprovalRules.requireAtLeastOneExecutante,
      blockConfinedSpaceWithoutAtmosphericReadings:
        rules?.blockConfinedSpaceWithoutAtmosphericReadings ??
        this.defaultApprovalRules.blockConfinedSpaceWithoutAtmosphericReadings,
      blockConfinedSpaceWithoutWatch:
        rules?.blockConfinedSpaceWithoutWatch ??
        this.defaultApprovalRules.blockConfinedSpaceWithoutWatch,
      blockConfinedSpaceWithoutRescuePlan:
        rules?.blockConfinedSpaceWithoutRescuePlan ??
        this.defaultApprovalRules.blockConfinedSpaceWithoutRescuePlan,
      blockWithoutBeforeEvidence:
        rules?.blockWithoutBeforeEvidence ??
        this.defaultApprovalRules.blockWithoutBeforeEvidence,
      petJornadaHoras: limits.jornadaHoras,
      petValidadeMedicaoInicialMinutos: limits.validadeMedicaoInicialMinutos,
      petO2MinPercent: limits.o2MinPercent,
      petO2MaxPercent: limits.o2MaxPercent,
      petMaxLelPercent: limits.maxLelPercent,
      petMaxCoPpm: limits.maxCoPpm,
      petMaxH2sPpm: limits.maxH2sPpm,
    };
  }

  private async findCurrentCompanyOrFail(): Promise<Company> {
    const { companyId } = this.getTenantContextOrThrow();
    if (!companyId) {
      throw new BadRequestException(
        'Contexto de empresa não identificado para configurar regras da PT.',
      );
    }
    const company = await this.companiesRepository.findOne({
      where: { id: companyId },
    });
    if (!company) {
      throw new NotFoundException(
        'Empresa não encontrada para configurar regras.',
      );
    }
    return company;
  }

  private async getApprovalRulesForCompany(
    companyId: string,
    manager?: EntityManager,
  ) {
    const repository =
      manager?.getRepository(Company) ?? this.companiesRepository;
    const company = await repository.findOne({
      where: { id: companyId },
      select: { id: true, pt_approval_rules: true },
      ...(manager ? { lock: { mode: 'pessimistic_read' as const } } : {}),
    });
    return this.normalizeApprovalRules(company?.pt_approval_rules || undefined);
  }

  private buildPtWorkerRoleMap(
    pt: Pt,
  ): Map<string, { roleLabel: string; nome: string }> {
    const roleMap = new Map<string, { roleLabel: string; nome: string }>();
    if (pt.responsavel_id) {
      roleMap.set(pt.responsavel_id, {
        roleLabel: 'Responsável',
        nome: pt.responsavel?.nome || 'Responsável',
      });
    }
    const groups: Array<{
      list?: DocumentUser[];
      label: string;
    }> = [
      { list: pt.supervisores_entrada, label: 'Supervisor de entrada' },
      { list: pt.vigias, label: 'Vigia' },
      { list: pt.executantes, label: 'Executante' },
    ];
    for (const group of groups) {
      for (const person of group.list || []) {
        if (person?.id && !roleMap.has(person.id)) {
          roleMap.set(person.id, {
            roleLabel: group.label,
            nome: person.nome || group.label,
          });
        }
      }
    }
    return roleMap;
  }

  private async loadPtJunctionUsers(
    manager: EntityManager,
    tableName: 'pt_executantes' | 'pt_supervisores_entrada' | 'pt_vigias',
    ptId: string,
  ): Promise<DocumentUser[]> {
    const rows: unknown = await manager.query(
      `SELECT e."user_id", u."nome", u."funcao", u."deleted_at"
         FROM "${tableName}" e
         JOIN "users" u ON u."id" = e."user_id"
        WHERE e."pt_id" = $1`,
      [ptId],
    );
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row: unknown) =>
      isRecord(row) && typeof row.user_id === 'string'
        ? [
            {
              id: row.user_id,
              nome: row.nome,
              funcao: row.funcao,
              deletedAt: row.deleted_at,
            } as DocumentUser,
          ]
        : [],
    );
  }

  private async loadPtProrrogacoesLocked(
    manager: EntityManager,
    ptId: string,
  ): Promise<PtProrrogacao[]> {
    const rows: unknown = await manager.query(
      `SELECT * FROM "pt_prorrogacoes" WHERE "pt_id" = $1 ORDER BY "created_at" ASC`,
      [ptId],
    );
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row: unknown) =>
      isRecord(row) && 'nova_data_hora_fim' in row
        ? [
            manager
              .getRepository(PtProrrogacao)
              .create(row as Partial<PtProrrogacao>),
          ]
        : [],
    );
  }

  private async loadPtAcessos(
    manager: EntityManager,
    ptId: string,
    companyId: string,
  ): Promise<PtAccess[]> {
    const accessRepo = manager.getRepository(PtAccess);
    const found = await accessRepo.find({
      where: { pt_id: ptId, company_id: companyId },
      relations: ['executante', 'registrado_por'],
      order: { registrado_em: 'ASC', id: 'ASC' },
    });
    return sortPetAccessesChronologically(found);
  }

  private async getAllowedPtSignerIds(
    ptId: string,
    manager: EntityManager,
  ): Promise<Set<string>> {
    const tables = [
      'pt_executantes',
      'pt_supervisores_entrada',
      'pt_vigias',
    ] as const;
    const queries = await Promise.all(
      tables.map((table) =>
        manager.query(`SELECT "user_id" FROM "${table}" WHERE "pt_id" = $1`, [
          ptId,
        ]),
      ),
    );
    const allowed = new Set<string>();
    for (const rows of queries) {
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (isRecord(row) && typeof row.user_id === 'string') {
          allowed.add(row.user_id);
        }
      }
    }
    return allowed;
  }

  private async resolveActorDisplayName(
    companyId: string,
    userId?: string,
    fallbackName?: string,
    manager?: EntityManager,
  ): Promise<{ id: string | null; nome: string }> {
    if (!userId) {
      return { id: null, nome: fallbackName?.trim() || 'Usuário autenticado' };
    }
    const userRepo = (manager ?? this.ptsRepository.manager).getRepository(
      User,
    );
    const user =
      typeof userRepo?.findOne === 'function'
        ? await userRepo.findOne({
            where: { id: userId, company_id: companyId },
            select: { id: true, nome: true },
          })
        : null;
    const nome =
      typeof user?.nome === 'string' && user.nome.trim()
        ? user.nome.trim()
        : fallbackName?.trim() || 'Usuário autenticado';
    return { id: userId, nome };
  }

  private async mergeAtmosphericReadingsForWrite(params: {
    incoming: PtAtmosphericReadingDto[];
    existing: PtAtmosphericReading[];
    isPet: boolean;
    companyId: string;
    actorUserId?: string;
    manager?: EntityManager;
  }): Promise<PtAtmosphericReadingDto[]> {
    const existingById = new Map(params.existing.map((r) => [r.id, r]));
    if (params.isPet) {
      const incomingIds = new Set(
        params.incoming.map((r) => r.id).filter(Boolean),
      );
      for (const persisted of params.existing) {
        if (!incomingIds.has(persisted.id)) {
          throw new BadRequestException(
            'Medições atmosféricas registradas em PET não podem ser removidas (somente acréscimo).',
          );
        }
      }
    }

    const now = new Date();
    const actor = await this.resolveActorDisplayName(
      params.companyId,
      params.actorUserId,
      undefined,
      params.manager,
    );
    const result: PtAtmosphericReadingDto[] = [];
    for (const item of params.incoming) {
      const persisted = item.id ? existingById.get(item.id) : undefined;
      if (persisted) {
        result.push({
          ...persisted,
          calibracao_valida_ate: persisted.calibracao_valida_ate ?? undefined,
          medido_por_id: persisted.medido_por_id ?? undefined,
          registrado_em: persisted.registrado_em ?? undefined,
        });
        continue;
      }
      const stamped = this.stampNewAtmosphericReading({
        item,
        isPet: params.isPet,
        actor,
        now,
      });
      result.push({
        ...stamped,
        calibracao_valida_ate: stamped.calibracao_valida_ate ?? undefined,
        medido_por_id: stamped.medido_por_id ?? undefined,
        registrado_em: stamped.registrado_em ?? undefined,
      });
    }
    return result;
  }

  private stampNewAtmosphericReading(params: {
    item: PtAtmosphericReadingDto;
    isPet: boolean;
    actor: { id: string | null; nome: string };
    now: Date;
    forcedTipo?: 'inicial' | 'durante';
  }): PtAtmosphericReading {
    const { item, isPet, actor, now, forcedTipo } = params;
    const tipo = forcedTipo ?? item.tipo;
    if (isPet) {
      if (tipo !== 'inicial' && tipo !== 'durante') {
        throw new BadRequestException(
          'Informe o tipo da leitura atmosférica ("inicial" ou "durante").',
        );
      }
      if (!isCalibrationValidOnReadingDate(item.calibracao_valida_ate, now)) {
        throw new BadRequestException(
          'A calibração do instrumento deve estar válida na data da leitura atmosférica.',
        );
      }
    }
    return {
      id: item.id?.trim() || randomUUID(),
      ...(tipo ? { tipo } : {}),
      hora: item.hora,
      oxigenio: item.oxigenio,
      inflamaveis_lel: item.inflamaveis_lel,
      co: item.co,
      h2s: item.h2s,
      instrumento: item.instrumento,
      ...(item.calibracao_valida_ate
        ? { calibracao_valida_ate: item.calibracao_valida_ate }
        : {}),
      medido_por_id: actor.id,
      registrado_em: now.toISOString(),
      responsavel: isPet ? actor.nome : item.responsavel?.trim() || actor.nome,
    };
  }

  private async validateAndPreparePetCreateFields(params: {
    rest: Omit<
      CreatePtDto,
      'executantes' | 'supervisores_entrada' | 'vigias' | 'status'
    >;
    executantes?: string[];
    vigias?: string[];
    companyRules: NonNullable<Company['pt_approval_rules']>;
    companyId: string;
    actorUserId?: string;
  }): Promise<void> {
    const petLimits = resolvePetLimits(params.companyRules);
    const isPet = Boolean(params.rest.espaco_confinado);
    validatePetWriteFieldsOrThrow({
      espacoConfinado: isPet,
      identificacao: params.rest.identificacao_espaco_confinado,
      objetivo: params.rest.objetivo_entrada,
      vigiaNome: params.rest.vigia_nome,
      executantes: params.executantes,
      vigias: params.vigias,
      dataHoraInicio: params.rest.data_hora_inicio,
      dataHoraFim: params.rest.data_hora_fim,
      jornadaHoras: petLimits.jornadaHoras,
    });
    if (params.rest.medicoes_atmosfericas) {
      params.rest.medicoes_atmosfericas =
        await this.mergeAtmosphericReadingsForWrite({
          incoming: params.rest.medicoes_atmosfericas,
          existing: [],
          isPet,
          companyId: params.companyId,
          actorUserId: params.actorUserId,
        });
    }
  }

  private async validateAndPreparePetUpdateFields(params: {
    pt: Pt;
    rest: Partial<
      Omit<
        UpdatePtDto,
        'executantes' | 'supervisores_entrada' | 'vigias' | 'status'
      >
    >;
    executantes?: string[];
    vigias?: string[];
    companyId: string;
    actorUserId?: string;
    manager: EntityManager;
  }): Promise<void> {
    const { pt, rest } = params;
    const isPet =
      rest.espaco_confinado !== undefined
        ? Boolean(rest.espaco_confinado)
        : Boolean(pt.espaco_confinado);
    const rules = await this.getApprovalRulesForCompany(
      params.companyId,
      params.manager,
    );
    const petLimits = resolvePetLimits(rules);
    const effectiveExecutantes =
      params.executantes ??
      (Array.isArray(pt.executantes) ? pt.executantes.map((u) => u.id) : []);
    const effectiveVigias =
      params.vigias ??
      (Array.isArray(pt.vigias) ? pt.vigias.map((u) => u.id) : []);
    validatePetWriteFieldsOrThrow({
      espacoConfinado: isPet,
      identificacao:
        rest.identificacao_espaco_confinado ??
        pt.identificacao_espaco_confinado,
      objetivo: rest.objetivo_entrada ?? pt.objetivo_entrada,
      vigiaNome: rest.vigia_nome ?? pt.vigia_nome,
      executantes: effectiveExecutantes,
      vigias: effectiveVigias,
      dataHoraInicio: rest.data_hora_inicio ?? pt.data_hora_inicio,
      dataHoraFim: rest.data_hora_fim ?? pt.data_hora_fim,
      jornadaHoras: petLimits.jornadaHoras,
    });
    if (rest.medicoes_atmosfericas !== undefined) {
      rest.medicoes_atmosfericas = await this.mergeAtmosphericReadingsForWrite({
        incoming: rest.medicoes_atmosfericas,
        existing: pt.medicoes_atmosfericas ?? [],
        isPet,
        companyId: params.companyId,
        actorUserId: params.actorUserId,
        manager: params.manager,
      });
    }
  }

  private async prepareAppendedAtmosphericReading(
    pt: Pt,
    reading: PtAtmosphericReadingDto,
    userId: string | undefined,
    permissions: string[] | undefined,
    manager: EntityManager,
  ): Promise<PtAtmosphericReading> {
    if (!pt.espaco_confinado) {
      if (
        !Array.isArray(permissions) ||
        !permissions.includes('can_manage_pt')
      ) {
        throw new ForbiddenException(
          'Permissão insuficiente para registrar medição atmosférica nesta PT.',
        );
      }
      return {
        ...reading,
        id: reading.id?.trim() || randomUUID(),
        responsavel: reading.responsavel?.trim() || 'Não informado',
      };
    }

    const tipo = this.assertPetAppendedReadingAccess(pt, reading.tipo, userId);
    const actor = await this.resolveActorDisplayName(
      pt.company_id,
      userId,
      undefined,
      manager,
    );
    return this.stampNewAtmosphericReading({
      item: reading,
      isPet: true,
      actor,
      now: new Date(),
      forcedTipo: tipo,
    });
  }

  private assertPetAppendedReadingAccess(
    pt: Pt,
    rawTipo: PtAtmosphericReadingDto['tipo'],
    userId: string | undefined,
  ): 'inicial' | 'durante' {
    if (!userId) {
      throw new ForbiddenException(
        'Usuário autenticado obrigatório para registrar medição atmosférica em PET.',
      );
    }
    if (rawTipo !== 'inicial' && rawTipo !== 'durante') {
      throw new BadRequestException(
        'Informe o tipo da leitura atmosférica ("inicial" ou "durante").',
      );
    }
    const supervisorIds = new Set(
      (pt.supervisores_entrada ?? []).map((u) => u.id),
    );
    if (rawTipo === 'inicial') {
      if ((pt.status as PtStatus) !== PtStatus.PENDENTE) {
        throw new BadRequestException(
          'Medição inicial só pode ser registrada enquanto a PET está Pendente; para leituras após aprovação use "durante".',
        );
      }
      if (!supervisorIds.has(userId)) {
        throw new ForbiddenException(
          'Apenas um supervisor de entrada listado nesta PET pode registrar a medição inicial.',
        );
      }
      return 'inicial';
    }
    if ((pt.status as PtStatus) !== PtStatus.APROVADA) {
      throw new BadRequestException(
        'Medições durante o trabalho só podem ser registradas com a PET Aprovada.',
      );
    }
    const vigiaIds = new Set((pt.vigias ?? []).map((u) => u.id));
    if (!supervisorIds.has(userId) && !vigiaIds.has(userId)) {
      throw new ForbiddenException(
        'Apenas um supervisor de entrada ou vigia listado nesta PET pode registrar medições durante o trabalho.',
      );
    }
    return 'durante';
  }

  private assertPetClosableByActorAndReason(
    pt: Pt,
    actorUserId: string,
    closure: FinalizePtDto,
  ): void {
    if (!pt.espaco_confinado) {
      return;
    }
    const supervisorIds = new Set(
      (pt.supervisores_entrada ?? []).map((u) => u.id),
    );
    if (!supervisorIds.has(actorUserId)) {
      throw new ForbiddenException(
        'Apenas um supervisor de entrada listado nesta PET pode encerrá-la.',
      );
    }
    if (!closure.motivo_encerramento) {
      throw new BadRequestException(
        'O encerramento da PET exige o motivo previsto na NR-33.',
      );
    }
  }

  private assertPtExtendableByActor(pt: Pt, actorUserId: string): Set<string> {
    if (!pt.espaco_confinado) {
      throw new BadRequestException(
        'Somente PETs (Espaço Confinado) podem ser prorrogadas por este fluxo.',
      );
    }
    if ((pt.status as PtStatus) !== PtStatus.APROVADA) {
      throw new BadRequestException(
        'Somente PETs com status Aprovada podem ser prorrogadas.',
      );
    }
    if (pt.data_hora_fim && new Date(pt.data_hora_fim) <= new Date()) {
      throw new BadRequestException(
        'PET com validade expirada não pode ser prorrogada. Encerre a PET com um motivo.',
      );
    }
    const supervisorIds = new Set(
      (pt.supervisores_entrada ?? []).map((u) => u.id),
    );
    if (!supervisorIds.has(actorUserId)) {
      throw new ForbiddenException(
        'Apenas um supervisor de entrada listado nesta PET pode prorrogá-la.',
      );
    }
    return supervisorIds;
  }

  private assertExtensionConditionsConfirmed(dto: ExtendPtDto): void {
    const requiredBooleans: Array<[boolean, string]> = [
      [dto.mesmas_atividades_e_riscos, 'mesmas atividades e riscos (alínea a)'],
      [
        dto.mesmos_trabalhadores_vigias_supervisores,
        'mesmos trabalhadores autorizados, vigias e supervisores (alínea c)',
      ],
      [
        dto.monitoramento_continuo_atmosfera,
        'monitoramento contínuo da atmosfera (alínea e)',
      ],
      [
        dto.presenca_continua_vigia,
        'presença contínua do vigia junto à entrada (alínea f)',
      ],
      [
        dto.medidas_prevencao_reavaliadas,
        'medidas de prevenção reavaliadas (alínea g)',
      ],
    ];
    for (const [checked, label] of requiredBooleans) {
      if (!checked) {
        throw new BadRequestException(
          `A prorrogação exige confirmação de: ${label}.`,
        );
      }
    }
    if (!dto.intervalos_parada_retomada?.trim()) {
      throw new BadRequestException(
        'Informe os intervalos de parada e retomada de todas as equipes (alínea b).',
      );
    }
    if (!dto.continuidade_e_substituicoes?.trim()) {
      throw new BadRequestException(
        'Informe a continuidade da atividade e substituições da equipe (alínea d).',
      );
    }
  }

  private async resolveExtensionAtmosphericReading(params: {
    pt: Pt;
    dto: ExtendPtDto;
    limits: PetEffectiveLimits;
    actorUserId: string;
    supervisorIds: Set<string>;
    now: Date;
    manager: EntityManager;
  }): Promise<string> {
    const { pt, dto, limits, actorUserId, supervisorIds, now, manager } =
      params;
    const readings = pt.medicoes_atmosfericas ?? [];

    if (dto.nova_leitura) {
      const actor = await this.resolveActorDisplayName(
        pt.company_id,
        actorUserId,
        undefined,
        manager,
      );
      const stamped = this.stampNewAtmosphericReading({
        item: dto.nova_leitura,
        isPet: true,
        actor,
        now,
        forcedTipo: 'durante',
      });
      const violations = getAtmosphericReadingViolations(stamped, limits);
      if (violations.length > 0) {
        throw new BadRequestException(
          `Prorrogação recusada: medição atmosférica fora dos limites NR-33 (${violations.join('; ')}).`,
        );
      }
      pt.medicoes_atmosfericas = [...readings, stamped];
      return stamped.id;
    }

    return this.validateExistingReadingForExtension({
      pt,
      leituraId: dto.leitura_id,
      limits,
      supervisorIds,
      now,
    });
  }

  private validateExistingReadingForExtension(params: {
    pt: Pt;
    leituraId?: string;
    limits: PetEffectiveLimits;
    supervisorIds: Set<string>;
    now: Date;
  }): string {
    const { pt, leituraId, limits, supervisorIds, now } = params;
    if (!leituraId) {
      throw new BadRequestException(
        'A prorrogação da PET exige uma nova leitura atmosférica dentro dos limites no momento da prorrogação.',
      );
    }
    const readings = pt.medicoes_atmosfericas ?? [];
    const latest = findLatestAtmosphericReading(readings);
    const target = readings.find((r) => r.id === leituraId);
    if (!target || latest?.id !== target.id) {
      throw new BadRequestException(
        'Informe a medição atmosférica mais recente registrada para a prorrogação.',
      );
    }
    const alreadyUsed = (pt.prorrogacoes ?? []).some(
      (p) => p.leitura_id === target.id,
    );
    if (alreadyUsed || target.tipo === 'inicial') {
      throw new BadRequestException(
        'A prorrogação exige uma nova leitura atmosférica realizada após a aprovação e ainda não utilizada.',
      );
    }
    this.assertReadingEligibleForExtension({
      pt,
      target,
      limits,
      supervisorIds,
      now,
    });
    return target.id;
  }

  private assertReadingEligibleForExtension(params: {
    pt: Pt;
    target: PtAtmosphericReading;
    limits: PetEffectiveLimits;
    supervisorIds: Set<string>;
    now: Date;
  }): void {
    const { pt, target, limits, supervisorIds, now } = params;
    const recordedAt = target.registrado_em
      ? new Date(target.registrado_em)
      : null;
    const approvedAt = pt.aprovado_em ? new Date(pt.aprovado_em) : null;
    if (
      !recordedAt ||
      Number.isNaN(recordedAt.getTime()) ||
      (approvedAt && recordedAt.getTime() < approvedAt.getTime())
    ) {
      throw new BadRequestException(
        'A medição informada deve ter sido registrada após a aprovação da PET.',
      );
    }
    const allowedMeasurers = new Set([
      ...supervisorIds,
      ...(pt.vigias ?? []).map((u) => u.id),
    ]);
    if (!target.medido_por_id || !allowedMeasurers.has(target.medido_por_id)) {
      throw new BadRequestException(
        'A medição para prorrogação deve ser registrada por supervisor de entrada ou vigia da PET.',
      );
    }
    if (
      !isCalibrationValidOnReadingDate(target.calibracao_valida_ate, recordedAt)
    ) {
      throw new BadRequestException(
        'A calibração do instrumento da medição de prorrogação está vencida ou ausente.',
      );
    }
    const ageMs = now.getTime() - recordedAt.getTime();
    if (ageMs < 0 || ageMs > limits.validadeMedicaoInicialMinutos * 60_000) {
      throw new BadRequestException(
        'Registre uma leitura atmosférica atual no momento da prorrogação.',
      );
    }
    const violations = getAtmosphericReadingViolations(target, limits);
    if (violations.length > 0) {
      throw new BadRequestException(
        `Prorrogação recusada: medição atmosférica fora dos limites NR-33 (${violations.join('; ')}).`,
      );
    }
  }

  private async assertPetTeamQualifiedForExtension(params: {
    pt: Pt;
    companyId: string;
    targetEnd: Date;
    now: Date;
    manager: EntityManager;
  }): Promise<void> {
    const { pt, companyId, targetEnd, now, manager } = params;
    const petPeopleIds = Array.from(
      new Set(
        [
          ...(pt.supervisores_entrada ?? []).map((u) => u.id),
          ...(pt.vigias ?? []).map((u) => u.id),
          ...(pt.executantes ?? []).map((u) => u.id),
        ].filter(Boolean),
      ),
    );
    if (petPeopleIds.length === 0) {
      return;
    }

    const rawStatuses =
      await this.workerOperationalStatusService.getByUserIds(petPeopleIds);
    const statusList: WorkerOperationalStatus[] =
      rawStatuses instanceof Map
        ? Array.from(rawStatuses.values())
        : Array.isArray(rawStatuses)
          ? rawStatuses
          : [];
    const statusMap = new Map<string, WorkerOperationalStatus>();
    for (const status of statusList) {
      if (status.user?.id) {
        statusMap.set(status.user.id, status);
      }
    }

    const trainingsByUser = await this.loadNr33TrainingsByUser(
      petPeopleIds,
      companyId,
      manager,
    );
    const reasons: string[] = [];
    collectPetHealthAndTrainingBlockers({
      pt: { ...pt, data_hora_fim: targetEnd },
      petPeopleIds,
      statusMap,
      trainingsByUser,
      now,
      reasons,
    });
    if (reasons.length > 0) {
      throw new BadRequestException({
        error: 'PT_EXTENSION_BLOCKED',
        message: `Prorrogação recusada: ${reasons.join('; ')}.`,
        details: { reasons },
      });
    }
  }

  private async ensurePtAprLoadedForPet(
    pt: Pt,
    companyId: string,
    manager?: EntityManager,
  ): Promise<void> {
    if (!pt.apr_id || (pt.apr?.risk_items && pt.apr?.risks)) {
      return;
    }
    const aprRepo = (manager ?? this.ptsRepository.manager).getRepository(Apr);
    if (typeof aprRepo?.findOne !== 'function') {
      return;
    }
    const apr = await aprRepo.findOne({
      where: { id: pt.apr_id, company_id: companyId },
      relations: ['risk_items', 'risks'],
    });
    if (apr) {
      pt.apr = apr;
    }
  }

  private async loadNr33TrainingsByUser(
    userIds: string[],
    companyId: string,
    manager?: EntityManager,
  ): Promise<Map<string, Training[]>> {
    const map = new Map<string, Training[]>();
    const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
    if (uniqueIds.length === 0) return map;

    const trainingRepo = (manager ?? this.ptsRepository.manager).getRepository(
      Training,
    );
    if (typeof trainingRepo?.find !== 'function') {
      return map;
    }
    const trainings = await trainingRepo.find({
      where: {
        user_id: In(uniqueIds),
        company_id: companyId,
      },
      order: { data_vencimento: 'DESC' },
    });
    for (const training of trainings) {
      const bucket = map.get(training.user_id) ?? [];
      bucket.push(training);
      map.set(training.user_id, bucket);
    }
    return map;
  }

  private async logAudit(params: {
    action: AuditAction;
    entityId: string;
    before?: unknown;
    after?: unknown;
    fallbackUserId?: string;
    manager?: EntityManager;
  }) {
    const userId =
      RequestContext.getUserId() || params.fallbackUserId || 'system';
    const companyId = this.getTenantContextOrThrow().companyId;
    await this.auditService.log(
      {
        userId,
        action: params.action,
        entity: 'PT',
        entityId: params.entityId,
        changes: documentChanges(Pt, params.before, params.after),
        ip: (RequestContext.get('ip') as string) || 'unknown',
        userAgent: RequestContext.get('userAgent') || 'unknown',
        companyId,
      },
      params.manager ? { manager: params.manager } : undefined,
    );
  }
}
