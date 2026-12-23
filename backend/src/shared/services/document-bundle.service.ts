import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { requestContextStorage } from '../middleware/request-context.middleware';
import { Company } from '../../modules/companies/entities/company.entity';
import { COMPANY_SUMMARY_SELECT } from '../../modules/companies/company-summary.select';
import { createHash } from 'node:crypto';
import {
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { DocumentStorageService } from './document-storage.service';
import {
  cleanWinAnsi,
  extractCompanyCnpj,
  formatBrDate,
  formatBrDateTime,
  resolveCompanyNameWithoutCnpj,
} from './pdf-standard-jspdf';

export interface WeeklyBundleFilters {
  companyId?: string;
  companyName?: string | null;
  companyCnpj?: string | null;
  companyLogoUrl?: string | null;
  companyLogoStorageKey?: string | null;
  year?: number;
  week?: number;
}

export interface WeeklyBundleDocument {
  fileKey: string;
  resourceType: string;
  resourceId: string;
  title: string;
  originalName?: string | null;
  date?: string | Date | null;
}

const BUNDLE_COLORS = {
  brand: rgb(31 / 255, 78 / 255, 121 / 255),
  ink: rgb(15 / 255, 23 / 255, 42 / 255),
  secondary: rgb(51 / 255, 65 / 255, 85 / 255),
  muted: rgb(100 / 255, 116 / 255, 139 / 255),
  border: rgb(203 / 255, 213 / 255, 225 / 255),
  warning: rgb(180 / 255, 83 / 255, 9 / 255),
  white: rgb(1, 1, 1),
};

const COVER_MARGIN = 42.5; // ~15mm

@Injectable()
export class DocumentBundleService {
  private readonly logger = new Logger(DocumentBundleService.name);

  constructor(
    private readonly documentStorageService: DocumentStorageService,
    @Optional() private readonly dataSource?: DataSource,
  ) {}

  async buildWeeklyPdfBundle(
    moduleName: string,
    filters: WeeklyBundleFilters,
    documents: WeeklyBundleDocument[],
  ): Promise<{ buffer: Buffer; fileName: string }> {
    if (!filters.year || !filters.week) {
      throw new BadRequestException(
        'Ano e semana são obrigatórios para gerar o pacote semanal.',
      );
    }

    if (documents.length === 0) {
      throw new NotFoundException(
        'Nenhum documento PDF encontrado para a semana informada.',
      );
    }

    const mergedPdf = await PDFDocument.create();
    const titleFont = await mergedPdf.embedFont(StandardFonts.HelveticaBold);
    const textFont = await mergedPdf.embedFont(StandardFonts.Helvetica);
    const sortedDocuments = [...documents].sort((left, right) => {
      return this.getDateValue(left.date) - this.getDateValue(right.date);
    });

    const skipped: string[] = [];
    let importedDocuments = 0;
    let storageUnavailable = false;

    for (const document of sortedDocuments) {
      try {
        const fileBuffer = await this.documentStorageService.downloadFileBuffer(
          this.documentStorageService.referenceForExistingObject(
            document.fileKey,
            {
              resourceType: document.resourceType,
              resourceId: document.resourceId,
            },
            'p1-document-storage-downloadFileBuffer',
          ),
        );
        const sourcePdf = await PDFDocument.load(fileBuffer);
        const pages = await mergedPdf.copyPages(
          sourcePdf,
          sourcePdf.getPageIndices(),
        );
        pages.forEach((page) => mergedPdf.addPage(page));
        importedDocuments += 1;
      } catch (error) {
        if (
          error instanceof ServiceUnavailableException ||
          (error instanceof HttpException && error.getStatus() === 503)
        ) {
          storageUnavailable = true;
        }
        skipped.push(
          document.originalName || document.title || document.fileKey,
        );
        this.logger.warn({
          event: 'weekly_bundle_document_skipped',
          moduleName,
          keyFingerprint: this.diagnosticFingerprint(document.fileKey),
          errorName: error instanceof Error ? error.name : 'unknown_error',
        });
      }
    }

    if (importedDocuments === 0) {
      if (storageUnavailable) {
        throw new ServiceUnavailableException({
          error: 'DOCUMENT_STORAGE_UNAVAILABLE',
          message:
            'Armazenamento documental indisponível. Não foi possível montar o pacote semanal.',
        });
      }

      throw new NotFoundException(
        'Nenhum PDF válido foi encontrado para compor o pacote semanal.',
      );
    }

    const resolvedFilters = await this.resolveCompanyFilters(filters);
    const logoImage = await this.embedCompanyLogo(mergedPdf, resolvedFilters);
    const coverPage = mergedPdf.insertPage(0);
    this.drawCoverPage({
      coverPage,
      titleFont,
      textFont,
      logoImage,
      moduleName,
      filters: resolvedFilters,
      sortedDocuments,
      importedDocuments,
      skippedCount: skipped.length,
    });

    const pdfBytes = await mergedPdf.save();
    const fileName = this.buildFileName(moduleName, filters);

    return {
      buffer: Buffer.from(pdfBytes),
      fileName,
    };
  }

  private async resolveCompanyFilters(
    filters: WeeklyBundleFilters,
  ): Promise<WeeklyBundleFilters> {
    // A capa precisa nomear a empresa dona dos arquivos do pacote. Todo
    // listStoredFiles() filtra pelo tenant da requisição (TenantMiddleware ->
    // AsyncLocalStorage), então o contexto vence. O company_id que alguns
    // controllers recebem na URL só vale fora de uma requisição (jobs, scripts).
    const contextCompanyId = requestContextStorage.getStore()?.get('companyId');
    const companyId =
      (typeof contextCompanyId === 'string' && contextCompanyId) ||
      filters.companyId;
    if (filters.companyName || !companyId || !this.dataSource) {
      return filters;
    }

    try {
      const company = await this.dataSource.getRepository(Company).findOne({
        where: { id: companyId },
        select: COMPANY_SUMMARY_SELECT,
      });
      if (!company) {
        return filters;
      }
      return {
        ...filters,
        companyName: company.razao_social,
        companyCnpj: filters.companyCnpj ?? company.cnpj,
      };
    } catch {
      return filters;
    }
  }

  private async embedCompanyLogo(
    pdfDoc: PDFDocument,
    filters: WeeklyBundleFilters,
  ): Promise<PDFImage | null> {
    try {
      let logoBuffer: Buffer | null = null;
      let isPng = false;
      let isJpg = false;

      const inlineUrl = String(filters.companyLogoUrl || '').trim();
      const inlineMatch = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(
        inlineUrl,
      );
      if (inlineMatch) {
        logoBuffer = Buffer.from(inlineMatch[2], 'base64');
        isPng = inlineMatch[1].toLowerCase() === 'png';
        isJpg = !isPng;
      } else {
        let storageKey = filters.companyLogoStorageKey || null;
        const contextCompanyId = requestContextStorage
          .getStore()
          ?.get('companyId');
        const companyId =
          (typeof contextCompanyId === 'string' && contextCompanyId) ||
          filters.companyId;
        if (!storageKey && companyId && this.dataSource) {
          const repo = this.dataSource.getRepository(Company);
          if (typeof repo?.createQueryBuilder === 'function') {
            const row = await repo
              .createQueryBuilder('company')
              .select(['company.logo_storage_key', 'company.logo_url'])
              .where('company.id = :id', { id: companyId })
              .getOne();
            if (row?.logo_storage_key) {
              storageKey = row.logo_storage_key;
            } else if (row?.logo_url) {
              const rowMatch = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(
                row.logo_url.trim(),
              );
              if (rowMatch) {
                logoBuffer = Buffer.from(rowMatch[2], 'base64');
                isPng = rowMatch[1].toLowerCase() === 'png';
                isJpg = !isPng;
              }
            }
          }
        }
        if (!logoBuffer && storageKey && companyId) {
          const downloaded =
            await this.documentStorageService.downloadFileBuffer(
              this.documentStorageService.referenceForExistingObject(
                storageKey,
                { resourceType: 'company', resourceId: companyId },
                'company-logo',
              ),
            );
          if (downloaded.length > 0 && downloaded.length <= 2 * 1024 * 1024) {
            logoBuffer = downloaded;
            isPng =
              downloaded.length >= 8 &&
              downloaded[0] === 0x89 &&
              downloaded[1] === 0x50;
            isJpg =
              !isPng &&
              downloaded.length >= 3 &&
              downloaded[0] === 0xff &&
              downloaded[1] === 0xd8;
          }
        }
      }

      if (!logoBuffer) return null;
      if (isPng) return await pdfDoc.embedPng(logoBuffer);
      if (isJpg) return await pdfDoc.embedJpg(logoBuffer);
      return null;
    } catch {
      return null;
    }
  }

  private drawCoverPage(params: {
    coverPage: PDFPage;
    titleFont: PDFFont;
    textFont: PDFFont;
    logoImage: PDFImage | null;
    moduleName: string;
    filters: WeeklyBundleFilters;
    sortedDocuments: WeeklyBundleDocument[];
    importedDocuments: number;
    skippedCount: number;
  }): void {
    const {
      coverPage,
      titleFont,
      textFont,
      logoImage,
      moduleName,
      filters,
      sortedDocuments,
      importedDocuments,
      skippedCount,
    } = params;
    const { width, height } = coverPage.getSize();
    const contentWidth = width - COVER_MARGIN * 2;
    const weekLabel = `${String(filters.week).padStart(2, '0')}/${filters.year}`;
    const generatedAt = formatBrDateTime(new Date().toISOString());
    const companyCnpj = extractCompanyCnpj(
      filters.companyName,
      filters.companyCnpj,
    );
    const companyName =
      resolveCompanyNameWithoutCnpj(filters.companyName, companyCnpj) ||
      'Empresa não informada';

    coverPage.drawRectangle({
      x: 0,
      y: 0,
      width,
      height,
      color: BUNDLE_COLORS.white,
    });

    const afterHeaderY = this.drawCoverHeader({
      coverPage,
      titleFont,
      textFont,
      logoImage,
      companyName,
      width,
      height,
      moduleName,
      weekLabel,
      generatedAt,
    });

    const afterMetaY = this.drawCoverMetadata({
      coverPage,
      titleFont,
      textFont,
      startY: afterHeaderY - 18,
      contentWidth,
      moduleName,
      filters,
      weekLabel,
      generatedAt,
      importedDocuments,
      skippedCount,
    });

    this.drawCoverIndex({
      coverPage,
      titleFont,
      textFont,
      startY: afterMetaY - 18,
      contentWidth,
      sortedDocuments,
      skippedCount,
    });

    this.drawCoverFooter({
      coverPage,
      titleFont,
      textFont,
      contentWidth,
      importedDocuments,
      generatedAt,
    });
  }

  private drawCoverHeader(params: {
    coverPage: PDFPage;
    titleFont: PDFFont;
    textFont: PDFFont;
    logoImage: PDFImage | null;
    companyName: string;
    width: number;
    height: number;
    moduleName: string;
    weekLabel: string;
    generatedAt: string;
  }): number {
    const {
      coverPage,
      titleFont,
      textFont,
      logoImage,
      companyName,
      width,
      height,
      moduleName,
      weekLabel,
      generatedAt,
    } = params;
    const headerH = 74;
    const headerY = height - headerH;

    coverPage.drawRectangle({
      x: 0,
      y: headerY,
      width,
      height: headerH,
      color: BUNDLE_COLORS.brand,
    });

    let titleX: number;
    if (logoImage) {
      const maxLogoW = 112;
      const maxLogoH = 34;
      const scale = Math.min(
        maxLogoW / Math.max(1, logoImage.width),
        maxLogoH / Math.max(1, logoImage.height),
      );
      const drawW = logoImage.width * scale;
      const drawH = logoImage.height * scale;
      const platePadX = 6;
      const platePadY = 4;
      const plateW = drawW + platePadX * 2;
      const plateH = drawH + platePadY * 2;
      const plateY = headerY + (headerH - plateH) / 2;

      coverPage.drawRectangle({
        x: COVER_MARGIN,
        y: plateY,
        width: plateW,
        height: plateH,
        color: BUNDLE_COLORS.white,
      });
      coverPage.drawImage(logoImage, {
        x: COVER_MARGIN + platePadX,
        y: plateY + platePadY,
        width: drawW,
        height: drawH,
      });
      titleX = COVER_MARGIN + Math.max(plateW, 74) + 14;
    } else {
      coverPage.drawText(this.fitSingleLine(companyName, 24), {
        x: COVER_MARGIN,
        y: headerY + headerH / 2 - 4,
        size: 9,
        font: titleFont,
        color: BUNDLE_COLORS.white,
      });
      titleX = COVER_MARGIN + 126;
    }

    coverPage.drawText(
      cleanWinAnsi(`PACOTE SEMANAL - ${moduleName.toUpperCase()}`),
      {
        x: titleX,
        y: height - 34,
        size: 13.5,
        font: titleFont,
        color: BUNDLE_COLORS.white,
      },
    );

    coverPage.drawText(
      cleanWinAnsi(`Semana ${weekLabel} · Emitido: ${generatedAt}`),
      {
        x: titleX,
        y: height - 50,
        size: 7.8,
        font: textFont,
        color: rgb(226 / 255, 232 / 255, 240 / 255),
      },
    );

    const statusLabel = cleanWinAnsi('Emitido');
    const docKindLabel = cleanWinAnsi('Documento oficial');
    const rightEdge = width - COVER_MARGIN;
    coverPage.drawText(statusLabel, {
      x: rightEdge - titleFont.widthOfTextAtSize(statusLabel, 8.2),
      y: height - 34,
      size: 8.2,
      font: titleFont,
      color: BUNDLE_COLORS.white,
    });
    coverPage.drawText(docKindLabel, {
      x: rightEdge - textFont.widthOfTextAtSize(docKindLabel, 7.2),
      y: height - 48,
      size: 7.2,
      font: textFont,
      color: rgb(226 / 255, 232 / 255, 240 / 255),
    });

    return headerY;
  }

  private drawCoverMetadata(params: {
    coverPage: PDFPage;
    titleFont: PDFFont;
    textFont: PDFFont;
    startY: number;
    contentWidth: number;
    moduleName: string;
    filters: WeeklyBundleFilters;
    weekLabel: string;
    generatedAt: string;
    importedDocuments: number;
    skippedCount: number;
  }): number {
    const {
      coverPage,
      titleFont,
      textFont,
      startY,
      contentWidth,
      moduleName,
      filters,
      weekLabel,
      generatedAt,
      importedDocuments,
      skippedCount,
    } = params;

    const companyCnpj = extractCompanyCnpj(
      filters.companyName,
      filters.companyCnpj,
    );
    const companyName =
      resolveCompanyNameWithoutCnpj(filters.companyName, companyCnpj) ||
      'Empresa não informada';

    const barH = 19;
    coverPage.drawRectangle({
      x: COVER_MARGIN,
      y: startY - barH,
      width: contentWidth,
      height: barH,
      color: BUNDLE_COLORS.brand,
    });
    coverPage.drawText(cleanWinAnsi('IDENTIFICAÇÃO DO PACOTE'), {
      x: COVER_MARGIN + 8,
      y: startY - 13,
      size: 8.5,
      font: titleFont,
      color: BUNDLE_COLORS.white,
    });

    const rows: Array<[string, string, string, string]> = [
      ['EMPRESA', companyName, 'CNPJ', companyCnpj || '-'],
      ['MÓDULO', moduleName, 'SEMANA', `Semana ${weekLabel}`],
      [
        'DOCUMENTOS INCLUÍDOS',
        String(importedDocuments),
        'DOCUMENTOS IGNORADOS',
        String(skippedCount),
      ],
      ['GERADO EM', generatedAt, 'TIPO', 'Pacote semanal consolidado'],
    ];

    const colW = contentWidth / 2;
    const rowH = 30;
    let cursorY = startY - barH;

    for (const [labelL, valueL, labelR, valueR] of rows) {
      cursorY -= rowH;
      coverPage.drawRectangle({
        x: COVER_MARGIN,
        y: cursorY,
        width: colW,
        height: rowH,
        borderColor: BUNDLE_COLORS.border,
        borderWidth: 0.5,
      });
      coverPage.drawRectangle({
        x: COVER_MARGIN + colW,
        y: cursorY,
        width: colW,
        height: rowH,
        borderColor: BUNDLE_COLORS.border,
        borderWidth: 0.5,
      });

      coverPage.drawText(cleanWinAnsi(labelL), {
        x: COVER_MARGIN + 7,
        y: cursorY + rowH - 10,
        size: 7,
        font: titleFont,
        color: BUNDLE_COLORS.muted,
      });
      coverPage.drawText(this.fitSingleLine(valueL, 42), {
        x: COVER_MARGIN + 7,
        y: cursorY + 7,
        size: 8.8,
        font: textFont,
        color: BUNDLE_COLORS.ink,
      });

      coverPage.drawText(cleanWinAnsi(labelR), {
        x: COVER_MARGIN + colW + 7,
        y: cursorY + rowH - 10,
        size: 7,
        font: titleFont,
        color: BUNDLE_COLORS.muted,
      });
      coverPage.drawText(this.fitSingleLine(valueR, 42), {
        x: COVER_MARGIN + colW + 7,
        y: cursorY + 7,
        size: 8.8,
        font: textFont,
        color: BUNDLE_COLORS.ink,
      });
    }

    return cursorY;
  }

  private drawCoverIndex(params: {
    coverPage: PDFPage;
    titleFont: PDFFont;
    textFont: PDFFont;
    startY: number;
    contentWidth: number;
    sortedDocuments: WeeklyBundleDocument[];
    skippedCount: number;
  }): void {
    const {
      coverPage,
      titleFont,
      textFont,
      startY,
      contentWidth,
      sortedDocuments,
      skippedCount,
    } = params;

    const headerH = 20;
    const colNumW = 28;
    const colDateW = 76;
    const colDocW = contentWidth - colNumW - colDateW;

    coverPage.drawRectangle({
      x: COVER_MARGIN,
      y: startY - headerH,
      width: contentWidth,
      height: headerH,
      color: BUNDLE_COLORS.brand,
    });
    coverPage.drawText(cleanWinAnsi('ÍNDICE DE DOCUMENTOS'), {
      x: COVER_MARGIN + 8,
      y: startY - 13.5,
      size: 8.5,
      font: titleFont,
      color: BUNDLE_COLORS.white,
    });

    const theadY = startY - headerH - 18;
    coverPage.drawRectangle({
      x: COVER_MARGIN,
      y: theadY,
      width: contentWidth,
      height: 18,
      color: BUNDLE_COLORS.brand,
      borderColor: BUNDLE_COLORS.brand,
      borderWidth: 0.5,
    });
    coverPage.drawText('#', {
      x: COVER_MARGIN + 7,
      y: theadY + 5.5,
      size: 7.5,
      font: titleFont,
      color: BUNDLE_COLORS.white,
    });
    coverPage.drawText('DOCUMENTO', {
      x: COVER_MARGIN + colNumW + 6,
      y: theadY + 5.5,
      size: 7.5,
      font: titleFont,
      color: BUNDLE_COLORS.white,
    });
    coverPage.drawText('DATA', {
      x: COVER_MARGIN + colNumW + colDocW + 6,
      y: theadY + 5.5,
      size: 7.5,
      font: titleFont,
      color: BUNDLE_COLORS.white,
    });

    const rowH = 18;
    let cursorY = theadY;
    sortedDocuments.slice(0, 18).forEach((document, index) => {
      cursorY -= rowH;
      coverPage.drawRectangle({
        x: COVER_MARGIN,
        y: cursorY,
        width: colNumW,
        height: rowH,
        borderColor: BUNDLE_COLORS.border,
        borderWidth: 0.5,
      });
      coverPage.drawRectangle({
        x: COVER_MARGIN + colNumW,
        y: cursorY,
        width: colDocW,
        height: rowH,
        borderColor: BUNDLE_COLORS.border,
        borderWidth: 0.5,
      });
      coverPage.drawRectangle({
        x: COVER_MARGIN + colNumW + colDocW,
        y: cursorY,
        width: colDateW,
        height: rowH,
        borderColor: BUNDLE_COLORS.border,
        borderWidth: 0.5,
      });

      const docTitle =
        document.title || document.originalName || document.fileKey;
      const dateLabel = this.formatDate(document.date) || '-';

      coverPage.drawText(String(index + 1), {
        x: COVER_MARGIN + 7,
        y: cursorY + 5.5,
        size: 8,
        font: textFont,
        color: BUNDLE_COLORS.secondary,
      });
      coverPage.drawText(this.fitSingleLine(docTitle, 74), {
        x: COVER_MARGIN + colNumW + 6,
        y: cursorY + 5.5,
        size: 8,
        font: textFont,
        color: BUNDLE_COLORS.ink,
      });
      coverPage.drawText(cleanWinAnsi(dateLabel), {
        x: COVER_MARGIN + colNumW + colDocW + 6,
        y: cursorY + 5.5,
        size: 8,
        font: textFont,
        color: BUNDLE_COLORS.secondary,
      });
    });

    if (sortedDocuments.length > 18) {
      cursorY -= 16;
      const extraCount = sortedDocuments.length - 18;
      const extraLabel =
        extraCount === 1 ? 'documento anexado' : 'documentos anexados';
      coverPage.drawText(
        cleanWinAnsi(
          `E mais ${extraCount} ${extraLabel} nas páginas seguintes.`,
        ),
        {
          x: COVER_MARGIN,
          y: cursorY,
          size: 8.5,
          font: textFont,
          color: BUNDLE_COLORS.secondary,
        },
      );
    }

    if (skippedCount > 0) {
      cursorY -= 16;
      coverPage.drawText(
        cleanWinAnsi(
          'Observação: alguns PDFs inválidos ou indisponíveis foram ignorados durante a montagem.',
        ),
        {
          x: COVER_MARGIN,
          y: cursorY,
          size: 8,
          font: textFont,
          color: BUNDLE_COLORS.warning,
        },
      );
    }
  }

  private drawCoverFooter(params: {
    coverPage: PDFPage;
    titleFont: PDFFont;
    textFont: PDFFont;
    contentWidth: number;
    importedDocuments: number;
    generatedAt: string;
  }): void {
    const {
      coverPage,
      titleFont,
      textFont,
      contentWidth,
      importedDocuments,
      generatedAt,
    } = params;
    const primaryY = 34;
    const secondaryY = 23;
    const rightEdge = COVER_MARGIN + contentWidth;

    coverPage.drawLine({
      start: { x: COVER_MARGIN, y: primaryY + 12 },
      end: { x: rightEdge, y: primaryY + 12 },
      thickness: 0.5,
      color: BUNDLE_COLORS.border,
    });

    coverPage.drawText(cleanWinAnsi('Emitido pelo SGS'), {
      x: COVER_MARGIN,
      y: primaryY,
      size: 7,
      font: titleFont,
      color: BUNDLE_COLORS.ink,
    });

    coverPage.drawText(cleanWinAnsi(`Gerado em ${generatedAt}`), {
      x: COVER_MARGIN,
      y: secondaryY,
      size: 7,
      font: textFont,
      color: BUNDLE_COLORS.muted,
    });

    const docsUnit = importedDocuments === 1 ? 'documento' : 'documentos';
    const rightPrimary = cleanWinAnsi(
      `Capa · ${importedDocuments} ${docsUnit}`,
    );
    const rightSecondary = cleanWinAnsi('Documento eletrônico SGS');
    coverPage.drawText(rightPrimary, {
      x: rightEdge - textFont.widthOfTextAtSize(rightPrimary, 7),
      y: primaryY,
      size: 7,
      font: textFont,
      color: BUNDLE_COLORS.muted,
    });
    coverPage.drawText(rightSecondary, {
      x: rightEdge - textFont.widthOfTextAtSize(rightSecondary, 7),
      y: secondaryY,
      size: 7,
      font: textFont,
      color: BUNDLE_COLORS.muted,
    });
  }

  private fitSingleLine(value: string, maxChars: number): string {
    const clean = cleanWinAnsi(value).replace(/\s+/g, ' ').trim();
    if (!clean) return '-';
    return clean.length > maxChars ? clean.slice(0, maxChars) : clean;
  }

  private diagnosticFingerprint(value: string): string {
    return createHash('sha256').update(value).digest('hex').slice(0, 16);
  }

  private getDateValue(date?: string | Date | null): number {
    if (!date) return Number.MAX_SAFE_INTEGER;
    const parsed = new Date(date);
    return Number.isNaN(parsed.getTime())
      ? Number.MAX_SAFE_INTEGER
      : parsed.getTime();
  }

  private formatDate(date?: string | Date | null): string {
    if (!date) return '';
    const parsed = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(parsed.getTime())) {
      return '';
    }
    // Datas de calendário (YYYY-MM-DD ou meia-noite UTC) saem como estão;
    // só instantes reais são convertidos para o horário de Brasília.
    return formatBrDate(date instanceof Date ? date.toISOString() : date);
  }

  private buildFileName(
    moduleName: string,
    filters: WeeklyBundleFilters,
  ): string {
    const safeModuleName = moduleName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    return `${safeModuleName || 'documentos'}-semana-${filters.year}-${String(filters.week).padStart(2, '0')}.pdf`;
  }
}
