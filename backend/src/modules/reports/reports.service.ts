import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Apr } from '../aprs/entities/apr.entity';
import { Checklist } from '../checklists/entities/checklist.entity';
import { Report } from './entities/report.entity';
import { PdfService } from '../../shared/services/pdf.service';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { TenantService } from '../../shared/tenant/tenant.service';
import { resolveSiteAccessScopeFromTenantService } from '../../shared/tenant/site-access-scope.util';
import { Company } from '../companies/entities/company.entity';
import { DocumentGovernanceService } from '../document-registry/document-governance.service';
import { DocumentRegistryService } from '../document-registry/document-registry.service';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import {
  extractCompanyCnpj,
  resolveCompanyNameWithoutCnpj,
} from '../../shared/services/pdf-standard-jspdf';
import QRCode from 'qrcode';
import { Dds } from '../dds/entities/dds.entity';
import { Epi } from '../epis/entities/epi.entity';
import { Pt } from '../pts/entities/pt.entity';
import { Training } from '../trainings/entities/training.entity';
import { storageKeyFingerprint } from '../../shared/storage/storage-compensation.util';
import {
  normalizeOffsetPagination,
  OffsetPage,
  toOffsetPage,
} from '../../shared/utils/offset-pagination.util';
import * as fs from 'fs';
import * as path from 'path';

/** CNPJ no formato 00.000.000/0000-00 (mesmo formato do template frontend). */
function formatCnpjDisplay(value?: string | null): string {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length !== 14) return String(value ?? '').trim();
  return digits.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    '$1.$2.$3/$4-$5',
  );
}

function resolveMonthlyStatusSignal(
  expiredEpis: number,
  operationalTotal: number,
): string {
  if (expiredEpis > 0) return 'Atenção';
  return operationalTotal >= 25 ? 'Ativa' : 'Estável';
}

function resolveMonthlyStatusTone(
  expiredEpis: number,
  operationalTotal: number,
): string {
  if (expiredEpis > 0) return 'danger';
  return operationalTotal >= 25 ? 'success' : 'info';
}

function resolveMonthlySummaryText(
  expiredEpis: number,
  operationalTotal: number,
): string {
  if (expiredEpis > 0) {
    return 'Há itens vencidos que exigem tratamento prioritário e acompanhamento técnico.';
  }
  if (operationalTotal >= 25) {
    return 'O período registrou boa tração operacional e volume consistente de evidências.';
  }
  return 'O período manteve operação regular, com volume controlado e sem alertas críticos.';
}

function describeMonthlyIndicator(
  count: number,
  whenPresent: string,
  whenAbsent: string,
): string {
  return count > 0 ? whenPresent : whenAbsent;
}

type MonthlyReportStats = {
  aprs_count: number;
  pts_count: number;
  dds_count: number;
  checklists_count: number;
  trainings_count: number;
  epis_expired_count: number;
};

type MonthlyReportDateColumn =
  | 'data_inicio'
  | 'data_hora_inicio'
  | 'data'
  | 'data_conclusao'
  | 'validade_ca';

type MonthRange = {
  monthStart: string;
  nextMonth: string;
};

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;

  const error = new Error('Geração de PDF cancelada após o timeout.');
  error.name = 'AbortError';
  throw error;
}

export type ReportPdfAccessAvailability =
  'not_emitted' | 'ready' | 'registered_without_signed_url';

export type ReportPdfAccessResponse = {
  entityId: string;
  hasFinalPdf: boolean;
  availability: ReportPdfAccessAvailability;
  message: string;
  degraded: boolean;
  fileKey: string | null;
  folderPath: string | null;
  originalName: string | null;
  fileHash: string | null;
  documentCode: string | null;
  url: string | null;
};

export type GeneratedReportArtifact = {
  buffer: Buffer;
  report: Report;
  documentCode: string;
  originalName: string;
  title: string;
};

const MONTHLY_REPORT_DATE_COLUMNS = new Set<MonthlyReportDateColumn>([
  'data_inicio',
  'data_hora_inicio',
  'data',
  'data_conclusao',
  'validade_ca',
]);
const MONTHLY_REPORT_VALIDATION_TTL_SECONDS = 30 * 24 * 60 * 60;

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);
  private monthlyReportTemplate: string;

  constructor(
    @InjectRepository(Report)
    private readonly reportRepository: Repository<Report>,
    @InjectRepository(Apr)
    private readonly aprsRepository: Repository<Apr>,
    @InjectRepository(Checklist)
    private readonly checklistsRepository: Repository<Checklist>,
    @InjectRepository(Dds)
    private readonly ddsRepository: Repository<Dds>,
    @InjectRepository(Epi)
    private readonly episRepository: Repository<Epi>,
    @InjectRepository(Pt)
    private readonly ptsRepository: Repository<Pt>,
    @InjectRepository(Training)
    private readonly trainingsRepository: Repository<Training>,
    private readonly pdfService: PdfService,
    private readonly documentStorageService: DocumentStorageService,
    private readonly documentGovernanceService: DocumentGovernanceService,
    private readonly documentRegistryService: DocumentRegistryService,
    private readonly tenantService: TenantService,
    private readonly publicValidationGrantService: PublicValidationGrantService,
    @InjectRepository(Company)
    private readonly companyRepository: Repository<Company>,
  ) {
    this.loadTemplates();
  }

  /**
   * Código documental + token de validação pública (grant) do relatório
   * mensal. O código é determinístico (o mesmo do PDF final governado),
   * então o token vale antes e depois da emissão.
   */
  async getValidationContext(
    id: string,
  ): Promise<{ documentCode: string; token: string | null }> {
    const report = await this.findOne(id);
    const documentCode = this.buildMonthlyReportDocumentCode(report);
    let token: string | null = null;

    try {
      token = await this.publicValidationGrantService.issueToken({
        code: documentCode,
        companyId: report.company_id,
        portal: 'report_public_validation',
        documentId: report.id,
      });
    } catch (error) {
      this.logger.warn({
        event: 'report_validation_token_unavailable',
        reportId: report.id,
        companyId: report.company_id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }

    return { documentCode, token };
  }

  private resolveMonthlyReportPortalOrigin(): string | null {
    for (const candidate of [
      process.env.FRONTEND_URL,
      process.env.NEXT_PUBLIC_APP_URL,
      process.env.APP_URL,
    ]) {
      const value = String(candidate || '').trim();
      if (!value) continue;

      try {
        const parsed = new URL(value);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return parsed.origin;
        }
      } catch {
        // Tenta a próxima origem configurada sem interpolar seu valor no PDF.
      }
    }

    return null;
  }

  private async buildMonthlyReportValidationMarkup(
    report: Pick<Report, 'id' | 'company_id' | 'ano' | 'mes'>,
  ): Promise<string> {
    const documentCode = this.buildMonthlyReportDocumentCode(report);
    const portalOrigin = this.resolveMonthlyReportPortalOrigin();
    let qrMarkup = '';
    let validationUrlText = '';

    if (portalOrigin) {
      try {
        const token = await this.publicValidationGrantService.issueToken({
          code: documentCode,
          companyId: report.company_id,
          documentId: report.id,
          portal: 'report_public_validation',
          expiresInSeconds: MONTHLY_REPORT_VALIDATION_TTL_SECONDS,
        });
        const validationUrl = new URL(
          `/validar/${encodeURIComponent(documentCode)}`,
          portalOrigin,
        );
        validationUrlText = new URL(
          `/validar/${encodeURIComponent(documentCode)}`,
          portalOrigin,
        ).toString();
        validationUrl.searchParams.set('token', token);
        const qrDataUri = await QRCode.toDataURL(validationUrl.toString(), {
          errorCorrectionLevel: 'M',
          margin: 1,
          width: 256,
          color: { dark: '#0F172A', light: '#FFFFFF' },
        });
        qrMarkup = `<img class="validation-qr" src="${this.escapeHtml(qrDataUri)}" alt="QR Code de validação pública" />`;
      } catch (error) {
        this.logger.warn({
          event: 'report_pdf_public_validation_unavailable',
          reportId: report.id,
          errorName: error instanceof Error ? error.name : 'unknown_error',
        });
      }
    } else {
      this.logger.warn({
        event: 'report_pdf_public_validation_unavailable',
        reportId: report.id,
        reason: 'public_portal_origin_not_configured',
      });
    }

    const urlMarkup = validationUrlText
      ? `<span class="validation-url">${this.escapeHtml(validationUrlText)}</span>`
      : '';
    return `<div class="validation-inline">${qrMarkup}<div class="validation-copy"><strong>Código de validação: ${this.escapeHtml(documentCode)}</strong><span>Confira a autenticidade no portal público do SGS.</span>${urlMarkup}</div></div>`;
  }

  private getTenantContextOrThrow(): {
    companyId: string;
    siteId?: string;
    siteScope: 'single' | 'all';
    isSuperAdmin: boolean;
  } {
    const scope = resolveSiteAccessScopeFromTenantService(
      this.tenantService,
      'relatorios',
    );

    return {
      companyId: scope.companyId,
      siteId: scope.siteId,
      siteScope: scope.siteScope,
      isSuperAdmin: scope.isSuperAdmin,
    };
  }

  private resolveMonthlyTemplatePath(): string | null {
    const fileName = 'monthly-report.template.html';
    const candidates = [
      path.join(__dirname, 'templates', fileName),
      path.join(process.cwd(), 'dist', 'reports', 'templates', fileName),
      path.join(process.cwd(), 'src', 'reports', 'templates', fileName),
      path.join(
        process.cwd(),
        'backend',
        'src',
        'reports',
        'templates',
        fileName,
      ),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  private buildFallbackMonthlyTemplate(): string {
    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>Relatório Mensal de SST — SGS</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm 18mm; }
    *, *::before, *::after { box-sizing: border-box; }
    body { font-family: "Liberation Sans", "DejaVu Sans", sans-serif; color: #0F172A; margin: 0; padding: 0; background: #FFFFFF; font-size: 9pt; line-height: 1.38; }
    .doc-header { background: #1F4E79; color: #FFFFFF; padding: 3mm 4mm; display: flex; align-items: center; justify-content: space-between; gap: 4mm; margin-bottom: 4.5mm; }
    .header-logo-plate { background: #FFFFFF; padding: 1.2mm 2mm; }
    .header-logo-plate img { max-width: 42mm; max-height: 13mm; object-fit: contain; display: block; }
    .header-company-fallback { font-size: 9pt; font-weight: 700; color: #FFFFFF; }
    .header-title-block h1 { font-size: 13.5pt; font-weight: 700; margin: 0; color: #FFFFFF; }
    .header-meta { font-size: 7.5pt; color: #E2E8F0; margin-top: 1mm; }
    .section { margin-bottom: 4.5mm; break-inside: avoid; }
    .section-bar { background: #1F4E79; color: #FFFFFF; font-size: 8.5pt; font-weight: 700; text-transform: uppercase; padding: 1.8mm 3mm; }
    .meta-table, .data-table { width: 100%; border-collapse: collapse; border: 0.5pt solid #CBD5E1; }
    .meta-table td, .data-table td { border: 0.5pt solid #CBD5E1; padding: 1.8mm 2.8mm; vertical-align: top; overflow-wrap: anywhere; }
    .data-table th { background: #1F4E79; color: #FFFFFF; font-size: 7.6pt; text-transform: uppercase; text-align: left; padding: 2mm 2.8mm; border: 0.5pt solid #1F4E79; }
    .meta-label { display: block; font-size: 7pt; font-weight: 700; text-transform: uppercase; color: #64748B; }
    .meta-value { display: block; font-size: 8.8pt; font-weight: 600; color: #0F172A; }
    .tone-success { color: #166534; }
    .tone-warning { color: #B45309; }
    .tone-danger { color: #B91C1C; }
    .narrative-box, .validation-box { border: 0.5pt solid #CBD5E1; border-top: 0; padding: 2.5mm 3mm; overflow-wrap: anywhere; word-break: break-word; }
    .narrative-box { white-space: pre-wrap; color: #334155; }
    .validation-inline { display: flex; align-items: center; gap: 3.5mm; margin-top: 2mm; }
    .validation-qr { width: 17mm; height: 17mm; }
    .validation-url { font-family: "Liberation Mono", "DejaVu Sans Mono", monospace; font-size: 6.8pt; color: #0F172A; overflow-wrap: anywhere; }
  </style>
</head>
<body>
  <div class="doc-header">
    {{logo_block}}
    <div class="header-title-block">
      <h1>RELATÓRIO MENSAL DE SST</h1>
      <div class="header-meta">Código: {{documentCode}} · Período: {{periodo}} · Emitido em {{dataEmissao}}</div>
    </div>
    <div class="header-status-box"><strong>{{status_signal}}</strong></div>
  </div>
  <div class="section">
    <div class="section-bar">Identificação do relatório</div>
    <table class="meta-table">
      <tr><td><span class="meta-label">Empresa</span><span class="meta-value">{{companyName}}</span></td><td><span class="meta-label">CNPJ</span><span class="meta-value">{{companyCnpj}}</span></td></tr>
      <tr><td><span class="meta-label">Documento</span><span class="meta-value">{{documentTitle}}</span></td><td><span class="meta-label">Período</span><span class="meta-value">{{periodo}}</span></td></tr>
      <tr><td><span class="meta-label">Emissão</span><span class="meta-value">{{dataEmissao}}</span></td><td><span class="meta-label">Status</span><span class="meta-value tone-{{status_tone}}">{{status_signal}}</span></td></tr>
      <tr><td><span class="meta-label">Registros operacionais</span><span class="meta-value tone-{{operational_tone}}">{{operational_total}}</span></td><td><span class="meta-label">Resumo do período</span><span class="meta-value">{{executive_summary_text}}</span></td></tr>
    </table>
  </div>
  <div class="section">
    <div class="section-bar">Indicadores consolidados do período</div>
    <table class="data-table">
      <thead><tr><th>Indicador</th><th>Quantidade</th><th>Situação</th></tr></thead>
      <tbody>{{stats_cards}}</tbody>
    </table>
  </div>
  <div class="section">
    <div class="section-bar">Análise do período</div>
    <div class="narrative-box">{{analise_executiva}}</div>
  </div>
  <div class="section">
    <div class="section-bar">Validação e autenticidade</div>
    <div class="validation-box"><div>{{governance_note}}</div>{{validation_block}}</div>
  </div>
</body>
</html>`;
  }

  private loadTemplates() {
    try {
      const templatePath = this.resolveMonthlyTemplatePath();
      if (!templatePath) {
        this.logger.warn(
          'Template mensal não encontrado em disco. Usando template fallback embutido.',
        );
        this.monthlyReportTemplate = this.buildFallbackMonthlyTemplate();
        return;
      }

      this.monthlyReportTemplate = fs.readFileSync(templatePath, 'utf-8');
      this.logger.log(
        `Template de relatório mensal carregado: ${templatePath}`,
      );
    } catch (error) {
      this.logger.error(
        'Falha ao carregar template de relatório mensal. Usando fallback embutido.',
        error,
      );
      this.monthlyReportTemplate = this.buildFallbackMonthlyTemplate();
    }
  }

  async findAll(): Promise<Report[]> {
    const { companyId } = this.getTenantContextOrThrow();
    return this.reportRepository.find({
      where: { company_id: companyId },
      order: { created_at: 'DESC' },
      take: 100,
    });
  }

  async findPaginated(opts?: {
    page?: number;
    limit?: number;
  }): Promise<OffsetPage<Report>> {
    const { companyId } = this.getTenantContextOrThrow();
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 12,
      maxLimit: 50,
    });

    const [data, total] = await this.reportRepository.findAndCount({
      where: { company_id: companyId },
      order: { created_at: 'DESC' },
      skip,
      take: limit,
    });

    return toOffsetPage(data, total, page, limit);
  }

  async findOne(id: string): Promise<Report> {
    const { companyId } = this.getTenantContextOrThrow();
    const report = await this.reportRepository.findOne({
      where: { id, company_id: companyId },
    });
    if (!report) {
      throw new NotFoundException(`Relatório com ID ${id} não encontrado`);
    }
    return report;
  }

  async remove(id: string): Promise<void> {
    const report = await this.findOne(id);
    if (report.pdf_file_key) {
      await this.documentGovernanceService.removeFinalDocumentReference({
        companyId: report.company_id,
        module: 'report',
        entityId: report.id,
        cleanupStoredFile: (fileKey) =>
          this.documentStorageService.deleteFile(
            this.documentStorageService.referenceForExistingObject(
              fileKey,
              {
                resourceType: 'report',
                resourceId: report.id,
              },
              'document-registry:report:pdf',
            ),
          ),
      });
    }
    // Soft delete: a entidade tem @DeleteDateColumn; hard delete destruiria
    // permanentemente um relatório mensal já emitido sem retenção histórica.
    await this.reportRepository.softDelete(id);
  }

  async generateBuffer(
    reportType: string,
    params: unknown,
    signal?: AbortSignal,
  ): Promise<GeneratedReportArtifact> {
    switch (reportType) {
      case 'monthly': {
        const parsedParams =
          (params as Partial<{
            companyId: string;
            year: number;
            month: number;
            generatedBy?: string;
          }>) || {};
        const { companyId, year, month, generatedBy } = parsedParams;
        if (!companyId || !year || !month) {
          throw new BadRequestException(
            'Parâmetros obrigatórios ausentes para relatório mensal (companyId, year, month)',
          );
        }
        return this.generateMonthlyReport(
          companyId,
          year,
          month,
          generatedBy,
          signal,
        );
      }
      default:
        throw new BadRequestException(
          `Tipo de relatório não suportado: ${reportType}`,
        );
    }
  }

  async generateMonthlyReport(
    companyId: string,
    year: number,
    month: number,
    generatedBy?: string,
    signal?: AbortSignal,
  ): Promise<GeneratedReportArtifact> {
    throwIfAborted(signal);
    const { siteId, siteScope, isSuperAdmin } = this.getTenantContextOrThrow();

    // Defense-in-depth: ensure the tenant context company matches the job params (protects against tampered jobs)
    if (this.getTenantContextOrThrow().companyId !== companyId) {
      this.logger.warn(
        `Report generation companyId mismatch: context=${this.getTenantContextOrThrow().companyId} job=${companyId}`,
      );
      throw new BadRequestException(
        'Company context mismatch for report generation',
      );
    }

    this.logger.log(
      `Iniciando geração de relatório mensal para empresa ${companyId} (Período: ${month}/${year})`,
    );

    const company = await this.companyRepository.findOne({
      where: { id: companyId },
      select: [
        'id',
        'razao_social',
        'cnpj',
        'logo_storage_key',
        'logo_content_type',
      ],
    });
    if (!company) {
      throw new NotFoundException('Empresa nao encontrada.');
    }

    throwIfAborted(signal);

    const logoDataUrl = await this.resolveLogoDataUrl(
      companyId,
      company.logo_storage_key,
      company.logo_content_type,
    );
    throwIfAborted(signal);
    const logoHtml: string | null = logoDataUrl
      ? `<img src="${logoDataUrl}" alt="Logo" style="max-height:30px;max-width:120px;object-fit:contain;" />`
      : null;

    const reportData = await this.tenantService.run(
      { companyId, isSuperAdmin, siteId, siteScope },
      async () =>
        this.buildMonthlyReportRecord(companyId, year, month, generatedBy),
    );
    throwIfAborted(signal);
    const validationMarkup =
      await this.buildMonthlyReportValidationMarkup(reportData);
    throwIfAborted(signal);

    const documentCode = this.buildMonthlyReportDocumentCode(reportData);
    const resolvedCnpj = extractCompanyCnpj(company.razao_social, company.cnpj);
    const resolvedCompanyName =
      resolveCompanyNameWithoutCnpj(company.razao_social, resolvedCnpj) ||
      'Empresa não informada';

    const html = this.buildMonthlyReportHtml({
      companyName: resolvedCompanyName,
      companyCnpj: resolvedCnpj,
      documentCode,
      month,
      year,
      estatisticas: reportData.estatisticas,
      analise_gandra: reportData.analise_gandra,
      logoHtml,
      validationMarkup,
    });

    throwIfAborted(signal);
    const buffer = await this.pdfService.generateFromHtml(
      html,
      {
        format: 'A4',
        landscape: false,
        preferCssPageSize: true,
        displayHeaderFooter: true,
        headerTemplate: '<div></div>',
        footerTemplate:
          this.buildMonthlyReportFooterTemplate(resolvedCompanyName),
        margin: {
          top: '12mm',
          right: '15mm',
          bottom: '18mm',
          left: '15mm',
        },
      },
      signal,
    );
    throwIfAborted(signal);

    return {
      buffer,
      report: reportData,
      documentCode: this.buildMonthlyReportDocumentCode(reportData),
      originalName: this.buildMonthlyReportOriginalName(reportData),
      title: reportData.titulo,
    };
  }

  private async buildMonthlyReportRecord(
    companyId: string,
    year: number,
    month: number,
    generatedBy?: string,
  ): Promise<Report> {
    const { siteId, siteScope, isSuperAdmin } = this.getTenantContextOrThrow();
    const scopedSiteId =
      !isSuperAdmin && siteScope !== 'all' ? siteId : undefined;
    const [
      aprsCount,
      ptsCount,
      ddsCount,
      checklistsCount,
      trainingsCount,
      expiredEpisCount,
    ] = await Promise.all([
      this.countByMonth(
        this.aprsRepository,
        'apr',
        'data_inicio',
        companyId,
        year,
        month,
        scopedSiteId,
      ),
      this.countByMonth(
        this.ptsRepository,
        'pt',
        'data_hora_inicio',
        companyId,
        year,
        month,
        scopedSiteId,
      ),
      this.countByMonth(
        this.ddsRepository,
        'dds',
        'data',
        companyId,
        year,
        month,
        scopedSiteId,
      ),
      this.countByMonth(
        this.checklistsRepository,
        'checklist',
        'data',
        companyId,
        year,
        month,
        scopedSiteId,
      ),
      this.countByMonth(
        this.trainingsRepository,
        'training',
        'data_conclusao',
        companyId,
        year,
        month,
        undefined,
      ),
      this.countByMonth(
        this.episRepository,
        'epi',
        'validade_ca',
        companyId,
        year,
        month,
        undefined,
      ),
    ]);

    const estatisticas: MonthlyReportStats = {
      aprs_count: aprsCount,
      pts_count: ptsCount,
      dds_count: ddsCount,
      checklists_count: checklistsCount,
      trainings_count: trainingsCount,
      epis_expired_count: expiredEpisCount,
    };

    const analise_gandra = this.buildMonthlyAnalysis(year, month, estatisticas);
    const titulo = `Relatório Mensal SGS - ${String(month).padStart(2, '0')}/${year}`;
    const descricao =
      'Relatório consolidado com indicadores mensais de APR, PT, DDS, checklists, treinamentos e vencimentos de EPI.';

    const existing = await this.reportRepository.findOne({
      where: { company_id: companyId, ano: year, mes: month },
    });

    if (existing) {
      existing.titulo = titulo;
      existing.descricao = descricao;
      existing.estatisticas = estatisticas;
      existing.analise_gandra = analise_gandra;
      if (generatedBy && !existing.generated_by) {
        existing.generated_by = generatedBy;
      }
      return this.reportRepository.save(existing);
    }

    return this.reportRepository.save(
      this.reportRepository.create({
        titulo,
        descricao,
        mes: month,
        ano: year,
        company_id: companyId,
        estatisticas,
        analise_gandra,
        generated_by: generatedBy ?? null,
      }),
    );
  }

  private async countByMonth<T extends { company_id: string }>(
    repository: Repository<T>,
    alias: string,
    dateColumn: MonthlyReportDateColumn,
    companyId: string,
    year: number,
    month: number,
    siteId?: string,
  ): Promise<number> {
    if (!MONTHLY_REPORT_DATE_COLUMNS.has(dateColumn)) {
      throw new BadRequestException(
        `Coluna de data não permitida: ${dateColumn}`,
      );
    }

    const { monthStart, nextMonth } = this.resolveMonthRange(year, month);

    return repository
      .createQueryBuilder(alias)
      .where(`${alias}.company_id = :companyId`, { companyId })
      .andWhere(
        siteId ? `${alias}.site_id = :siteId` : '1=1',
        siteId ? { siteId } : {},
      )
      .andWhere(`${alias}.${dateColumn} IS NOT NULL`)
      .andWhere(`${alias}.${dateColumn} >= :monthStart`, { monthStart })
      .andWhere(`${alias}.${dateColumn} < :nextMonth`, { nextMonth })
      .andWhere(`${alias}.deleted_at IS NULL`)
      .getCount();
  }

  private resolveMonthRange(year: number, month: number): MonthRange {
    if (!Number.isInteger(year) || !Number.isInteger(month)) {
      throw new BadRequestException(
        'Ano e mês do relatório mensal devem ser inteiros válidos.',
      );
    }

    if (month < 1 || month > 12) {
      throw new BadRequestException(
        'Mês do relatório mensal deve estar entre 1 e 12.',
      );
    }

    const monthStart = new Date(Date.UTC(year, month - 1, 1))
      .toISOString()
      .slice(0, 10);
    const nextMonth = new Date(Date.UTC(year, month, 1))
      .toISOString()
      .slice(0, 10);

    return { monthStart, nextMonth };
  }

  private buildMonthlyAnalysis(
    year: number,
    month: number,
    stats: MonthlyReportStats,
  ): string {
    const totalOperationalRecords =
      stats.aprs_count +
      stats.pts_count +
      stats.dds_count +
      stats.checklists_count;

    const highlights = [
      `${totalOperationalRecords} registros operacionais emitidos no período`,
      `${stats.trainings_count} treinamento(s) concluído(s)`,
    ];

    if (stats.epis_expired_count > 0) {
      highlights.push(
        `${stats.epis_expired_count} EPI(s) com CA vencido identificado(s) no mês`,
      );
    }

    return `No período ${String(month).padStart(2, '0')}/${year}, foram registrados ${highlights.join(', ')}. Priorize revisão das frentes com menor emissão preventiva e trate imediatamente qualquer vencimento de EPI para evitar bloqueios operacionais.`;
  }

  private buildMonthlyReportDocumentCode(
    report: Pick<Report, 'id' | 'ano' | 'mes'>,
  ): string {
    return `RPT-${report.ano}-${String(report.mes).padStart(2, '0')}-${report.id.slice(0, 8).toUpperCase()}`;
  }

  private buildMonthlyReportOriginalName(report: Report): string {
    return `RELATORIO_MENSAL_${String(report.mes).padStart(2, '0')}-${report.ano}.pdf`;
  }

  private async resolveLogoDataUrl(
    companyId: string,
    storageKey: string | null | undefined,
    contentType: string | null | undefined,
  ): Promise<string | null> {
    if (!storageKey) return null;
    try {
      const buf = await this.documentStorageService.downloadFileBuffer(
        this.documentStorageService.referenceForExistingObject(
          storageKey,
          {
            resourceType: 'company',
            resourceId: companyId,
          },
          'company-logo',
        ),
      );
      const mime = contentType ?? 'image/png';
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch (error) {
      this.logger.warn({
        event: 'report_company_logo_download_failed',
        companyId,
        keyFingerprint: storageKeyFingerprint(storageKey),
        errorName: error instanceof Error ? error.name : 'unknown_error',
      });
      return null;
    }
  }

  private escapeHtml(value: string | number | null | undefined): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private resolveOperationalTone(
    total: number,
  ): 'success' | 'info' | 'warning' | 'danger' {
    if (total <= 0) {
      return 'danger';
    }

    if (total < 10) {
      return 'warning';
    }

    if (total >= 25) {
      return 'success';
    }

    return 'info';
  }

  private buildMonthlyReportLogoBlock(
    logoHtml?: string | null,
    companyName?: string,
  ): string {
    const trimmed = String(logoHtml || '').trim();
    if (trimmed) {
      return `<div class="header-logo-slot"><div class="header-logo-plate">${trimmed}</div></div>`;
    }

    const fallbackName = this.escapeHtml(companyName || 'SGS');
    return `<div class="header-logo-slot"><div class="header-company-fallback">${fallbackName}</div></div>`;
  }

  private buildMonthlyReportFooterTemplate(companyName: string): string {
    const escapedCompanyName = this.escapeHtml(companyName);

    return `
      <div style="width: 100%; font-size: 7pt; color: #64748B; padding: 0 15mm; box-sizing: border-box; font-family: 'Liberation Sans', 'DejaVu Sans', sans-serif;">
        <div style="border-top: 0.5pt solid #CBD5E1; padding-top: 3px; display: flex; justify-content: space-between; align-items: center; width: 100%;">
          <span>SGS · Segurança do Trabalho · ${escapedCompanyName} · Documento confidencial</span>
          <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
        </div>
      </div>
    `;
  }

  async getPdfAccess(id: string): Promise<ReportPdfAccessResponse> {
    const report = await this.findOne(id);
    const registryEntry = await this.documentRegistryService.findByDocument(
      'report',
      report.id,
      'pdf',
      report.company_id,
    );

    if (!report.pdf_file_key) {
      return {
        entityId: report.id,
        hasFinalPdf: false,
        availability: 'not_emitted',
        message:
          'O relatório mensal ainda não possui PDF final emitido. Gere o documento oficial para habilitar download, impressão e envio governado.',
        degraded: false,
        fileKey: null,
        folderPath: null,
        originalName: null,
        fileHash: null,
        documentCode:
          registryEntry?.document_code ||
          this.buildMonthlyReportDocumentCode(report),
        url: null,
      };
    }

    let url: string | null = null;
    let availability: ReportPdfAccessAvailability = 'ready';
    let degraded = false;
    let message = 'PDF final governado disponível para acesso.';

    try {
      url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          report.pdf_file_key,
          {
            resourceType: 'report',
            resourceId: report.id,
          },
          'document-registry:report:pdf',
        ),
      );
    } catch (error) {
      availability = 'registered_without_signed_url';
      degraded = true;
      message =
        'PDF final registrado, mas a URL segura não está disponível no momento. Tente novamente quando o storage estiver saudável.';
      this.logger.warn({
        event: 'report_pdf_signed_url_failed',
        reportId: report.id,
        keyFingerprint: storageKeyFingerprint(report.pdf_file_key),
        errorName: error instanceof Error ? error.name : 'unknown_error',
      });
    }

    return {
      entityId: report.id,
      hasFinalPdf: true,
      availability,
      message,
      degraded,
      fileKey: report.pdf_file_key,
      folderPath: report.pdf_folder_path || null,
      originalName: report.pdf_original_name || null,
      fileHash: registryEntry?.file_hash || report.pdf_file_hash || null,
      documentCode:
        registryEntry?.document_code ||
        this.buildMonthlyReportDocumentCode(report),
      url,
    };
  }

  private buildMonthlyIndicatorRows(
    estatisticas: MonthlyReportStats,
    trainingsCount: number,
    expiredEpis: number,
  ): Array<{ indicador: string; quantidade: number; situacao: string }> {
    const indicatorRows: Array<{
      indicador: string;
      quantidade: number;
      situacao: string;
    }> = [
      {
        indicador: 'APRs emitidas',
        quantidade: Number(estatisticas.aprs_count ?? 0),
        situacao: describeMonthlyIndicator(
          Number(estatisticas.aprs_count ?? 0),
          'Operação com análise preventiva registrada',
          'Sem emissão no período',
        ),
      },
      {
        indicador: 'PTs emitidas',
        quantidade: Number(estatisticas.pts_count ?? 0),
        situacao: describeMonthlyIndicator(
          Number(estatisticas.pts_count ?? 0),
          'Liberações críticas registradas',
          'Sem liberações críticas no período',
        ),
      },
      {
        indicador: 'DDS realizados',
        quantidade: Number(estatisticas.dds_count ?? 0),
        situacao: describeMonthlyIndicator(
          Number(estatisticas.dds_count ?? 0),
          'Alinhamentos preventivos executados',
          'Sem DDS no período',
        ),
      },
      {
        indicador: 'Checklists executados',
        quantidade: Number(estatisticas.checklists_count ?? 0),
        situacao: describeMonthlyIndicator(
          Number(estatisticas.checklists_count ?? 0),
          'Inspeções e verificações registradas',
          'Sem checklists no período',
        ),
      },
      {
        indicador: 'Treinamentos',
        quantidade: trainingsCount,
        situacao: describeMonthlyIndicator(
          trainingsCount,
          'Capacitação com evidências ativas',
          'Sem novos treinamentos no período',
        ),
      },
      {
        indicador: 'EPIs vencidos',
        quantidade: expiredEpis,
        situacao: describeMonthlyIndicator(
          expiredEpis,
          'Há bloqueio potencial por vencimento',
          'Sem alertas de vencimento',
        ),
      },
    ];

    return indicatorRows;
  }

  private buildMonthlyReportHtml(data: {
    companyName: string;
    companyCnpj?: string | null;
    documentCode?: string;
    month: number;
    year: number;
    estatisticas: MonthlyReportStats;
    analise_gandra: string;
    logoHtml?: string | null;
    validationMarkup?: string;
  }): string {
    const { month, year, estatisticas, analise_gandra } = data;
    const resolvedCnpj = extractCompanyCnpj(data.companyName, data.companyCnpj);
    const safeCompanyName =
      resolveCompanyNameWithoutCnpj(data.companyName, resolvedCnpj) ||
      'Empresa não informada';
    const expiredEpis = Number(estatisticas.epis_expired_count ?? 0);
    const trainingsCount = Number(estatisticas.trainings_count ?? 0);
    const operationalTotal =
      Number(estatisticas.aprs_count ?? 0) +
      Number(estatisticas.pts_count ?? 0) +
      Number(estatisticas.dds_count ?? 0) +
      Number(estatisticas.checklists_count ?? 0);
    const statusSignal = resolveMonthlyStatusSignal(
      expiredEpis,
      operationalTotal,
    );
    const operationalTone = this.resolveOperationalTone(operationalTotal);
    const statusTone = resolveMonthlyStatusTone(expiredEpis, operationalTotal);
    const trainingTone = trainingsCount > 0 ? 'success' : 'warning';
    const reportPeriod = `${String(month).padStart(2, '0')}/${year}`;
    const documentCode =
      data.documentCode || `RPT-${year}-${String(month).padStart(2, '0')}`;
    const governanceNote = `Documento ${documentCode} emitido pelo sistema SGS para ${safeCompanyName}, consolidando o período ${reportPeriod}.`;
    const replaceToken = (source: string, token: string, value: string) =>
      source.split(`{{${token}}}`).join(value);

    const indicatorRows = this.buildMonthlyIndicatorRows(
      estatisticas,
      trainingsCount,
      expiredEpis,
    );

    const statsRowsHtml = indicatorRows
      .map(
        (row) =>
          `<tr><td>${this.escapeHtml(row.indicador)}</td><td class="num">${String(row.quantidade)}</td><td>${this.escapeHtml(row.situacao)}</td></tr>`,
      )
      .join('');

    const generatedAt = new Date().toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
    });
    const summaryText = resolveMonthlySummaryText(
      expiredEpis,
      operationalTotal,
    );

    let html = this.monthlyReportTemplate;
    html = replaceToken(html, 'companyName', this.escapeHtml(safeCompanyName));
    html = replaceToken(
      html,
      'companyCnpj',
      this.escapeHtml(formatCnpjDisplay(resolvedCnpj) || '-'),
    );
    html = replaceToken(html, 'documentCode', this.escapeHtml(documentCode));
    html = replaceToken(html, 'periodo', this.escapeHtml(reportPeriod));
    html = replaceToken(html, 'dataEmissao', this.escapeHtml(generatedAt));
    html = replaceToken(
      html,
      'documentTitle',
      'Fechamento mensal de conformidade',
    );
    html = replaceToken(
      html,
      'logo_block',
      this.buildMonthlyReportLogoBlock(data.logoHtml, safeCompanyName),
    );
    html = replaceToken(html, 'operational_total', String(operationalTotal));
    html = replaceToken(html, 'operational_tone', operationalTone);
    html = replaceToken(html, 'trainings_count', String(trainingsCount));
    html = replaceToken(html, 'status_signal', this.escapeHtml(statusSignal));
    html = replaceToken(html, 'status_tone', statusTone);
    html = replaceToken(html, 'training_tone', trainingTone);
    html = replaceToken(
      html,
      'executive_summary_text',
      this.escapeHtml(summaryText),
    );
    html = replaceToken(
      html,
      'governance_note',
      this.escapeHtml(governanceNote),
    );
    html = replaceToken(html, 'stats_cards', statsRowsHtml);
    html = replaceToken(
      html,
      'analise_executiva',
      this.escapeHtml(analise_gandra),
    );
    html = replaceToken(html, 'validation_block', data.validationMarkup || '');

    return html;
  }
}
