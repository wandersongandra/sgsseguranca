import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { createHash } from 'node:crypto';
import QRCode from 'qrcode';
import { NonConformity } from '../entities/nonconformity.entity';
import { NcStatus } from '../nonconformities.service';
import { TenantService } from '../../../shared/tenant/tenant.service';
import {
  getScopedSiteIds,
  resolveSiteAccessScopeFromTenantService,
} from '../../../shared/tenant/site-access-scope.util';
import { DocumentStorageService } from '../../../shared/services/document-storage.service';
import { PdfService } from '../../../shared/services/pdf.service';
import { DocumentGovernanceService } from '../../document-registry/document-governance.service';
import { cleanupUploadedFile } from '../../../shared/storage/storage-compensation.util';
import {
  GovernedPdfAccessAvailability,
  GovernedPdfAccessResponseDto,
} from '../../../shared/dto/governed-pdf-access-response.dto';
import { NonConformityWorkflowLockService } from './nonconformity-workflow-lock.service';
import { PublicValidationGrantService } from '../../../shared/services/public-validation-grant.service';
import { getNonConformityClosureMissingFields } from '../utils/nonconformity-closure.util';
import {
  CivilDocumentCalendar,
  formatNonConformityCivilDate,
  getNonConformityCivilCalendar,
  parseNonConformityCivilDate,
  parseNonConformityTimestampDate,
} from '../utils/nonconformity-document-calendar.util';

export type NcPdfAccessAvailability = GovernedPdfAccessAvailability;
type NcPdfAccessResponse = GovernedPdfAccessResponseDto;

type GovernedAttachmentReferencePayload = {
  v: 1;
  kind: 'governed-storage';
  fileKey: string;
  originalName: string;
  mimeType: string;
  uploadedAt: string;
  sizeBytes?: number | null;
};

type PdfImagePresentation = {
  dataUri: string;
  label: string;
  orientation: 'portrait' | 'landscape' | 'square' | 'unknown';
};

type PublicValidationPresentation = {
  url: string | null;
  qrDataUri: string | null;
};

const GOVERNED_ATTACHMENT_REF_PREFIX = 'gst:nc-attachment:';
const MAX_EMBEDDED_PHOTOS = 24;
const MAX_EMBEDDED_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_COMPANY_LOGO_BYTES = 2 * 1024 * 1024;
const PDF_TIME_ZONE = 'America/Araguaina';
const PUBLIC_VALIDATION_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

// Espelha NC_STATUS_LABEL do frontend (nonConformitiesService.ts) — o PDF
// oficial deve mostrar o rótulo em português usado no resto do sistema, não
// o valor bruto do enum (ex.: "Aberta", não "ABERTA").
const NC_STATUS_LABEL_PT: Record<string, string> = {
  [NcStatus.ABERTA]: 'Aberta',
  [NcStatus.EM_ANDAMENTO]: 'Em Andamento',
  [NcStatus.AGUARDANDO_VALIDACAO]: 'Aguardando Validação',
  [NcStatus.ENCERRADA]: 'Encerrada',
};

@Injectable()
export class NonConformitiesPdfService {
  private readonly logger = new Logger(NonConformitiesPdfService.name);

  constructor(
    @InjectRepository(NonConformity)
    private readonly nonConformitiesRepository: Repository<NonConformity>,
    private readonly tenantService: TenantService,
    private readonly documentStorageService: DocumentStorageService,
    private readonly pdfService: PdfService,
    private readonly documentGovernanceService: DocumentGovernanceService,
    private readonly workflowLock: NonConformityWorkflowLockService,
    private readonly publicValidationGrantService: PublicValidationGrantService,
  ) {}

  private async findOneEntity(id: string): Promise<NonConformity> {
    const scope = resolveSiteAccessScopeFromTenantService(
      this.tenantService,
      'nao conformidades',
    );
    const nc = await this.nonConformitiesRepository.findOne({
      where: {
        id,
        company_id: scope.companyId,
        deleted_at: IsNull(),
        ...(!scope.hasCompanyWideAccess
          ? { site_id: In(getScopedSiteIds(scope)) }
          : {}),
      },
      relations: ['site', 'company', 'checklist', 'resolved_by_user'],
    });

    if (!nc) {
      throw new NotFoundException(
        `Não conformidade com ID ${id} não encontrada`,
      );
    }

    return nc;
  }

  private normalizeStatus(value?: string | null): NcStatus {
    const known = Object.values(NcStatus);
    return known.includes(value as NcStatus)
      ? (value as NcStatus)
      : NcStatus.ABERTA;
  }

  async getPdfAccess(id: string): Promise<NcPdfAccessResponse> {
    const nc = await this.findOneEntity(id);
    if (!nc.pdf_file_key) {
      return {
        entityId: nc.id,
        hasFinalPdf: false,
        availability: 'not_emitted',
        message: 'PDF final ainda não foi emitido para esta não conformidade.',
        fileKey: null,
        folderPath: null,
        originalName: null,
        url: null,
      };
    }

    try {
      const url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          nc.pdf_file_key,
          {
            resourceType: 'nonconformity',
            resourceId: nc.id,
          },
          'p1-document-storage-getSignedUrl',
        ),
      );
      return {
        entityId: nc.id,
        hasFinalPdf: true,
        availability: 'ready',
        fileKey: nc.pdf_file_key,
        folderPath: nc.pdf_folder_path || null,
        originalName: nc.pdf_original_name || null,
        url,
        message: null,
      };
    } catch (error) {
      this.logger.warn({
        event: 'nonconformity_final_pdf_signed_url_failed',
        nonconformityId: id,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      return {
        entityId: nc.id,
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        fileKey: nc.pdf_file_key,
        folderPath: nc.pdf_folder_path || null,
        originalName: nc.pdf_original_name || null,
        url: null,
        message:
          'PDF final registrado, mas a URL segura do storage não está disponível no momento.',
      };
    }
  }

  async generateFinalPdf(
    id: string,
    userId?: string,
  ): Promise<NcPdfAccessResponse & { generated: boolean }> {
    return this.workflowLock.runExclusive(
      id,
      (assertLeaseHealthy: () => void) =>
        this.generateFinalPdfLocked(id, assertLeaseHealthy, userId),
    );
  }

  private async generateFinalPdfLocked(
    id: string,
    assertLeaseHealthy: () => void,
    userId?: string,
  ): Promise<NcPdfAccessResponse & { generated: boolean }> {
    const nc = await this.findOneEntity(id);
    const status = this.normalizeStatus(nc.status);

    if (nc.pdf_file_key) {
      return { ...(await this.getPdfAccess(id)), generated: false };
    }

    if (status !== NcStatus.ENCERRADA) {
      throw new BadRequestException(
        'O PDF final só pode ser emitido após o encerramento da não conformidade.',
      );
    }

    const missingClosureFields = getNonConformityClosureMissingFields(nc);
    if (missingClosureFields.length > 0) {
      throw new UnprocessableEntityException(
        `Não é possível emitir o PDF final: a não conformidade encerrada está incompleta. Preencha: ${missingClosureFields.join(', ')}.`,
      );
    }

    const documentCode = this.buildNcDocumentCode(nc);
    const verificationCode =
      nc.verification_code ||
      `NC-${randomBytes(5).toString('hex').toUpperCase()}`;
    const generatedAt = new Date();

    let logoDataUri: string | null = null;
    if (nc.company?.logo_storage_key) {
      try {
        logoDataUri = await this.resolveCompanyLogoDataUri(
          nc.company.logo_storage_key,
          nc.company_id,
        );
      } catch {
        this.logger.warn(
          `Falha ao resolver logo da empresa para PDF da NC ${id}`,
        );
      }
    }

    const { images, unembeddedAttachments } =
      await this.resolveAttachmentPresentation(nc);
    const publicValidation = await this.buildPublicValidationPresentation(
      nc,
      documentCode,
    );

    const html = this.renderNcFinalPdfHtml({
      nc,
      images,
      unembeddedAttachments,
      documentCode,
      logoDataUri,
      authenticity: {
        verificationCode,
        generatedAt,
        integrityMessage:
          'O hash SHA-256 é calculado e registrado no catálogo oficial após a emissão.',
        ...publicValidation,
      },
    });

    const buffer = await this.pdfService.generateFromHtml(html, {
      format: 'A4',
      landscape: false,
      preferCssPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: this.buildFooterTemplate({ documentCode, generatedAt }),
      margin: { top: '12mm', right: '15mm', bottom: '22mm', left: '15mm' },
    });

    const originalName = this.buildFinalPdfOriginalName(nc);
    try {
      assertLeaseHealthy();
      await this.storeFinalPdfBuffer(nc, {
        buffer,
        originalName,
        mimeType: 'application/pdf',
        userId,
        verificationCode,
        generatedAt,
        documentCode,
        assertLeaseHealthy,
      });
    } catch (error) {
      // Defesa para rollout com mais de uma réplica em versões diferentes:
      // a atualização condicional abaixo pode indicar que outra emissão já
      // finalizou a NC. O arquivo recém-enviado já foi compensado em
      // storeFinalPdfBuffer; neste caso devolvemos a versão oficial existente.
      try {
        const refreshed = await this.findOneEntity(id);
        if (refreshed.pdf_file_key) {
          return { ...(await this.getPdfAccess(id)), generated: false };
        }
      } catch {
        // Preserva o erro original de governança/estado se a releitura falhar.
      }
      throw error;
    }

    return { ...(await this.getPdfAccess(id)), generated: true };
  }

  private async storeFinalPdfBuffer(
    nc: NonConformity,
    input: {
      buffer: Buffer;
      originalName: string;
      mimeType: string;
      userId?: string;
      verificationCode: string;
      generatedAt: Date;
      documentCode: string;
      assertLeaseHealthy: () => void;
    },
  ): Promise<{ fileKey: string; folderPath: string; originalName: string }> {
    const documentDate = this.resolveNcDocumentDate(nc);
    const calendar = this.resolveNcDocumentCalendar(nc);
    const year = calendar.year;
    const week = String(calendar.isoWeek).padStart(2, '0');

    const fileKey = this.documentStorageService.generateDocumentKey(
      nc.company_id,
      'nonconformities',
      nc.id,
      input.originalName,
      {
        folderSegments: [
          ...(nc.site_id ? ['sites', nc.site_id] : []),
          String(year),
          `week-${week}`,
        ],
      },
    );
    const folderPath = fileKey.split('/').slice(0, -1).join('/');

    input.assertLeaseHealthy();
    const uploadedReference =
      await this.documentStorageService.uploadFileWithCapability(
        this.documentStorageService.referenceForExistingObject(
          fileKey,
          { resourceType: 'nonconformity', resourceId: nc.id },
          'p1-document-storage-uploadFile',
        ),
        input.buffer,
        input.mimeType,
      );

    try {
      input.assertLeaseHealthy();
      await this.documentGovernanceService.registerFinalDocument({
        companyId: nc.company_id,
        module: 'nonconformity',
        entityId: nc.id,
        title: nc.codigo_nc || nc.tipo || 'Não Conformidade',
        documentDate,
        documentCode: input.documentCode,
        fileKey,
        folderPath,
        originalName: input.originalName,
        mimeType: input.mimeType,
        createdBy: input.userId,
        fileBuffer: input.buffer,
        persistEntityMetadata: async (manager, computedHash) => {
          input.assertLeaseHealthy();
          const result = await manager
            .getRepository(NonConformity)
            .createQueryBuilder()
            .update(NonConformity)
            .set({
              pdf_file_key: fileKey,
              pdf_folder_path: folderPath,
              pdf_original_name: input.originalName,
              final_pdf_hash_sha256: computedHash,
              verification_code: input.verificationCode,
              pdf_generated_at: input.generatedAt,
            })
            .where('id = :id', { id: nc.id })
            .andWhere('company_id = :companyId', {
              companyId: nc.company_id,
            })
            .andWhere('status = :closedStatus', {
              closedStatus: NcStatus.ENCERRADA,
            })
            .andWhere('pdf_file_key IS NULL')
            .execute();

          if (result.affected !== 1) {
            throw new ConflictException(
              'A não conformidade foi alterada durante a emissão do PDF final. Revise o status e tente novamente.',
            );
          }
        },
      });
    } catch (error) {
      await cleanupUploadedFile(
        this.logger,
        `nonconformity:${nc.id}`,
        fileKey,
        (key) =>
          uploadedReference.key === key
            ? this.documentStorageService.deleteFile(uploadedReference)
            : Promise.resolve(),
      );
      throw error;
    }

    return { fileKey, folderPath, originalName: input.originalName };
  }

  private buildNcDocumentCode(
    nc: Pick<NonConformity, 'id' | 'data_identificacao' | 'created_at'>,
  ): string {
    const calendar = this.resolveNcDocumentCalendar(nc);
    const year = calendar.year;
    const week = String(calendar.isoWeek).padStart(2, '0');
    return `NONCONFORMITY-${year}-${week}-${nc.id.slice(0, 8).toUpperCase()}`;
  }

  private resolveNcDocumentCalendar(
    nc: Pick<NonConformity, 'data_identificacao' | 'created_at'>,
  ): CivilDocumentCalendar {
    const civilDate =
      parseNonConformityCivilDate(nc.data_identificacao) ||
      parseNonConformityTimestampDate(nc.created_at, PDF_TIME_ZONE) ||
      parseNonConformityTimestampDate(new Date(), PDF_TIME_ZONE);

    // `new Date()` é sempre válido; o fallback abaixo apenas mantém o tipo
    // explícito e evita que uma entrada legada inválida altere o código/pasta.
    return getNonConformityCivilCalendar(
      civilDate || { year: 1970, month: 1, day: 1 },
    );
  }

  private resolveNcDocumentDate(
    nc: Pick<NonConformity, 'data_identificacao' | 'created_at'>,
  ): Date {
    const calendar = this.resolveNcDocumentCalendar(nc);
    return new Date(Date.UTC(calendar.year, calendar.month - 1, calendar.day));
  }

  private buildFinalPdfOriginalName(
    nc: Pick<NonConformity, 'codigo_nc' | 'id'>,
  ): string {
    const reference = String(nc.codigo_nc || nc.id || 'nc')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return `${reference || 'nc'}.pdf`;
  }

  /**
   * Cria uma URL pública apenas a partir de uma origem configurada e de um
   * grant assinado do servidor. O HTML do PDF recebe o QR como data URI, sem
   * qualquer download de rede durante a renderização do Chromium.
   */
  private async buildPublicValidationPresentation(
    nc: Pick<NonConformity, 'id' | 'company_id'>,
    documentCode: string,
  ): Promise<PublicValidationPresentation> {
    const portalOrigin = this.resolvePublicValidationPortalOrigin();
    if (!portalOrigin) {
      this.logger.warn({
        event: 'nonconformity_pdf_public_validation_unavailable',
        ncId: nc.id,
        reason: 'public_portal_origin_not_configured',
      });
      return { url: null, qrDataUri: null };
    }

    try {
      const token = await this.publicValidationGrantService.issueToken({
        code: documentCode,
        companyId: nc.company_id,
        documentId: nc.id,
        portal: 'nonconformity_public_validation',
        expiresInSeconds: PUBLIC_VALIDATION_TOKEN_TTL_SECONDS,
      });
      const validationUrl = new URL(
        `/validar/${encodeURIComponent(documentCode)}`,
        portalOrigin,
      );
      validationUrl.searchParams.set('token', token);
      const url = validationUrl.toString();
      const qrDataUri = await QRCode.toDataURL(url, {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 256,
        color: {
          dark: '#0F2036',
          light: '#FFFFFF',
        },
      });

      return { url, qrDataUri };
    } catch (error) {
      this.logger.warn({
        event: 'nonconformity_pdf_public_validation_unavailable',
        ncId: nc.id,
        companyId: nc.company_id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return { url: null, qrDataUri: null };
    }
  }

  private resolvePublicValidationPortalOrigin(): string | null {
    const configuredOrigins = [
      process.env.FRONTEND_URL,
      process.env.NEXT_PUBLIC_APP_URL,
      process.env.APP_URL,
    ];

    for (const candidate of configuredOrigins) {
      const value = String(candidate || '').trim();
      if (!value) {
        continue;
      }

      try {
        const parsed = new URL(value);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return parsed.origin;
        }
      } catch {
        // Tenta a próxima variável; nenhum valor é interpolado no HTML.
      }
    }

    return null;
  }

  /**
   * O renderer de PDF bloqueia rede externa por segurança. Logo, logos de
   * empresa precisam ser convertidos para data URI antes de entrar no HTML.
   */
  private async resolveCompanyLogoDataUri(
    storageKey: string,
    companyId: string,
  ): Promise<string | null> {
    const buffer = await this.documentStorageService.downloadFileBuffer(
      this.documentStorageService.referenceForExistingObject(
        storageKey,
        { resourceType: 'company', resourceId: companyId },
        'p1-document-storage-downloadFileBuffer',
      ),
    );
    if (buffer.length === 0 || buffer.length > MAX_COMPANY_LOGO_BYTES) {
      this.logger.warn(
        `Logo da empresa ignorado no PDF da NC: tamanho inválido (${buffer.length} bytes)`,
      );
      return null;
    }

    const mimeType = this.resolveSupportedImageMimeType(buffer);
    if (!mimeType) {
      this.logger.warn(
        'Logo da empresa ignorado no PDF da NC: formato de imagem não suportado',
      );
      return null;
    }

    return `data:${mimeType};base64,${buffer.toString('base64')}`;
  }

  private resolveSupportedImageMimeType(
    buffer: Buffer,
  ): 'image/png' | 'image/jpeg' | 'image/webp' | null {
    if (
      buffer.length >= 8 &&
      buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ) {
      return 'image/png';
    }
    if (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    ) {
      return 'image/jpeg';
    }
    if (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp';
    }
    return null;
  }

  private estimateDataUriBytes(value: string): number {
    const separatorIndex = value.indexOf(',');
    if (separatorIndex < 0) return 0;
    const base64Length = value
      .slice(separatorIndex + 1)
      .replace(/\s/g, '').length;
    const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((base64Length * 3) / 4) - padding);
  }

  /**
   * Resolve os anexos da NC em duas listas: fotos incorporáveis (data URIs
   * base64) e anexos não incorporados (texto descritivo). Todo anexo
   * registrado no formulário aparece de alguma forma no PDF final — imagem
   * incorporada, ou, quando não é possível/seguro incorporar (PDF de
   * evidência, imagem que falhou ao carregar, URL manual), ao menos como
   * item de texto — nunca desaparece silenciosamente do documento oficial.
   *
   * Segurança: NUNCA busca URL externa arbitrária (o Puppeteer já bloqueia
   * requisições de rede em `PdfService`, isto é defesa em profundidade contra
   * SSRF). Só duas origens são consideradas seguras para incorporação como
   * imagem:
   *  - `data:image/...` já embutido pelo cliente (captura de câmera);
   *  - referência de anexo governado (`gst:nc-attachment:...`) cujo fileKey
   *    aponta para o storage interno do próprio tenant — baixado via
   *    downloadFileBuffer, com o prefixo completo da própria NC (e obra,
   *    quando aplicável) conferido antes do download.
   * Qualquer outra URL manual (http/https digitado pelo usuário) nunca é
   * baixada — só listada como texto.
   */
  private async resolveAttachmentPresentation(
    nc: Pick<NonConformity, 'id' | 'anexos' | 'company_id' | 'site_id'>,
  ): Promise<{
    images: PdfImagePresentation[];
    unembeddedAttachments: string[];
  }> {
    const entries = Array.isArray(nc.anexos) ? nc.anexos : [];
    const images: PdfImagePresentation[] = [];
    const unembeddedAttachments: string[] = [];
    let embeddedImageBytes = 0;

    const addImage = (
      dataUri: string,
      label: string,
      buffer: Buffer,
    ): boolean => {
      if (images.length >= MAX_EMBEDDED_PHOTOS) {
        unembeddedAttachments.push(
          `${label} (foto não incorporada: limite de ${MAX_EMBEDDED_PHOTOS} fotos por PDF atingido)`,
        );
        return false;
      }
      if (embeddedImageBytes + buffer.length > MAX_EMBEDDED_IMAGE_BYTES) {
        unembeddedAttachments.push(
          `${label} (foto não incorporada: limite total de evidências visuais do PDF atingido)`,
        );
        return false;
      }

      images.push({
        dataUri,
        label,
        orientation: this.resolveImageOrientation(buffer),
      });
      embeddedImageBytes += buffer.length;
      return true;
    };

    for (const [index, rawEntry] of entries.entries()) {
      const entry = String(rawEntry || '').trim();
      if (!entry) continue;

      if (/^data:image\/(?:png|jpe?g|webp);base64,/i.test(entry)) {
        const sizeBytes = this.estimateDataUriBytes(entry);
        const label = `Foto anexada ${index + 1}`;
        if (sizeBytes === 0 || sizeBytes > MAX_EMBEDDED_IMAGE_BYTES) {
          unembeddedAttachments.push(
            `${label} (foto legada não incorporada: tamanho inválido para o PDF)`,
          );
          continue;
        }

        const encoded = entry.slice(entry.indexOf(',') + 1);
        const buffer = Buffer.from(encoded, 'base64');
        const mimeType = this.resolveSupportedImageMimeType(buffer);
        if (!mimeType) {
          unembeddedAttachments.push(
            `${label} (foto legada não incorporada: formato não suportado)`,
          );
          continue;
        }

        addImage(
          `data:${mimeType};base64,${buffer.toString('base64')}`,
          label,
          buffer,
        );
        continue;
      }

      const governed = this.parseGovernedAttachmentReference(entry);
      if (governed) {
        const label = governed.originalName || `Anexo governado ${index + 1}`;
        if (
          governed.mimeType.startsWith('image/') &&
          this.isExpectedAttachmentStorageKey(nc, governed.fileKey)
        ) {
          if (images.length >= MAX_EMBEDDED_PHOTOS) {
            unembeddedAttachments.push(
              `${label} (foto não incorporada: limite de ${MAX_EMBEDDED_PHOTOS} fotos por PDF atingido)`,
            );
            continue;
          }
          try {
            const buffer = await this.documentStorageService.downloadFileBuffer(
              this.documentStorageService.referenceForExistingObject(
                governed.fileKey,
                {
                  resourceType: 'nc-attachment',
                  resourceId: nc.id,
                },
                'p1-document-storage-downloadFileBuffer',
              ),
            );
            const mimeType = this.resolveSupportedImageMimeType(buffer);
            if (!mimeType) {
              unembeddedAttachments.push(
                `${label} (foto não incorporada: conteúdo não corresponde a uma imagem suportada)`,
              );
              continue;
            }
            addImage(
              `data:${mimeType};base64,${buffer.toString('base64')}`,
              label,
              buffer,
            );
          } catch (error) {
            this.logger.warn({
              event: 'nonconformity_governed_attachment_embed_failed',
              keyFingerprint: createHash('sha256')
                .update(governed.fileKey)
                .digest('hex')
                .slice(0, 16),
              errorName: error instanceof Error ? error.name : 'unknown_error',
            });
            unembeddedAttachments.push(
              `${label} (falha ao carregar a pré-visualização; disponível no storage oficial da não conformidade)`,
            );
          }
        } else {
          unembeddedAttachments.push(
            `${label} (arquivo ${governed.mimeType}, disponível no storage oficial da não conformidade)`,
          );
        }
        continue;
      }

      if (entry.startsWith('data:')) {
        unembeddedAttachments.push(
          `Anexo legado ${index + 1} não incorporado (formato não suportado)`,
        );
      } else {
        unembeddedAttachments.push(`Referência manual: ${entry}`);
      }
    }

    return { images, unembeddedAttachments };
  }

  private isExpectedAttachmentStorageKey(
    nc: Pick<NonConformity, 'id' | 'company_id' | 'site_id'>,
    fileKey: string,
  ): boolean {
    const basePrefix = `documents/${nc.company_id}/nonconformity-attachments/`;
    const directPrefix = `${basePrefix}${nc.id}/`;
    const sitePrefix = nc.site_id
      ? `${basePrefix}sites/${nc.site_id}/${nc.id}/`
      : null;

    return (
      fileKey.startsWith(directPrefix) ||
      Boolean(sitePrefix && fileKey.startsWith(sitePrefix))
    );
  }

  private resolveImageOrientation(
    buffer: Buffer,
  ): PdfImagePresentation['orientation'] {
    const dimensions = this.resolveImageDimensions(buffer);
    if (!dimensions || dimensions.width <= 0 || dimensions.height <= 0) {
      return 'unknown';
    }

    const ratio = dimensions.width / dimensions.height;
    if (ratio > 1.12) {
      return 'landscape';
    }
    if (ratio < 0.89) {
      return 'portrait';
    }
    return 'square';
  }

  private resolveImageDimensions(
    buffer: Buffer,
  ): { width: number; height: number } | null {
    if (
      buffer.length >= 24 &&
      buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ) {
      return {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
      };
    }

    if (
      buffer.length >= 4 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    ) {
      return this.resolveJpegDimensions(buffer);
    }

    if (
      buffer.length >= 30 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return this.resolveWebpDimensions(buffer);
    }

    return null;
  }

  private resolveJpegDimensions(
    buffer: Buffer,
  ): { width: number; height: number } | null {
    const startOfFrameMarkers = new Set([
      0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
      0xcf,
    ]);
    let offset = 2;

    while (offset + 3 < buffer.length) {
      while (offset < buffer.length && buffer[offset] !== 0xff) {
        offset += 1;
      }
      while (offset < buffer.length && buffer[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= buffer.length) {
        return null;
      }

      const marker = buffer[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9) {
        continue;
      }
      if (marker === 0xda || offset + 1 >= buffer.length) {
        return null;
      }

      const segmentLength = buffer.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buffer.length) {
        return null;
      }
      if (startOfFrameMarkers.has(marker) && segmentLength >= 7) {
        return {
          height: buffer.readUInt16BE(offset + 3),
          width: buffer.readUInt16BE(offset + 5),
        };
      }
      offset += segmentLength;
    }

    return null;
  }

  private resolveWebpDimensions(
    buffer: Buffer,
  ): { width: number; height: number } | null {
    const variant = buffer.subarray(12, 16).toString('ascii');
    if (variant === 'VP8X' && buffer.length >= 30) {
      return {
        width: 1 + buffer.readUIntLE(24, 3),
        height: 1 + buffer.readUIntLE(27, 3),
      };
    }

    if (variant === 'VP8L' && buffer.length >= 25 && buffer[20] === 0x2f) {
      const bits = buffer.readUInt32LE(21);
      return {
        width: 1 + (bits & 0x3fff),
        height: 1 + ((bits >>> 14) & 0x3fff),
      };
    }

    if (
      variant === 'VP8 ' &&
      buffer.length >= 30 &&
      buffer[23] === 0x9d &&
      buffer[24] === 0x01 &&
      buffer[25] === 0x2a
    ) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
      };
    }

    return null;
  }

  private parseGovernedAttachmentReference(
    value?: string | null,
  ): GovernedAttachmentReferencePayload | null {
    if (!value || !value.startsWith(GOVERNED_ATTACHMENT_REF_PREFIX)) {
      return null;
    }
    try {
      const encoded = value.slice(GOVERNED_ATTACHMENT_REF_PREFIX.length);
      const parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as GovernedAttachmentReferencePayload;
      if (
        parsed?.v !== 1 ||
        parsed?.kind !== 'governed-storage' ||
        typeof parsed.fileKey !== 'string' ||
        typeof parsed.mimeType !== 'string'
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private escapeHtml(value: unknown): string {
    if (value === null || value === undefined) {
      return '';
    }
    const str =
      value instanceof Date
        ? value.toISOString()
        : typeof value === 'string' ||
            typeof value === 'number' ||
            typeof value === 'boolean'
          ? String(value)
          : '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private formatCivilDate(
    value?: Date | string | null,
    fallback = '-',
  ): string {
    return formatNonConformityCivilDate(
      parseNonConformityCivilDate(value),
      fallback,
    );
  }

  private formatOperationDate(
    value?: Date | string | null,
    fallback = '-',
  ): string {
    return formatNonConformityCivilDate(
      parseNonConformityTimestampDate(value, PDF_TIME_ZONE),
      fallback,
    );
  }

  private formatDisplayDateTime(
    value?: Date | string | null,
    fallback = '-',
  ): string {
    if (!value) return fallback;
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) return fallback;
    return parsed.toLocaleString('pt-BR', { timeZone: PDF_TIME_ZONE });
  }

  private textOr(value?: string | null, fallback = '-'): string {
    const trimmed = String(value ?? '').trim();
    return trimmed ? trimmed : fallback;
  }

  /**
   * Remove um sufixo "· CNPJ 00.000.000/0000-00" da razão social quando ele
   * repete o CNPJ da própria empresa (já exibido na célula CNPJ).
   */
  private stripTrailingCnpj(
    razaoSocial?: string | null,
    cnpj?: string | null,
  ): string | null | undefined {
    const name = String(razaoSocial ?? '').trim();
    if (!name) return razaoSocial;
    const suffix = /\s*[·\-–|,]?\s*CNPJ\s*:?\s*([\d.\-/\s]+)\s*$/i.exec(name);
    if (!suffix) return name;
    const digits = String(cnpj ?? '').replace(/\D/g, '');
    const suffixDigits = suffix[1].replace(/\D/g, '');
    if (digits && suffixDigits && suffixDigits !== digits) return name;
    return name.slice(0, suffix.index).trim() || name;
  }

  private buildFooterTemplate(input: {
    documentCode: string;
    generatedAt: Date;
    isDraft?: boolean;
  }): string {
    return `
      <div style="width: 100%; font-size: 7pt; color: #64748B; padding: 0 15mm 2mm; box-sizing: border-box; font-family: 'Liberation Sans', 'DejaVu Sans', sans-serif;">
        <div style="border-top: 0.5pt solid #CBD5E1; padding-top: 1.5mm; display: flex; justify-content: space-between; align-items: flex-start; width: 100%;">
          <div>
            <div style="font-weight: 700; color: #0F172A;">Emitido pelo SGS</div>
            <div>Gerado em ${this.escapeHtml(this.formatDisplayDateTime(input.generatedAt))}${input.isDraft ? ' · Rascunho' : ''}</div>
          </div>
          <div style="text-align: right;">
            <div style="font-weight: 700; color: #0F172A;">Código: ${this.escapeHtml(input.documentCode)}</div>
            <div>Página <span class="pageNumber"></span> de <span class="totalPages"></span></div>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Renderizador institucional da NC (Variante B — SGS forte, conforme Seção 3
   * de docs/pdf-design-standard.md): faixa sólida industrialBlue (#1F4E79) no
   * cabeçalho em todas as páginas, logo em placa branca, cabeçalho de tabela
   * industrialBlue com texto branco, grade 0,5 pt (#CBD5E1), zero gradientes/sombras/badges/cards.
   */
  private renderNcFinalPdfHtml(input: {
    nc: NonConformity;
    documentCode: string;
    logoDataUri: string | null;
    images: PdfImagePresentation[];
    unembeddedAttachments: string[];
    isDraft?: boolean;
    authenticity: {
      verificationCode: string;
      generatedAt: Date;
      integrityMessage: string;
      url: string | null;
      qrDataUri: string | null;
    };
  }): string {
    const {
      nc,
      documentCode,
      logoDataUri,
      images,
      unembeddedAttachments,
      isDraft = false,
      authenticity,
    } = input;
    const esc = (v: unknown) => this.escapeHtml(v);
    const statusLabel = (value?: string | null) =>
      NC_STATUS_LABEL_PT[value || ''] || this.textOr(value);

    const renderKeyValueTable = (
      title: string,
      fields: Array<[string, string]>,
    ): string => {
      const rows: string[] = [];
      for (let i = 0; i < fields.length; i += 2) {
        const left = fields[i];
        const right = fields[i + 1];
        rows.push(`
          <tr>
            <td class="kv-cell">
              <div class="kv-label">${esc(left[0])}</div>
              <div class="kv-value">${esc(left[1])}</div>
            </td>
            <td class="kv-cell">
              ${
                right
                  ? `<div class="kv-label">${esc(right[0])}</div><div class="kv-value">${esc(right[1])}</div>`
                  : ''
              }
            </td>
          </tr>
        `);
      }
      return `
        <table class="data-table">
          <thead>
            <tr>
              <th colspan="2">${esc(title)}</th>
            </tr>
          </thead>
          <tbody>
            ${rows.join('')}
          </tbody>
        </table>
      `;
    };

    const narrativeBlock = (title: string, content?: string | null) => `
      <table class="data-table">
        <thead>
          <tr>
            <th>${esc(title)}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="narrative-cell">${esc(this.textOr(content))}</td>
          </tr>
        </tbody>
      </table>
    `;

    const listOrDash = (values?: string[] | null) =>
      values && values.length > 0 ? values.join(', ') : '-';

    const hasImediata = Boolean(
      nc.acao_imediata_descricao ||
      nc.acao_imediata_responsavel ||
      nc.acao_imediata_data ||
      nc.acao_imediata_status,
    );
    const hasDefinitiva = Boolean(
      nc.acao_definitiva_descricao ||
      nc.acao_definitiva_responsavel ||
      nc.acao_definitiva_recursos ||
      nc.acao_definitiva_prazo ||
      nc.acao_definitiva_data_prevista,
    );
    const hasPreventiva = Boolean(
      nc.acao_preventiva_medidas ||
      nc.acao_preventiva_treinamento ||
      nc.acao_preventiva_revisao_procedimento ||
      nc.acao_preventiva_melhoria_processo ||
      nc.acao_preventiva_epc_epi,
    );

    const photosHtml =
      images.length > 0
        ? `
          <section class="pdf-section photo-section">
            <table class="data-table section-band">
              <thead>
                <tr>
                  <th>Evidências fotográficas</th>
                </tr>
              </thead>
            </table>
            <div class="photo-grid">
              ${images
                .map(
                  (img) => `
                <figure class="photo-item photo-item--${esc(img.orientation)}">
                  <img src="${esc(img.dataUri)}" alt="${esc(img.label)}" />
                  <figcaption>${esc(img.label)}</figcaption>
                </figure>
              `,
                )
                .join('')}
            </div>
          </section>
        `
        : '';

    const unembeddedAttachmentsHtml =
      unembeddedAttachments.length > 0
        ? `
          <section class="pdf-section attachment-section">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${images.length > 0 ? 'Outros anexos (não incorporados)' : 'Anexos referenciados (não incorporados)'}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td class="narrative-cell">
                    <ul class="attachment-list">
                      ${unembeddedAttachments.map((item) => `<li>${esc(item)}</li>`).join('')}
                    </ul>
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        `
        : '';

    const rawCompanyCnpj = this.textOr(nc.company?.cnpj);
    const companyCnpjDigits = rawCompanyCnpj.replace(/\D/g, '');
    const companyCnpj =
      companyCnpjDigits.length === 14
        ? companyCnpjDigits.replace(
            /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
            '$1.$2.$3/$4-$5',
          )
        : rawCompanyCnpj;
    // Somente a razão social: o CNPJ tem célula própria e não é repetido em EMPRESA.
    const companyName = this.textOr(
      this.stripTrailingCnpj(nc.company?.razao_social, nc.company?.cnpj),
    );
    const emissionDateTime = this.formatDisplayDateTime(
      authenticity.generatedAt,
    );

    const identificationFields: Array<[string, string]> = [
      ['Empresa', companyName],
      ['CNPJ', companyCnpj],
      ['Unidade/Site', this.textOr(nc.site?.nome)],
      ['Local/Setor', this.textOr(nc.local_setor_area)],
      ['Código', this.textOr(nc.codigo_nc)],
      ['Tipo', this.textOr(nc.tipo)],
      ['Data de identificação', this.formatCivilDate(nc.data_identificacao)],
      ['Status', statusLabel(nc.status)],
      ['Atividade envolvida', this.textOr(nc.atividade_envolvida)],
      ['Responsável pela área', this.textOr(nc.responsavel_area)],
      ['Auditor/Técnico responsável', this.textOr(nc.auditor_responsavel)],
      ['Classificação', listOrDash(nc.classificacao)],
    ];
    if (nc.checklist) {
      identificationFields.push([
        'Checklist de origem',
        this.textOr(nc.checklist.titulo),
      ]);
    }

    const verificationFields: Array<[string, string]> = [
      ['Resultado da verificação', this.textOr(nc.verificacao_resultado)],
      ['Responsável pela verificação', this.textOr(nc.verificacao_responsavel)],
      ['Data da verificação', this.formatCivilDate(nc.verificacao_data)],
      ['Status atual', statusLabel(nc.status)],
    ];
    if (nc.closed_at) {
      verificationFields.push([
        'Data de encerramento',
        this.formatOperationDate(nc.closed_at),
      ]);
    }
    if (nc.resolved_by) {
      verificationFields.push([
        'Usuário que encerrou',
        this.textOr(nc.resolved_by_user?.nome || nc.resolved_by),
      ]);
    }

    const draftWatermarkHtml = isDraft
      ? '<div class="draft-watermark">RASCUNHO</div>'
      : '';

    return `
      <!DOCTYPE html>
      <html lang="pt-BR">
        <head>
          <meta charset="utf-8" />
          <style>
            @page { size: A4; margin: 12mm 15mm 22mm 15mm; }
            * { box-sizing: border-box; }
            :root {
              --brand: #1F4E79;
              --ink: #0F172A;
              --text-secondary: #334155;
              --text-muted: #64748B;
              --border: #CBD5E1;
              --surface: #FFFFFF;
              --thead-bg: #1F4E79;
              --thead-ink: #FFFFFF;
            }
            html, body {
              margin: 0;
              padding: 0;
              background: var(--surface);
              color: var(--ink);
              font-family: "Liberation Sans", "DejaVu Sans", sans-serif;
              font-size: 9pt;
              line-height: 1.4;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            h1, h2, h3, p { margin: 0; }

            .draft-watermark {
              position: fixed;
              top: 42%;
              left: 0;
              width: 100%;
              text-align: center;
              font-size: 64pt;
              font-weight: 700;
              color: #94A3B8;
              opacity: 0.14;
              transform: rotate(-35deg);
              pointer-events: none;
              z-index: 0;
            }

            /* Shell com thead repetido garante cabeçalho institucional em todas as páginas (R6) */
            .doc-shell {
              width: 100%;
              border-collapse: collapse;
              position: relative;
              z-index: 1;
            }
            .doc-shell > thead { display: table-header-group; }
            .doc-shell > thead > tr > td { padding: 0 0 4.5mm 0; }
            .doc-shell > tbody > tr > td { padding: 0; }

            /* Variante B (SGS forte): faixa sólida industrialBlue (#1F4E79), texto branco, logo em placa branca */
            .doc-header {
              background: var(--brand);
              padding: 3mm 4mm;
              display: flex;
              align-items: center;
              justify-content: space-between;
              gap: 5mm;
            }
            .header-left {
              display: flex;
              align-items: center;
              gap: 4mm;
              min-width: 0;
              flex: 1 1 auto;
            }
            .header-logo-slot {
              flex: 0 0 auto;
              max-width: 48mm;
              max-height: 17mm;
              display: flex;
              align-items: center;
            }
            .header-logo-plate {
              background: #FFFFFF;
              padding: 1.4mm 2.2mm;
              display: flex;
              align-items: center;
              justify-content: center;
            }
            .header-logo {
              max-width: 45mm;
              max-height: 14mm;
              width: auto;
              height: auto;
              object-fit: contain;
              display: block;
            }
            .header-company-fallback {
              font-size: 9.5pt;
              font-weight: 700;
              color: #FFFFFF;
              max-width: 45mm;
              line-height: 1.2;
              overflow-wrap: anywhere;
            }
            .header-title-block {
              min-width: 0;
              flex: 1 1 auto;
            }
            .header-title-block h1 {
              font-size: 13.5pt;
              font-weight: 700;
              color: #FFFFFF;
              line-height: 1.18;
              letter-spacing: -0.01em;
            }
            .header-meta {
              margin-top: 1mm;
              font-size: 7.5pt;
              color: #E2E8F0;
              line-height: 1.3;
            }
            .header-status-box {
              flex: 0 0 auto;
              text-align: right;
              font-size: 7.5pt;
              color: #E2E8F0;
              line-height: 1.35;
            }
            .header-status-box strong {
              display: block;
              color: #FFFFFF;
              font-size: 8pt;
            }

            .section-band { margin-bottom: 2mm; }
            .section-heading {
              font-size: 10pt;
              font-weight: 700;
              color: var(--ink);
              margin: 5mm 0 2mm;
              padding-bottom: 1mm;
              border-bottom: 0.5pt solid var(--border);
              break-after: avoid;
              page-break-after: avoid;
            }

            .data-table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 4mm;
              table-layout: fixed;
            }
            .data-table thead { display: table-header-group; }
            .data-table tr { break-inside: avoid; page-break-inside: avoid; }
            .data-table th {
              background: var(--thead-bg);
              color: var(--thead-ink);
              border: 0.5pt solid var(--border);
              padding: 1.8mm 2.8mm;
              font-size: 8pt;
              font-weight: 700;
              text-transform: uppercase;
              letter-spacing: 0.02em;
              text-align: left;
            }
            .data-table td {
              background: var(--surface);
              border: 0.5pt solid var(--border);
              padding: 2mm 2.8mm;
              vertical-align: top;
              overflow-wrap: anywhere;
            }
            .kv-cell { width: 50%; }
            .kv-label {
              font-size: 7pt;
              font-weight: 700;
              color: var(--text-muted);
              text-transform: uppercase;
              letter-spacing: 0.02em;
            }
            .kv-value {
              margin-top: 0.7mm;
              font-size: 8.8pt;
              color: var(--ink);
              white-space: pre-wrap;
              overflow-wrap: anywhere;
            }
            .narrative-cell {
              font-size: 8.8pt;
              color: var(--ink);
              white-space: pre-wrap;
              overflow-wrap: anywhere;
            }

            .pdf-section { break-inside: auto; page-break-inside: auto; }
            .photo-card, .attachment-card { break-inside: auto; page-break-inside: auto; }
            .photo-grid {
              display: grid;
              grid-template-columns: repeat(2, minmax(0, 1fr));
              gap: 3mm;
              margin-bottom: 4mm;
            }
            .photo-item {
              margin: 0;
              min-width: 0;
              border: 0.5pt solid var(--border);
              padding: 1.5mm;
              background: #FFFFFF;
              break-inside: avoid;
              page-break-inside: avoid;
            }
            .photo-item img {
              width: 100%;
              height: 48mm;
              object-fit: contain;
              display: block;
              background: #FFFFFF;
            }
            .photo-item--portrait { grid-column: span 2; }
            .photo-item--portrait img { height: 94mm; }
            .photo-item figcaption {
              font-size: 7pt;
              color: var(--text-muted);
              text-align: center;
              margin-top: 1mm;
            }

            .attachment-list { margin: 0; padding-left: 4mm; font-size: 8.5pt; color: var(--ink); }
            .attachment-list li { margin-bottom: 1mm; }

            .closing-block {
              margin-top: 4mm;
              break-inside: avoid;
              page-break-inside: avoid;
            }
            .closing-table {
              width: 100%;
              border-collapse: collapse;
              table-layout: fixed;
            }
            .closing-table th {
              background: var(--thead-bg);
              color: var(--thead-ink);
              border: 0.5pt solid var(--border);
              padding: 1.8mm 2.8mm;
              font-size: 8pt;
              font-weight: 700;
              text-transform: uppercase;
              text-align: left;
            }
            .closing-table td {
              background: #FFFFFF;
              border: 0.5pt solid var(--border);
              padding: 2.5mm 3mm;
              vertical-align: top;
            }
            .sign-col { width: 52%; }
            .auth-col { width: 48%; }
            .sign-entry {
              padding: 1.8mm 0;
              border-bottom: 0.5pt solid var(--border);
            }
            .sign-entry:first-child { padding-top: 0; }
            .sign-entry:last-child { border-bottom: 0; padding-bottom: 0; }
            .sign-role {
              font-size: 7pt;
              font-weight: 700;
              color: var(--text-muted);
              text-transform: uppercase;
            }
            .sign-name {
              font-size: 8.8pt;
              font-weight: 700;
              color: var(--ink);
              margin-top: 0.5mm;
            }
            .sign-meta {
              font-size: 7pt;
              color: var(--text-secondary);
              margin-top: 0.4mm;
            }
            .auth-content {
              display: flex;
              gap: 2.8mm;
              align-items: flex-start;
            }
            .auth-qr {
              flex: 0 0 23mm;
              width: 23mm;
              height: 23mm;
              background: #FFFFFF;
              border: 0.5pt solid var(--border);
              padding: 0.8mm;
            }
            .auth-qr img { display: block; width: 100%; height: 100%; }
            .auth-copy { flex: 1; min-width: 0; }
            .auth-code {
              font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
              font-size: 8pt;
              font-weight: 700;
              color: var(--ink);
              overflow-wrap: anywhere;
            }
            .auth-meta {
              font-size: 7pt;
              color: var(--text-secondary);
              margin-top: 1mm;
              overflow-wrap: anywhere;
            }
            .validation-label {
              font-size: 7pt;
              font-weight: 700;
              color: var(--ink);
              margin-top: 1.4mm;
            }
            .validation-url {
              display: block;
              font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
              font-size: 6.6pt;
              color: var(--ink);
              margin-top: 0.5mm;
              text-decoration: underline;
              overflow-wrap: anywhere;
              word-break: break-all;
            }
            .validation-unavailable {
              font-size: 7pt;
              color: var(--text-secondary);
              margin-top: 1.4mm;
            }
            .doc-validity-note {
              font-size: 7.2pt;
              font-weight: 700;
              color: var(--ink);
              margin-top: 1.6mm;
              padding-top: 1.2mm;
              border-top: 0.5pt solid var(--border);
            }
          </style>
        </head>
        <body>
          ${draftWatermarkHtml}
          <table class="doc-shell">
            <thead>
              <tr>
                <td>
                  <header class="doc-header">
                    <div class="header-left">
                      <div class="header-logo-slot">
                        ${
                          logoDataUri
                            ? `<div class="header-logo-plate"><img class="header-logo" src="${esc(logoDataUri)}" alt="Logo da empresa" /></div>`
                            : `<div class="header-company-fallback">${esc(companyName)}</div>`
                        }
                      </div>
                      <div class="header-title-block">
                        <h1>Relatório de Não Conformidade</h1>
                        <div class="header-meta">Nº ${esc(this.textOr(nc.codigo_nc))} · Rev. 1 · Emissão: ${esc(emissionDateTime)}</div>
                      </div>
                    </div>
                    <div class="header-status-box">
                      <strong>${esc(statusLabel(nc.status))}</strong>
                      <span>${isDraft ? 'Rascunho' : 'Documento final'}</span>
                    </div>
                  </header>
                </td>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  ${renderKeyValueTable('Identificação', identificationFields)}

                  ${narrativeBlock('Descrição do desvio', nc.descricao)}
                  ${narrativeBlock('Evidência observada', nc.evidencia_observada)}
                  ${narrativeBlock('Condição insegura', nc.condicao_insegura)}
                  ${nc.ato_inseguro ? narrativeBlock('Ato inseguro', nc.ato_inseguro) : ''}

                  ${renderKeyValueTable('Requisito e risco', [
                    [
                      'Norma regulamentadora (NR)',
                      this.textOr(nc.requisito_nr),
                    ],
                    ['Item do requisito', this.textOr(nc.requisito_item)],
                    ['Procedimento', this.textOr(nc.requisito_procedimento)],
                    ['Política', this.textOr(nc.requisito_politica)],
                    ['Perigo', this.textOr(nc.risco_perigo)],
                    ['Risco associado', this.textOr(nc.risco_associado)],
                    ['Consequências', listOrDash(nc.risco_consequencias)],
                    ['Nível de risco', this.textOr(nc.risco_nivel)],
                    ['Causa', listOrDash(nc.causa)],
                    ['Causa (outro)', this.textOr(nc.causa_outro)],
                  ])}

                  ${
                    hasImediata
                      ? renderKeyValueTable('Ação corretiva imediata', [
                          [
                            'Medida adotada',
                            this.textOr(nc.acao_imediata_descricao),
                          ],
                          [
                            'Responsável',
                            this.textOr(nc.acao_imediata_responsavel),
                          ],
                          [
                            'Data da ação',
                            this.formatCivilDate(nc.acao_imediata_data),
                          ],
                          [
                            'Status',
                            this.textOr(nc.acao_imediata_status, 'Pendente'),
                          ],
                        ])
                      : ''
                  }
                  ${
                    hasDefinitiva
                      ? renderKeyValueTable('Ação corretiva definitiva', [
                          [
                            'Descrição detalhada',
                            this.textOr(nc.acao_definitiva_descricao),
                          ],
                          [
                            'Responsável pela execução',
                            this.textOr(nc.acao_definitiva_responsavel),
                          ],
                          [
                            'Prazo para implementação',
                            this.formatCivilDate(nc.acao_definitiva_prazo),
                          ],
                          [
                            'Data prevista de conclusão',
                            this.formatCivilDate(
                              nc.acao_definitiva_data_prevista,
                            ),
                          ],
                          [
                            'Recursos necessários',
                            this.textOr(nc.acao_definitiva_recursos),
                          ],
                        ])
                      : ''
                  }
                  ${
                    hasPreventiva
                      ? renderKeyValueTable('Ação preventiva', [
                          [
                            'Medidas para evitar reincidência',
                            this.textOr(nc.acao_preventiva_medidas),
                          ],
                          [
                            'Treinamento necessário',
                            this.textOr(nc.acao_preventiva_treinamento),
                          ],
                          [
                            'Revisão de procedimento',
                            this.textOr(
                              nc.acao_preventiva_revisao_procedimento,
                            ),
                          ],
                          [
                            'Melhoria de processo',
                            this.textOr(nc.acao_preventiva_melhoria_processo),
                          ],
                          [
                            'Implementação de EPC/EPI',
                            this.textOr(nc.acao_preventiva_epc_epi),
                          ],
                        ])
                      : ''
                  }

                  ${renderKeyValueTable('Verificação e encerramento', verificationFields)}
                  ${nc.verificacao_evidencias ? narrativeBlock('Evidências da verificação', nc.verificacao_evidencias) : ''}
                  ${nc.observacoes_gerais ? narrativeBlock('Observações gerais', nc.observacoes_gerais) : ''}

                  ${photosHtml}
                  ${unembeddedAttachmentsHtml}

                  <section class="closing-block">
                    <table class="closing-table">
                      <thead>
                        <tr>
                          <th class="sign-col">Assinaturas e responsáveis</th>
                          <th class="auth-col">Verificação do documento</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td class="sign-col">
                            <div class="sign-entry">
                              <div class="sign-role">Responsável da área</div>
                              <div class="sign-name">${esc(this.textOr(nc.assinatura_responsavel_area || nc.responsavel_area))}</div>
                              <div class="sign-meta">Confirmação documental</div>
                            </div>
                            <div class="sign-entry">
                              <div class="sign-role">Técnico/Auditor</div>
                              <div class="sign-name">${esc(this.textOr(nc.assinatura_tecnico_auditor || nc.auditor_responsavel))}</div>
                              <div class="sign-meta">Confirmação documental</div>
                            </div>
                            <div class="sign-entry">
                              <div class="sign-role">Gestão</div>
                              <div class="sign-name">${esc(this.textOr(nc.assinatura_gestao))}</div>
                              <div class="sign-meta">Confirmação documental</div>
                            </div>
                          </td>
                          <td class="auth-col">
                            <div class="auth-content">
                              ${
                                authenticity.qrDataUri
                                  ? `<div class="auth-qr"><img src="${esc(authenticity.qrDataUri)}" alt="QR Code para validação pública" /></div>`
                                  : ''
                              }
                              <div class="auth-copy">
                                <div class="auth-code">Código: ${esc(documentCode)}</div>
                                <div class="auth-code">Verificação: ${esc(authenticity.verificationCode)}</div>
                                <div class="auth-meta">${esc(authenticity.integrityMessage)}</div>
                                <div class="auth-meta">Emitido em ${esc(emissionDateTime)}</div>
                                ${
                                  authenticity.url
                                    ? `<div class="validation-label">Validar no portal público:</div><a class="validation-url" href="${esc(authenticity.url)}">${esc(authenticity.url)}</a>`
                                    : '<div class="validation-unavailable">A validação pública não foi incorporada porque a origem segura do portal não está configurada.</div>'
                                }
                              </div>
                            </div>
                            <div class="doc-validity-note">${isDraft ? 'Rascunho — prévia não oficial' : 'Documento final emitido pelo SGS'}</div>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </section>
                </td>
              </tr>
            </tbody>
          </table>
        </body>
      </html>
    `;
  }
}
