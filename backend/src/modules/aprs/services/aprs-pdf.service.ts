import {
  BadRequestException,
  forwardRef,
  GoneException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import QRCode from 'qrcode';
import { FindOptionsWhere, In, Repository } from 'typeorm';
import { cleanupUploadedFile } from '../../../shared/storage/storage-compensation.util';
import { DocumentStorageService } from '../../../shared/services/document-storage.service';
import { PdfService } from '../../../shared/services/pdf.service';
import { INSTITUTIONAL_PDF_CSS } from '../../../shared/services/pdf-institutional-template';
import { TenantService } from '../../../shared/tenant/tenant.service';
import { resolveSiteAccessScopeFromTenantService } from '../../../shared/tenant/site-access-scope.util';
import { DocumentGovernanceService } from '../../document-registry/document-governance.service';
import { SignaturesService } from '../../signatures/signatures.service';
import type { Signature } from '../../signatures/entities/signature.entity';
import { PublicValidationGrantService } from '../../../shared/services/public-validation-grant.service';
import { AprWorkflowLockService } from './apr-workflow-lock.service';
import { AprLog } from '../entities/apr-log.entity';
import { AprRiskEvidence } from '../entities/apr-risk-evidence.entity';
import { Apr, AprStatus } from '../entities/apr.entity';
import { AprApprovalStepStatus } from '../entities/apr-approval-step.entity';
import {
  GovernedPdfAccessAvailability,
  GovernedPdfAccessResponseDto,
} from '../../../shared/dto/governed-pdf-access-response.dto';

const APR_PDF_LOG_ACTIONS = {
  PDF_ATTACHED: 'APR_PDF_ANEXADO',
  PDF_GENERATED: 'APR_PDF_GERADO',
} as const;

const APR_PUBLIC_VALIDATION_PORTAL = 'apr_public_validation';
const MAX_APR_LOGO_BYTES = 2 * 1024 * 1024;

type AprPdfLogAction =
  (typeof APR_PDF_LOG_ACTIONS)[keyof typeof APR_PDF_LOG_ACTIONS];

export type AprPdfAccessAvailability = GovernedPdfAccessAvailability;
type AprPdfAccessResponse = GovernedPdfAccessResponseDto;
type AprPdfAuthenticityMetadata = {
  verificationCode?: string | null;
  generatedAt?: Date | null;
  hashLabel?: string | null;
};

@Injectable()
export class AprsPdfService {
  private readonly logger = new Logger(AprsPdfService.name);

  constructor(
    @InjectRepository(Apr)
    private readonly aprsRepository: Repository<Apr>,
    @InjectRepository(AprLog)
    private readonly aprLogsRepository: Repository<AprLog>,
    private readonly tenantService: TenantService,
    private readonly documentStorageService: DocumentStorageService,
    private readonly pdfService: PdfService,
    private readonly documentGovernanceService: DocumentGovernanceService,
    @Inject(forwardRef(() => SignaturesService))
    private readonly signaturesService: SignaturesService,
    private readonly publicValidationGrantService: PublicValidationGrantService,
    private readonly workflowLock: AprWorkflowLockService,
  ) {}

  private ensureAprStatus(status: string): AprStatus {
    const knownStatuses = Object.values(AprStatus);
    if (knownStatuses.includes(status as AprStatus)) {
      return status as AprStatus;
    }

    throw new BadRequestException(`Status de APR inválido: ${status}`);
  }

  private assertAprDocumentMutable(apr: Pick<Apr, 'pdf_file_key'>) {
    if (apr.pdf_file_key) {
      throw new BadRequestException(
        'APR assinada anexada. Edição bloqueada. Crie uma nova versão para alterar.',
      );
    }
  }

  private async assertAprReadyForFinalPdf(
    apr: Pick<
      Apr,
      'id' | 'status' | 'pdf_file_key' | 'is_modelo' | 'participants'
    >,
  ) {
    this.assertAprDocumentMutable(apr);

    if (this.ensureAprStatus(apr.status) !== AprStatus.APROVADA) {
      throw new BadRequestException(
        'A APR precisa estar aprovada antes do anexo do PDF final.',
      );
    }

    if (apr.is_modelo) {
      throw new BadRequestException(
        'Modelos de APR não podem receber PDF final. Gere uma APR operacional a partir do modelo.',
      );
    }

    const participantIds = Array.isArray(apr.participants)
      ? apr.participants
          .map((participant) => participant.id)
          .filter((participantId): participantId is string =>
            Boolean(participantId),
          )
      : [];

    if (participantIds.length === 0) {
      throw new BadRequestException(
        'A APR precisa ter participantes definidos antes do PDF final.',
      );
    }

    const signatures = await this.signaturesService.findByDocument(
      apr.id,
      'APR',
    );
    const participantSigners = new Set(
      signatures
        .map((signature) => signature.user_id)
        .filter(
          (userId): userId is string =>
            Boolean(userId) && participantIds.includes(userId),
        ),
    );

    const missingParticipants = participantIds.filter(
      (participantId) => !participantSigners.has(participantId),
    );

    if (missingParticipants.length > 0) {
      throw new BadRequestException(
        'Todos os participantes precisam assinar a APR antes do PDF final.',
      );
    }
  }

  private buildAprWhere(id: string): FindOptionsWhere<Apr> {
    const scope = resolveSiteAccessScopeFromTenantService(
      this.tenantService,
      'APR',
    );
    const where: FindOptionsWhere<Apr> = {
      id,
      company_id: scope.companyId,
    };
    if (!scope.hasCompanyWideAccess) {
      where.site_id = In(scope.siteIds);
    }
    return where;
  }

  private async findOne(id: string): Promise<Apr> {
    const apr = await this.aprsRepository.findOne({
      where: this.buildAprWhere(id),
      relations: [
        'company',
        'site',
        'elaborador',
        'elaborador.profile',
        'activities',
        'risks',
        'epis',
        'tools',
        'machines',
        'participants',
        'participants.profile',
        'auditado_por',
        'auditado_por.profile',
        'aprovado_por',
        'aprovado_por.profile',
        'approval_steps',
        'approval_steps.approver_user',
        'risk_items',
      ],
    });
    if (!apr) {
      throw new NotFoundException(`APR com ID ${id} não encontrada`);
    }
    return apr;
  }

  private async findOneForWrite(id: string): Promise<Apr> {
    const apr = await this.aprsRepository.findOne({
      where: this.buildAprWhere(id),
    });
    if (!apr) {
      throw new NotFoundException(`APR com ID ${id} não encontrada`);
    }
    return apr;
  }

  private buildAprDocumentCode(
    apr: Pick<Apr, 'id' | 'numero' | 'titulo' | 'data_inicio' | 'created_at'>,
  ): string {
    const candidateDate = apr.data_inicio
      ? new Date(apr.data_inicio)
      : apr.created_at
        ? new Date(apr.created_at)
        : new Date();
    const year = Number.isNaN(candidateDate.getTime())
      ? new Date().getFullYear()
      : candidateDate.getFullYear();
    const reference = String(apr.id || apr.numero || apr.titulo || 'APR')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(-8)
      .toUpperCase();

    return `APR-${year}-${reference || String(Date.now()).slice(-6)}`;
  }

  private buildAprFinalPdfOriginalName(
    apr: Pick<Apr, 'numero' | 'versao' | 'id'>,
  ): string {
    const reference = String(apr.numero || apr.id || 'apr')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const version = Number(apr.versao ?? 1);

    return `${reference || 'apr'}_v${version}.pdf`;
  }

  private stringifyAprHtmlValue(value: unknown): string {
    if (value === null || value === undefined) {
      return '';
    }

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      return String(value);
    }

    try {
      return JSON.stringify(value);
    } catch {
      return '';
    }
  }

  private escapeHtml(value: unknown): string {
    return this.stringifyAprHtmlValue(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private resolveAprUserFunction(
    user?: {
      funcao?: string | null;
      profile?: { nome?: string | null } | null;
    } | null,
  ): string {
    const functionName = String(user?.funcao || '').trim();
    if (functionName) {
      return functionName;
    }

    const profileName = String(user?.profile?.nome || '').trim();
    return profileName || '-';
  }

  private resolveAprSignatureTypeLabel(type?: string | null): string {
    const normalized = String(type || '')
      .trim()
      .toLowerCase();
    const labels: Record<string, string> = {
      drawn: 'Assinatura desenhada',
      draw: 'Assinatura desenhada',
      digital: 'Assinatura digital',
      simple: 'Assinatura simples',
      hmac: 'Assinatura eletrônica por PIN',
      upload: 'Assinatura anexada',
      facial: 'Validação facial',
    };
    return labels[normalized] || type || '-';
  }

  private resolveAprApprovalStepStatus(status?: string | null): {
    label: string;
    tone: 'success' | 'critical' | 'neutral' | 'warning';
  } {
    switch (status) {
      case AprApprovalStepStatus.APPROVED:
        return { label: 'Aprovado', tone: 'success' };
      case AprApprovalStepStatus.REJECTED:
        return { label: 'Reprovado', tone: 'critical' };
      case AprApprovalStepStatus.SKIPPED:
        return { label: 'Ignorado', tone: 'neutral' };
      case AprApprovalStepStatus.PENDING:
      default:
        return { label: 'Pendente', tone: 'warning' };
    }
  }

  private resolveAprSignatureImageDataUrl(signatureData?: string | null) {
    const value = String(signatureData || '').trim();
    if (/^data:image\/(?:png|jpe?g|webp);base64,/i.test(value)) {
      return value;
    }
    return null;
  }

  /**
   * Materializa a logo governada antes do Chromium. O renderer não recebe
   * presigned URL: requests externas durante PDF são bloqueadas pelo
   * PdfService.
   */
  private async resolveAprCompanyLogoDataUri(
    storageKey: string,
    companyId: string,
  ): Promise<string | null> {
    const buffer = await this.documentStorageService.downloadFileBuffer(
      this.documentStorageService.referenceForExistingObject(
        storageKey,
        { resourceType: 'company', resourceId: companyId },
        'company-logo',
      ),
    );
    if (buffer.length === 0 || buffer.length > MAX_APR_LOGO_BYTES) {
      return null;
    }

    let mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | null = null;
    if (
      buffer.length >= 8 &&
      buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ) {
      mimeType = 'image/png';
    } else if (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    ) {
      mimeType = 'image/jpeg';
    } else if (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      mimeType = 'image/webp';
    }

    return mimeType
      ? `data:${mimeType};base64,${buffer.toString('base64')}`
      : null;
  }

  private buildAprSignatureProofLabel(input: {
    signature: Signature | null;
    signatureData: string | null;
  }): string {
    if (!input.signature) {
      return 'Assinatura pendente';
    }

    if (this.resolveAprSignatureImageDataUrl(input.signatureData)) {
      return 'Imagem da assinatura registrada';
    }

    if (input.signature.type === 'hmac') {
      return 'Assinatura eletrônica verificada por PIN';
    }

    return 'Assinatura registrada no SGS';
  }

  private buildAprSignatureHashLabel(signature?: Signature | null): string {
    const hash = String(signature?.signature_hash || '').trim();
    return hash ? hash.slice(0, 16) : '-';
  }

  private buildAprSignatureTimestampVersionLabel(
    signature?: Pick<Signature, 'timestamp_token_version'> | null,
  ): string {
    const version = signature?.timestamp_token_version;
    return version
      ? `<span>Versão do carimbo: ${this.escapeHtml(version)}</span>`
      : '';
  }

  private normalizeAprPdfNarrativeValue(
    value: unknown,
    fallback = '-',
  ): string {
    const normalized = this.stringifyAprHtmlValue(value)
      .replace(/\s+/g, ' ')
      .trim();

    if (!normalized) {
      return fallback;
    }

    if (this.isLikelyAprPdfPlaceholder(normalized)) {
      return fallback;
    }

    return normalized;
  }

  private isLikelyAprPdfPlaceholder(value: string): boolean {
    const compact = value
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    if (!compact) {
      return true;
    }

    if (
      [
        'teste',
        'test',
        'lorem',
        'lorem ipsum',
        'ipsum',
        'asdf',
        'qwer',
        'qwerty',
        'xxx',
        'abcd',
        'abc123',
        'n/a',
      ].includes(compact)
    ) {
      return true;
    }

    if (compact.length < 8 || /\s/.test(compact)) {
      return false;
    }

    if (
      /^(?:nr|ca|epi|epc|pt|apr|ltcat|pgr|pcms|aso)[-:/_\s]?[a-z0-9]+$/i.test(
        compact,
      ) ||
      /^[a-f0-9-]{16,}$/i.test(compact)
    ) {
      return false;
    }

    if (/\d/.test(compact)) {
      return true;
    }

    if (/([a-z]{2,3})\1{1,}/.test(compact) || /(.)\1{2,}/.test(compact)) {
      return true;
    }

    const lettersOnly = compact.replace(/[^a-z]/g, '');
    const vowelCount = (lettersOnly.match(/[aeiou]/g) || []).length;

    return (
      lettersOnly.length >= 8 &&
      vowelCount > 0 &&
      vowelCount / lettersOnly.length < 0.24
    );
  }

  private formatAprDisplayDate(
    value?: Date | string | null,
    fallback = '-',
  ): string {
    if (!value) {
      return fallback;
    }

    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return fallback;
    }

    return parsed.toLocaleDateString('pt-BR', {
      timeZone: 'UTC',
    });
  }

  private formatAprDisplayDateTime(
    value?: Date | string | null,
    fallback = '-',
  ): string {
    if (!value) {
      return fallback;
    }

    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return fallback;
    }

    return parsed.toLocaleString('pt-BR', {
      timeZone: 'UTC',
    });
  }

  private buildAprFooterTemplate(input: {
    documentCode: string;
    generatedAt: Date;
  }): string {
    return `
      <div style="width: 100%; font-size: 8px; color: #355070; padding: 0 12mm; box-sizing: border-box; font-family: Arial, sans-serif;">
        <div style="border-top: 1px solid #dbe7f2; padding-top: 4px; display: flex; justify-content: space-between; align-items: center; width: 100%;">
          <span>APR · Código ${this.escapeHtml(input.documentCode)}</span>
          <span>Gerado em ${this.escapeHtml(this.formatAprDisplayDateTime(input.generatedAt, '-'))} · Pág. <span class="pageNumber"></span> de <span class="totalPages"></span></span>
        </div>
      </div>
    `;
  }

  private getAprRiskTone(value?: string | null): string {
    const normalized = String(value || '')
      .trim()
      .toUpperCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    if (!normalized) {
      return 'neutral';
    }

    if (normalized.includes('CRITIC')) {
      return 'critical';
    }

    if (normalized.includes('SUBSTANCIAL')) {
      return 'alert';
    }

    if (normalized.includes('ATENCAO') || normalized.includes('ALERTA')) {
      return 'warning';
    }

    if (
      normalized.includes('ACEITAVEL') ||
      normalized.includes('CONCLUID') ||
      normalized.includes('VALIDAD') ||
      normalized.includes('PRONTA')
    ) {
      return 'success';
    }

    if (
      normalized.includes('OBRIGAT') ||
      normalized.includes('PENDENT') ||
      normalized.includes('ANDAMENTO') ||
      normalized.includes('INSTRUC')
    ) {
      return 'info';
    }

    return 'neutral';
  }

  private getAprActionStatusTone(value?: string | null): string {
    const normalized = String(value || '')
      .trim()
      .toUpperCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    if (!normalized) {
      return 'neutral';
    }

    if (
      normalized.includes('BLOQUE') ||
      normalized.includes('CRITIC') ||
      normalized.includes('IMEDIATA')
    ) {
      return 'critical';
    }

    if (
      normalized.includes('CONCLUID') ||
      normalized.includes('VALIDAD') ||
      normalized.includes('PRONTA')
    ) {
      return 'info';
    }

    if (normalized.includes('ATENCAO') || normalized.includes('INCOMPLETA')) {
      return 'incomplete';
    }

    if (
      normalized.includes('OBRIGAT') ||
      normalized.includes('PENDENT') ||
      normalized.includes('ANDAMENTO') ||
      normalized.includes('AGUARDANDO')
    ) {
      return 'info';
    }

    return 'neutral';
  }

  private normalizeAprRiskItemsForPdf(apr: Apr): Array<{
    id: string;
    ordem: number;
    atividade: string | null;
    etapa: string | null;
    agente_ambiental: string | null;
    condicao_perigosa: string | null;
    fonte_circunstancia: string | null;
    lesao: string | null;
    probabilidade: number | null;
    severidade: number | null;
    score_risco: number | null;
    categoria_risco: string | null;
    prioridade: string | null;
    medidas_prevencao: string | null;
    epc: string | null;
    epi: string | null;
    permissao_trabalho: string | null;
    normas_relacionadas: string | null;
    responsavel: string | null;
    prazo: Date | string | null;
    status_acao: string | null;
    hierarquia_controle?: string | null;
    residual_probabilidade?: number | null;
    residual_severidade?: number | null;
    residual_score?: number | null;
    residual_categoria?: string | null;
  }> {
    const structuredItems = Array.isArray(apr.risk_items) ? apr.risk_items : [];
    if (structuredItems.length > 0) {
      return structuredItems
        .slice()
        .sort((left, right) => left.ordem - right.ordem)
        .map((item) => ({
          id: item.id,
          ordem: item.ordem ?? 0,
          atividade: item.atividade ?? null,
          etapa: item.etapa ?? null,
          agente_ambiental: item.agente_ambiental ?? null,
          condicao_perigosa: item.condicao_perigosa ?? null,
          fonte_circunstancia: item.fonte_circunstancia ?? null,
          lesao: item.lesao ?? null,
          probabilidade: item.probabilidade ?? null,
          severidade: item.severidade ?? null,
          score_risco: item.score_risco ?? null,
          categoria_risco: item.categoria_risco ?? null,
          prioridade: item.prioridade ?? null,
          medidas_prevencao: item.medidas_prevencao ?? null,
          epc: item.epc ?? null,
          epi: item.epi ?? null,
          permissao_trabalho: item.permissao_trabalho ?? null,
          normas_relacionadas: item.normas_relacionadas ?? null,
          responsavel: item.responsavel ?? null,
          prazo: item.prazo ?? null,
          status_acao: item.status_acao ?? null,
          hierarquia_controle: item.hierarquia_controle ?? null,
          residual_probabilidade: item.residual_probabilidade ?? null,
          residual_severidade: item.residual_severidade ?? null,
          residual_score: item.residual_score ?? null,
          residual_categoria: item.residual_categoria ?? null,
        }));
    }

    return [];
  }

  private async renderAprFinalPdfHtml(input: {
    apr: Apr;
    documentCode: string;
    signatures: Signature[];
    evidences: AprRiskEvidence[];
    isSuperseded?: boolean;
    logoDataUri?: string | null;
    authenticity?: AprPdfAuthenticityMetadata;
  }): Promise<string> {
    const {
      apr,
      documentCode,
      signatures,
      evidences,
      isSuperseded,
      logoDataUri,
      authenticity,
    } = input;
    const riskItems = this.normalizeAprRiskItemsForPdf(apr);
    const verificationCode =
      authenticity?.verificationCode ?? apr.verification_code ?? null;
    const generatedAt = authenticity?.generatedAt ?? apr.pdf_generated_at;
    const hashDisplay =
      authenticity?.hashLabel ??
      apr.final_pdf_hash_sha256 ??
      'Calculado e registrado após a emissão';
    let verificationUrl: string | null = null;
    let verificationQrDataUri: string | null = null;

    if (verificationCode) {
      try {
        verificationUrl = await this.buildVerificationUrl({
          id: apr.id,
          company_id: apr.company_id,
          verification_code: verificationCode,
        });
      } catch (error) {
        this.logger.warn({
          event: 'apr_pdf_public_validation_url_failed',
          aprId: apr.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      if (verificationUrl) {
        try {
          verificationQrDataUri = await QRCode.toDataURL(verificationUrl, {
            errorCorrectionLevel: 'M',
            margin: 1,
            width: 220,
            color: { dark: '#0f172a', light: '#ffffff' },
          });
        } catch (error) {
          this.logger.warn({
            event: 'apr_pdf_public_validation_qr_failed',
            aprId: apr.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    const signaturesWithData = await Promise.all(
      signatures.map(async (signature) => {
        const signatureData = await this.signaturesService
          .resolveSignatureData(signature)
          .catch((error) => {
            this.logger.warn({
              event: 'apr_pdf_signature_data_resolve_failed',
              aprId: apr.id,
              signatureId: signature.id,
              errorName: error instanceof Error ? error.name : 'unknown_error',
            });
            return null;
          });

        return { signature, signatureData };
      }),
    );
    const signatureEntryByUserId = new Map<
      string,
      (typeof signaturesWithData)[number]
    >();
    signaturesWithData.forEach((entry) => {
      if (
        entry.signature.user_id &&
        !signatureEntryByUserId.has(entry.signature.user_id)
      ) {
        signatureEntryByUserId.set(entry.signature.user_id, entry);
      }
    });

    const normalizeNarrative = (value: unknown) =>
      this.normalizeAprPdfNarrativeValue(value, '');
    const uniqueValues = (values: unknown[]) => {
      const seen = new Set<string>();
      return values.map(normalizeNarrative).filter((value) => {
        const key = value.toLocaleLowerCase('pt-BR');
        if (!value || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };
    const renderValueLines = (
      values: Array<{ label: string; value: unknown; verbatim?: boolean }>,
    ) =>
      values
        .map(({ label, value, verbatim }) => {
          // Datas já formatadas não passam pelo filtro de texto de enchimento.
          const normalized = verbatim
            ? typeof value === 'string'
              ? value.trim()
              : ''
            : normalizeNarrative(value);
          return normalized
            ? `<p><strong>${this.escapeHtml(label)}:</strong> ${this.escapeHtml(normalized)}</p>`
            : '';
        })
        .filter(Boolean)
        .join('');

    const renderSignatureProofCell = (
      entry?: (typeof signaturesWithData)[number],
    ) => {
      const signature = entry?.signature ?? null;
      const signatureData = entry?.signatureData ?? null;
      const imageDataUrl = this.resolveAprSignatureImageDataUrl(signatureData);

      if (imageDataUrl) {
        return `
          <div class="apr-signature-proof">
            <img class="apr-signature-image" src="${this.escapeHtml(imageDataUrl)}" alt="Assinatura registrada" />
            <span>${this.escapeHtml(this.buildAprSignatureProofLabel({ signature, signatureData }))}</span>
          </div>
        `;
      }

      return `
        <div class="apr-signature-proof">
          <strong>${this.escapeHtml(this.buildAprSignatureProofLabel({ signature, signatureData }))}</strong>
          <span>Hash: ${this.escapeHtml(this.buildAprSignatureHashLabel(signature))}</span>
          ${
            signature?.timestamp_authority
              ? `<span>Autoridade: ${this.escapeHtml(signature.timestamp_authority)}</span>`
              : ''
          }
          ${this.buildAprSignatureTimestampVersionLabel(signature)}
        </div>
      `;
    };

    const participants = Array.isArray(apr.participants)
      ? apr.participants
      : [];
    const participantRows = participants
      .map((participant) => {
        const entry = signatureEntryByUserId.get(participant.id);
        const signature = entry?.signature ?? null;
        return `
          <tr>
            <td>${this.escapeHtml(participant.nome || '-')}</td>
            <td>${this.escapeHtml(this.resolveAprUserFunction(participant))}</td>
            <td>${renderSignatureProofCell(entry)}</td>
            <td>${this.escapeHtml(this.formatAprDisplayDateTime(signature?.signed_at, '-'))}</td>
          </tr>
        `;
      })
      .join('');
    const participantIds = new Set(
      participants.map((participant) => participant.id),
    );
    const additionalSignatureRows = signaturesWithData
      .filter(
        ({ signature }) =>
          !signature.user_id || !participantIds.has(signature.user_id),
      )
      .map(
        ({ signature, signatureData }) => `
          <tr>
            <td>${this.escapeHtml(signature.user?.nome || 'Responsável com assinatura registrada')}</td>
            <td>${this.escapeHtml(this.resolveAprUserFunction(signature.user))}</td>
            <td>${renderSignatureProofCell({ signature, signatureData })}</td>
            <td>${this.escapeHtml(this.formatAprDisplayDateTime(signature.signed_at, '-'))}</td>
          </tr>
        `,
      )
      .join('');

    const evidenceCountByRiskItem = new Map<string, number>();
    evidences.forEach((evidence) => {
      evidenceCountByRiskItem.set(
        evidence.apr_risk_item_id,
        (evidenceCountByRiskItem.get(evidence.apr_risk_item_id) || 0) + 1,
      );
    });

    const riskTableRowsHtml = riskItems.length
      ? riskItems
          .map((item, index) => {
            const hazardLines = renderValueLines([
              { label: 'Agente', value: item.agente_ambiental },
              { label: 'Condição', value: item.condicao_perigosa },
              { label: 'Fonte', value: item.fonte_circunstancia },
            ]);
            const riskRating = [
              item.probabilidade != null ? `P ${item.probabilidade}` : null,
              item.severidade != null ? `S ${item.severidade}` : null,
              item.score_risco != null ? `Score ${item.score_risco}` : null,
            ]
              .filter(Boolean)
              .join(' · ');
            const riskCategory = normalizeNarrative(
              item.categoria_risco || item.prioridade,
            );
            const riskAssessment =
              riskRating || riskCategory
                ? `<div class="apr-risk-assessment"><span>Avaliação inicial${riskRating ? `: ${this.escapeHtml(riskRating)}` : ''}</span>${
                    riskCategory
                      ? `<span class="apr-risk-pill apr-risk-pill--${this.escapeHtml(this.getAprRiskTone(riskCategory))}">${this.escapeHtml(riskCategory)}</span>`
                      : ''
                  }</div>`
                : '';
            const measures = renderValueLines([
              { label: 'Medida', value: item.medidas_prevencao },
              { label: 'EPC', value: item.epc },
              { label: 'EPI', value: item.epi },
              {
                label: 'Permissão de trabalho',
                value: item.permissao_trabalho,
              },
              { label: 'Normas', value: item.normas_relacionadas },
              {
                label: 'Hierarquia de controle',
                value: item.hierarquia_controle,
              },
              { label: 'Responsável', value: item.responsavel },
              {
                label: 'Prazo',
                value: this.formatAprDisplayDate(item.prazo, ''),
                verbatim: true,
              },
              { label: 'Acompanhamento', value: item.status_acao },
              {
                label: 'Risco residual',
                value:
                  item.residual_probabilidade != null ||
                  item.residual_severidade != null ||
                  item.residual_score != null ||
                  item.residual_categoria
                    ? [
                        item.residual_probabilidade != null
                          ? `P ${item.residual_probabilidade}`
                          : null,
                        item.residual_severidade != null
                          ? `S ${item.residual_severidade}`
                          : null,
                        item.residual_score != null
                          ? `Score ${item.residual_score}`
                          : null,
                        item.residual_categoria,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : '',
              },
            ]);
            const evidenceCount = evidenceCountByRiskItem.get(item.id) || 0;
            const evidenceLine = evidenceCount
              ? `<p><strong>Evidências vinculadas:</strong> ${this.escapeHtml(evidenceCount)}</p>`
              : '';

            return `
              <tr>
                <td class="apr-item-number">${this.escapeHtml(index + 1)}</td>
                <td>
                  <strong>${this.escapeHtml(this.normalizeAprPdfNarrativeValue(item.atividade, '-'))}</strong>
                  ${
                    normalizeNarrative(item.etapa)
                      ? `<p><strong>Etapa:</strong> ${this.escapeHtml(normalizeNarrative(item.etapa))}</p>`
                      : ''
                  }
                </td>
                <td>${hazardLines || '<span class="apr-empty">-</span>'}${riskAssessment}</td>
                <td>${this.escapeHtml(this.normalizeAprPdfNarrativeValue(item.lesao, '-'))}</td>
                <td>${measures || '<span class="apr-empty">-</span>'}${evidenceLine}</td>
              </tr>
            `;
          })
          .join('')
      : '<tr><td colspan="5" class="apr-empty">Nenhum item de risco estruturado disponível.</td></tr>';

    const epis = Array.isArray(apr.epis) ? apr.epis : [];
    const epiValues = uniqueValues([
      ...epis.map((epi) => (epi.ca ? `${epi.nome} (CA ${epi.ca})` : epi.nome)),
      ...riskItems.map((item) => item.epi),
    ]);
    const epcValues = uniqueValues(riskItems.map((item) => item.epc));
    const procedureValues = uniqueValues(
      riskItems.flatMap((item) => [
        item.permissao_trabalho,
        item.normas_relacionadas,
      ]),
    );
    const renderSummaryValue = (values: string[]) =>
      values.length
        ? values.map((value) => this.escapeHtml(value)).join('; ')
        : '<span class="apr-empty">-</span>';

    const approvalSteps = Array.isArray(apr.approval_steps)
      ? apr.approval_steps
          .slice()
          .sort((left, right) => left.level_order - right.level_order)
      : [];
    const approverNames = uniqueValues([
      apr.aprovado_por?.nome,
      ...approvalSteps
        .filter((step) => step.status === AprApprovalStepStatus.APPROVED)
        .map((step) => step.approver_user?.nome),
    ]);
    const dependency = uniqueValues([apr.frente_trabalho, apr.area_risco]).join(
      ' · ',
    );
    const workLocation = uniqueValues([
      apr.site?.nome,
      apr.local_execucao_detalhado,
    ]).join(' · ');
    const activityDescription = uniqueValues([apr.titulo, apr.descricao]).join(
      ' — ',
    );
    const complianceWarnings = Array.isArray(apr.rulesSnapshot)
      ? apr.rulesSnapshot.filter(
          (
            rule,
          ): rule is {
            code?: string;
            title?: string;
            severity?: string;
            operationalMessage?: string;
          } =>
            typeof rule === 'object' &&
            rule !== null &&
            (rule as { severity?: unknown }).severity === 'ADVERTENCIA',
        )
      : [];
    const complianceWarningHtml = complianceWarnings.length
      ? `<section class="apr-advisory"><strong>Pontos de atenção:</strong><ul>${complianceWarnings
          .map(
            (warning) =>
              `<li>${this.escapeHtml(warning.title || warning.code || 'Verificação SST')}${
                warning.operationalMessage
                  ? ` — ${this.escapeHtml(warning.operationalMessage)}`
                  : ''
              }</li>`,
          )
          .join('')}</ul></section>`
      : '';
    const auditValues = [
      apr.resultado_auditoria || (apr.auditado_por?.nome ? 'registrada' : ''),
      apr.auditado_por?.nome,
      apr.data_auditoria
        ? this.formatAprDisplayDate(apr.data_auditoria, '')
        : '',
    ].filter(Boolean);
    const auditSummary = auditValues.length
      ? `Auditoria: ${this.escapeHtml(auditValues.join(' · '))}`
      : '';
    const signatureRows =
      `${participantRows}${additionalSignatureRows}` ||
      '<tr><td colspan="4" class="apr-empty">Nenhuma assinatura registrada.</td></tr>';
    const logoHtml = logoDataUri
      ? `<img class="apr-logo" src="${this.escapeHtml(logoDataUri)}" alt="Identidade visual da empresa" />`
      : '';

    return `
      <!doctype html>
      <html lang="pt-BR">
        <head>
          <meta charset="utf-8" />
          <title>${this.escapeHtml(apr.titulo || apr.numero || 'APR')}</title>
          <style>
            ${INSTITUTIONAL_PDF_CSS}
            @page {
              size: A4 landscape;
              margin: ${isSuperseded ? '18mm' : '9mm'} 10mm 11mm 10mm;
            }
            .apr-document { width: 100%; }
            .apr-header {
              display: flex;
              align-items: center;
              gap: 5mm;
              padding: 0 0 3mm;
              border-bottom: .5mm solid var(--border);
            }
            .apr-logo { flex: 0 0 auto; max-width: 22mm; max-height: 15mm; object-fit: contain; }
            .apr-title { flex: 1 1 auto; min-width: 0; }
            .apr-title h1 { margin: 0; color: var(--text); font-size: 16px; line-height: 1.2; }
            .apr-company { margin-top: 1mm; color: var(--secondary); font-size: 8px; }
            .apr-document-number {
              flex: 0 0 45mm; border: .25mm solid var(--border-strong);
              border-top: 1mm solid var(--brand); padding: 2mm 3mm; text-align: right;
            }
            .apr-document-number span, .apr-document-number small { display: block; color: var(--muted); font-size: 7px; }
            .apr-document-number strong { display: block; margin: .7mm 0; color: var(--text); font-size: 12px; overflow-wrap: anywhere; }
            .apr-meta-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-left: .2mm solid var(--border); border-top: .2mm solid var(--border); margin-top: 3mm; }
            .apr-meta-field { min-width: 0; padding: 2mm 2.5mm; border-right: .2mm solid var(--border); border-bottom: .2mm solid var(--border); }
            .apr-meta-field--full { grid-column: 1 / -1; }
            .apr-meta-label { display: block; color: var(--muted); font-size: 6.7px; font-weight: 700; text-transform: uppercase; letter-spacing: .045em; }
            .apr-meta-value { display: block; margin-top: 1mm; color: var(--text); font-size: 8.3px; font-weight: 600; white-space: pre-wrap; overflow-wrap: anywhere; }
            .apr-approval-summary { display: flex; flex-wrap: wrap; gap: 2mm 5mm; padding: 2mm 0 1mm; border-bottom: .2mm solid var(--border); color: var(--secondary); font-size: 8px; }
            .apr-approval-summary strong { color: var(--text); }
            .apr-advisory { margin-top: 2mm; padding: 2mm 2.5mm; border-left: .8mm solid #b45309; background: #fffaf0; color: var(--secondary); font-size: 7.5px; }
            .apr-advisory ul { margin-top: 1mm; }
            .apr-audit-summary { margin-top: 2mm; color: var(--secondary); font-size: 7.5px; }
            .apr-section-title { margin: 4mm 0 2mm; padding-bottom: 1.5mm; border-bottom: .45mm solid var(--brand); color: var(--text); font-size: 10.5px; line-height: 1.2; }
            .apr-risk-table, .apr-summary-table, .apr-team-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
            .apr-risk-table thead { display: table-header-group; }
            .apr-risk-table tr, .apr-team-table tr { break-inside: avoid; page-break-inside: avoid; }
            .apr-risk-table th, .apr-team-table th { padding: 2mm 2.2mm; border: .2mm solid var(--border-strong); background: #eef1f4; color: var(--text); text-align: left; vertical-align: bottom; font-size: 7px; line-height: 1.25; font-weight: 700; }
            .apr-risk-table td, .apr-team-table td { padding: 2mm 2.2mm; border: .2mm solid var(--border); color: var(--text); vertical-align: top; font-size: 7.7px; line-height: 1.35; overflow-wrap: anywhere; white-space: pre-wrap; }
            .apr-risk-table tbody tr:nth-child(even) td, .apr-team-table tbody tr:nth-child(even) td { background: #fafbfd; }
            .apr-risk-table p { margin: 1mm 0 0; }
            .apr-item-number { text-align: center; font-weight: 700; color: var(--secondary) !important; }
            .apr-risk-assessment { display: flex; flex-wrap: wrap; align-items: center; gap: 1mm 2mm; margin-top: 1.5mm; padding-top: 1mm; border-top: .18mm solid var(--border); color: var(--secondary); font-size: 6.8px; }
            .apr-risk-pill { display: inline-block; padding: .6mm 1.5mm; border: .2mm solid var(--border-strong); color: var(--text); font-weight: 700; }
            .apr-risk-pill--critical { border-color: #b91c1c; color: #991b1b; }
            .apr-risk-pill--alert { border-color: #b45309; color: #92400e; }
            .apr-risk-pill--warning, .apr-risk-pill--info { border-color: #1f4e79; color: #1f4e79; }
            .apr-risk-pill--success { border-color: #64748b; color: #334155; }
            .apr-empty { color: var(--muted); }
            .apr-summary-table { margin-top: 3mm; }
            .apr-summary-table td { width: 33.333%; padding: 2mm 2.5mm; border: .2mm solid var(--border); vertical-align: top; }
            .apr-summary-label { display: block; margin-bottom: 1mm; color: var(--muted); font-size: 6.7px; font-weight: 700; text-transform: uppercase; letter-spacing: .045em; }
            .apr-summary-value { color: var(--text); font-size: 7.8px; line-height: 1.4; }
            .apr-team-table { margin-top: 2mm; }
            .apr-signature-proof { display: flex; flex-direction: column; gap: .7mm; color: var(--secondary); font-size: 6.4px; }
            .apr-signature-image { display: block; max-width: 34mm; max-height: 11mm; object-fit: contain; }
            .apr-integrity { display: flex; align-items: center; gap: 3mm; margin-top: 4mm; padding-top: 2mm; border-top: .3mm solid var(--border-strong); color: var(--secondary); font-size: 7px; page-break-inside: avoid; }
            .apr-integrity-copy { flex: 1 1 auto; min-width: 0; }
            .apr-integrity-copy p { margin: 0 0 1mm; overflow-wrap: anywhere; }
            .apr-integrity-copy strong { color: var(--text); }
            .apr-verify-url { font-family: 'Liberation Mono', 'DejaVu Sans Mono', monospace; font-size: 6px; overflow-wrap: anywhere; word-break: break-all; }
            .apr-qr { flex: 0 0 auto; width: 22mm; height: 22mm; border: .2mm solid var(--border); }
            .apr-watermark { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center; pointer-events: none; }
            .apr-watermark span { color: rgba(185, 28, 28, .12); font-size: 58px; font-weight: 700; letter-spacing: .08em; transform: rotate(-35deg); white-space: nowrap; }
            .apr-superseded-banner { position: fixed; top: ${isSuperseded ? '-12mm' : '0'}; left: 0; right: 0; z-index: 10000; padding: 1.5mm; background: #991b1b; color: #fff; text-align: center; font-size: 7px; font-weight: 700; }
          </style>
        </head>
        <body>
          ${
            isSuperseded
              ? '<div class="apr-superseded-banner">VERSÃO SUPERSEDIDA — consulte a versão vigente no SGS</div><div class="apr-watermark"><span>VERSÃO SUPERSEDIDA</span></div>'
              : ''
          }
          <main class="apr-document">
            <header class="apr-header">
              ${logoHtml}
              <div class="apr-title">
                <h1>APR - Análise Preliminar de Riscos</h1>
                <p class="apr-company">${this.escapeHtml(apr.company?.razao_social || '-')}</p>
              </div>
              <div class="apr-document-number">
                <span>Nº da APR</span>
                <strong>${this.escapeHtml(apr.numero || '-')}</strong>
                <small>Revisão ${this.escapeHtml(apr.versao ?? 1)} · ${this.escapeHtml(apr.status || '-')}</small>
              </div>
            </header>

            <section class="apr-meta-grid" aria-label="Dados da APR">
              <div class="apr-meta-field"><span class="apr-meta-label">Dependência / frente de trabalho</span><strong class="apr-meta-value">${this.escapeHtml(dependency || '-')}</strong></div>
              <div class="apr-meta-field"><span class="apr-meta-label">Data de elaboração</span><strong class="apr-meta-value">${this.escapeHtml(this.formatAprDisplayDate(apr.created_at || apr.data_inicio, '-'))}</strong></div>
              <div class="apr-meta-field"><span class="apr-meta-label">Data de término</span><strong class="apr-meta-value">${this.escapeHtml(this.formatAprDisplayDate(apr.data_fim, '-'))}</strong></div>
              <div class="apr-meta-field"><span class="apr-meta-label">Local da realização dos trabalhos</span><strong class="apr-meta-value">${this.escapeHtml(workLocation || '-')}</strong></div>
              <div class="apr-meta-field apr-meta-field--full"><span class="apr-meta-label">Descrição das atividades</span><strong class="apr-meta-value">${this.escapeHtml(activityDescription || '-')}</strong></div>
            </section>

            <div class="apr-approval-summary">
              <span><strong>Aprovadores:</strong> ${this.escapeHtml(approverNames.join(', ') || '-')}</span>
              <span><strong>Data da aprovação:</strong> ${this.escapeHtml(this.formatAprDisplayDateTime(apr.aprovado_em, '-'))}</span>
            </div>
            ${complianceWarningHtml}
            ${auditSummary ? `<p class="apr-audit-summary">${auditSummary}</p>` : ''}

            <h2 class="apr-section-title">Etapas, perigos e medidas preventivas</h2>
            <table class="apr-risk-table">
              <colgroup><col style="width:5%" /><col style="width:21%" /><col style="width:27%" /><col style="width:19%" /><col style="width:28%" /></colgroup>
              <thead>
                <tr>
                  <th>ITEM</th>
                  <th>ETAPAS DA ATIVIDADE</th>
                  <th>PERIGOS / RISCOS ASSOCIADOS À ATIVIDADE</th>
                  <th>CONSEQUÊNCIAS DOS PERIGOS / RISCOS</th>
                  <th>MEDIDAS PREVENTIVAS PARA AS CONSEQUÊNCIAS</th>
                </tr>
              </thead>
              <tbody>${riskTableRowsHtml}</tbody>
            </table>

            <table class="apr-summary-table" aria-label="Equipamentos e procedimentos aplicados">
              <tbody>
                <tr>
                  <td><span class="apr-summary-label">EPIs aplicados</span><div class="apr-summary-value">${renderSummaryValue(epiValues)}</div></td>
                  <td><span class="apr-summary-label">EPCs aplicados</span><div class="apr-summary-value">${renderSummaryValue(epcValues)}</div></td>
                  <td><span class="apr-summary-label">Procedimentos aplicados</span><div class="apr-summary-value">${renderSummaryValue(procedureValues)}</div></td>
                </tr>
              </tbody>
            </table>

            <h2 class="apr-section-title">Equipe multidisciplinar e assinaturas (${this.escapeHtml(signatures.length)})</h2>
            <table class="apr-team-table">
              <colgroup><col style="width:24%" /><col style="width:18%" /><col style="width:40%" /><col style="width:18%" /></colgroup>
              <thead><tr><th>Nome</th><th>Função</th><th>Assinatura</th><th>Registrada em</th></tr></thead>
              <tbody>${signatureRows}</tbody>
            </table>

            <section class="apr-integrity" aria-label="Verificação e integridade">
              ${
                verificationQrDataUri
                  ? `<img class="apr-qr" src="${this.escapeHtml(verificationQrDataUri)}" alt="QR code de validação pública" />`
                  : ''
              }
              <div class="apr-integrity-copy">
                <p><strong>Verificação:</strong> ${this.escapeHtml(verificationCode || '-')}</p>
                <p><strong>Integridade SHA-256:</strong> ${this.escapeHtml(hashDisplay)}</p>
                <p><strong>Documento:</strong> ${this.escapeHtml(documentCode)} · <strong>Gerado em:</strong> ${this.escapeHtml(this.formatAprDisplayDateTime(generatedAt, '-'))}</p>
                ${verificationQrDataUri ? '<p>Leia o QR code para validar a autenticidade do documento.</p>' : ''}
                ${verificationUrl ? `<p class="apr-verify-url">${this.escapeHtml(verificationUrl)}</p>` : ''}
              </div>
            </section>
          </main>
        </body>
      </html>
    `;
  }

  private async addLog(
    aprId: string,
    userId: string | undefined,
    acao: AprPdfLogAction,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    try {
      const log = this.aprLogsRepository.create({
        apr_id: aprId,
        usuario_id: userId ?? undefined,
        acao,
        metadata: metadata ?? undefined,
      });
      await this.aprLogsRepository.save(log);
    } catch {
      this.logger.warn(`Falha ao gravar log de APR (${aprId}): ${acao}`);
    }
  }

  private async getPdfAccess(id: string): Promise<AprPdfAccessResponse> {
    const apr = await this.findOneForWrite(id);
    if (!apr.pdf_file_key) {
      return {
        entityId: apr.id,
        hasFinalPdf: false,
        availability: 'not_emitted',
        message: 'A APR ainda não possui PDF final emitido.',
        fileKey: null,
        folderPath: apr.pdf_folder_path ?? null,
        originalName: apr.pdf_original_name ?? null,
        url: null,
      };
    }

    let url: string | null;
    let availability: AprPdfAccessAvailability = 'ready';
    let message: string | null = null;
    try {
      url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          apr.pdf_file_key,
          {
            resourceType: 'apr',
            resourceId: apr.id,
          },
          'p1-document-storage-getSignedUrl',
        ),
        3600,
      );
    } catch {
      url = null;
      availability = 'registered_without_signed_url';
      message =
        'O PDF final está registrado, mas a URL segura não está disponível no momento.';
    }

    return {
      entityId: apr.id,
      hasFinalPdf: true,
      availability,
      message,
      fileKey: apr.pdf_file_key,
      folderPath: apr.pdf_folder_path ?? null,
      originalName: apr.pdf_original_name ?? null,
      url,
    };
  }

  async storeFinalPdfBuffer(
    apr: Apr,
    input: {
      buffer: Buffer;
      originalName: string;
      mimeType: string;
      userId?: string;
      logAction?: AprPdfLogAction;
      verificationCode?: string;
      generatedAt?: Date;
    },
  ): Promise<{ fileKey: string; folderPath: string; originalName: string }> {
    if (!apr.site_id) {
      throw new BadRequestException(
        'APR sem obra/setor vinculado não pode receber PDF final.',
      );
    }

    const key = this.documentStorageService.generateDocumentKey(
      apr.company_id,
      'aprs',
      apr.id,
      input.originalName,
      { folderSegments: ['sites', apr.site_id] },
    );
    const uploadedReference =
      await this.documentStorageService.uploadFileWithCapability(
        this.documentStorageService.referenceForExistingObject(
          key,
          { resourceType: 'apr', resourceId: apr.id },
          'p1-document-storage-uploadFile',
        ),
        input.buffer,
        input.mimeType,
      );
    const uploadedToStorage = true;
    const folder = key.split('/').slice(0, -1).join('/');
    const verificationCode =
      input.verificationCode ||
      apr.verification_code ||
      this.buildVerificationCode();
    const generatedAt = input.generatedAt || new Date();

    try {
      const registration =
        await this.documentGovernanceService.registerFinalDocument({
          companyId: apr.company_id,
          module: 'apr',
          entityId: apr.id,
          title: apr.titulo || apr.numero || 'APR',
          documentDate: apr.data_inicio || apr.created_at,
          documentCode: this.buildAprDocumentCode(apr),
          fileKey: key,
          folderPath: folder,
          originalName: input.originalName,
          mimeType: input.mimeType,
          createdBy: input.userId,
          fileBuffer: input.buffer,
          persistEntityMetadata: async (manager, computedHash) => {
            await manager.getRepository(Apr).update(
              { id: apr.id },
              {
                pdf_file_key: key,
                pdf_folder_path: folder,
                pdf_original_name: input.originalName,
                final_pdf_hash_sha256: computedHash,
                verification_code: verificationCode,
                pdf_generated_at: generatedAt,
              },
            );
          },
        });
      apr.final_pdf_hash_sha256 = registration.hash;
      apr.verification_code = verificationCode;
      apr.pdf_generated_at = generatedAt;
    } catch (error) {
      if (uploadedToStorage) {
        await cleanupUploadedFile(
          this.logger,
          `apr:${apr.id}`,
          key,
          (fileKey) =>
            uploadedReference.key === fileKey
              ? this.documentStorageService.deleteFile(uploadedReference)
              : Promise.resolve(),
        );
      }
      throw error;
    }

    await this.addLog(
      apr.id,
      input.userId,
      input.logAction ?? APR_PDF_LOG_ACTIONS.PDF_ATTACHED,
      {
        fileKey: key,
        originalName: input.originalName,
      },
    );

    return {
      fileKey: key,
      folderPath: folder,
      originalName: input.originalName,
    };
  }

  attachPdf(
    id: string,
    _file: Express.Multer.File,
    _userId?: string,
  ): Promise<{ fileKey: string; folderPath: string; originalName: string }> {
    throw new GoneException(
      `Anexo manual de PDF final descontinuado para APR ${id}. Use generateFinalPdf para emitir o PDF oficial governado a partir dos dados aprovados no banco.`,
    );
  }

  async generateFinalPdf(
    id: string,
    userId?: string,
  ): Promise<AprPdfAccessResponse & { generated: boolean }> {
    // Lock distribuído (achado da auditoria v2): sem isso, dois cliques em
    // "gerar PDF final" chegando quase juntos passavam ambos pelo check de
    // hasFinalPdf antes de qualquer um persistir, disparando dois renders
    // Puppeteer simultâneos e deixando um objeto órfão no storage. O recheck
    // de hasFinalPdf abaixo agora roda DENTRO da seção exclusiva.
    return this.workflowLock.runExclusive(id, () =>
      this.generateFinalPdfLocked(id, userId),
    );
  }

  private async generateFinalPdfLocked(
    id: string,
    userId?: string,
  ): Promise<AprPdfAccessResponse & { generated: boolean }> {
    const existingAccess = await this.getPdfAccess(id);
    if (existingAccess.hasFinalPdf) {
      return {
        ...existingAccess,
        generated: false,
      };
    }

    const apr = await this.findOne(id);
    await this.assertAprReadyForFinalPdf(apr);

    const [signatures, evidences, supersedingRow] = await Promise.all([
      this.signaturesService.findByDocument(apr.id, 'APR'),
      this.aprsRepository.manager.getRepository(AprRiskEvidence).find({
        where: { apr_id: apr.id },
        relations: ['apr_risk_item', 'uploaded_by', 'uploaded_by.profile'],
        order: { uploaded_at: 'DESC' },
      }),
      this.aprsRepository.findOne({
        where: { parent_apr_id: apr.id, company_id: apr.company_id },
        select: ['id'],
      }),
    ]);

    const originalName = this.buildAprFinalPdfOriginalName(apr);
    const documentCode = this.buildAprDocumentCode(apr);
    const verificationCode =
      apr.verification_code || this.buildVerificationCode();
    const generatedAt = new Date();

    // Resolve company logo if available
    let logoDataUri: string | null = null;
    if (apr.company?.logo_storage_key) {
      try {
        logoDataUri = await this.resolveAprCompanyLogoDataUri(
          apr.company.logo_storage_key,
          apr.company_id,
        );
      } catch {
        this.logger.warn(`Falha ao resolver URL da logo para PDF da APR ${id}`);
      }
    }

    const html = await this.renderAprFinalPdfHtml({
      apr,
      documentCode,
      signatures,
      evidences,
      isSuperseded: supersedingRow != null,
      logoDataUri,
      authenticity: {
        verificationCode,
        generatedAt,
        hashLabel: 'Calculado e registrado após a emissão',
      },
    });
    const buffer = await this.pdfService.generateFromHtml(html, {
      format: 'A4',
      landscape: true,
      preferCssPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: this.buildAprFooterTemplate({
        documentCode,
        generatedAt,
      }),
      margin: {
        top: '0mm',
        right: '0mm',
        bottom: '8mm',
        left: '0mm',
      },
    });

    await this.storeFinalPdfBuffer(apr, {
      buffer,
      originalName,
      mimeType: 'application/pdf',
      userId,
      logAction: APR_PDF_LOG_ACTIONS.PDF_GENERATED,
      verificationCode,
      generatedAt,
    });

    return {
      ...(await this.getPdfAccess(id)),
      generated: true,
    };
  }

  private buildVerificationCode(): string {
    return `APR-${randomBytes(5).toString('hex').toUpperCase()}`;
  }

  private async buildVerificationUrl(
    apr: Pick<Apr, 'id' | 'company_id' | 'verification_code'>,
  ): Promise<string> {
    const code = apr.verification_code;
    if (!code) {
      throw new InternalServerErrorException(
        'APR sem código de verificação para emissão de token público.',
      );
    }

    const token = await this.publicValidationGrantService.issueToken({
      code,
      companyId: apr.company_id,
      documentId: apr.id,
      portal: APR_PUBLIC_VALIDATION_PORTAL,
    });
    const baseUrl =
      process.env.API_PUBLIC_URL ||
      process.env.BACKEND_PUBLIC_URL ||
      process.env.APP_URL ||
      '';

    const normalizedBase = baseUrl.replace(/\/+$/, '');
    const params = new URLSearchParams({
      code,
      token,
    });
    const path = `/public/aprs/verify?${params.toString()}`;
    return normalizedBase ? `${normalizedBase}${path}` : path;
  }
}
