import type { jsPDF } from 'jspdf';
import type autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import { normalizePdfWinAnsiText } from '../utils/pdf-winansi.util';
import { isLgpdErasedPersonName } from './pdf-signature-labels';

export type Rgb = [number, number, number];

export type StandardPdfVariant = 'standard' | 'pt';

export type StandardPdfLayout = {
  pageWidth: number;
  pageHeight: number;
  margin: number;
  contentWidth: number;
  headerBottomY: number;
  contentTopY: number;
  safeBottomY: number;
  sectionBandHeight: number;
  sectionGap: number;
  gridLineWidth: number;
  variant: StandardPdfVariant;
};

export const STANDARD_PDF = {
  pageWidth: 210,
  pageHeight: 297,
  margin: 14,
  contentWidth: 182,
  headerBottomY: 26,
  contentTopY: 30,
  safeBottomY: 274,
  sectionBandHeight: 8.7,
  gridLineWidth: 0.18,
  industrialBlue: [31, 78, 121] as Rgb,
  inkDark: [15, 23, 42] as Rgb,
  inkMuted: [71, 85, 105] as Rgb,
  ptTextMuted: [100, 116, 139] as Rgb,
  ptBorder: [214, 220, 228] as Rgb,
  ptBorderStrong: [148, 163, 184] as Rgb,
  ptSurfaceMuted: [247, 249, 252] as Rgb,
  headerMeta: [226, 232, 240] as Rgb,
  gridBorder: [203, 213, 225] as Rgb,
  white: [255, 255, 255] as Rgb,
} as const;

export const PT_PDF_LAYOUT: StandardPdfLayout = {
  pageWidth: STANDARD_PDF.pageWidth,
  pageHeight: STANDARD_PDF.pageHeight,
  margin: 15,
  contentWidth: 180,
  headerBottomY: STANDARD_PDF.headerBottomY,
  contentTopY: STANDARD_PDF.contentTopY,
  safeBottomY: 273,
  sectionBandHeight: 8.8,
  sectionGap: 5,
  gridLineWidth: STANDARD_PDF.gridLineWidth,
  variant: 'pt',
};

export function resolveStandardPdfLayout(
  ctx?: Pick<StandardPdfContext, 'layout'> | null,
): StandardPdfLayout {
  const layout = ctx?.layout;
  return {
    pageWidth: layout?.pageWidth ?? STANDARD_PDF.pageWidth,
    pageHeight: layout?.pageHeight ?? STANDARD_PDF.pageHeight,
    margin: layout?.margin ?? STANDARD_PDF.margin,
    contentWidth: layout?.contentWidth ?? STANDARD_PDF.contentWidth,
    headerBottomY: layout?.headerBottomY ?? STANDARD_PDF.headerBottomY,
    contentTopY: layout?.contentTopY ?? STANDARD_PDF.contentTopY,
    safeBottomY: layout?.safeBottomY ?? STANDARD_PDF.safeBottomY,
    sectionBandHeight:
      layout?.sectionBandHeight ?? STANDARD_PDF.sectionBandHeight,
    sectionGap: layout?.sectionGap ?? 4.5,
    gridLineWidth: layout?.gridLineWidth ?? STANDARD_PDF.gridLineWidth,
    variant: layout?.variant ?? 'standard',
  };
}

export type StandardPdfContext = {
  doc: jsPDF;
  y: number;
  pageTop?: number;
  isDraft?: boolean;
  layout?: Partial<StandardPdfLayout>;
  decoratePage?: (ctx: StandardPdfContext) => number | void;
};

export function createStandardPdfContext(
  doc: jsPDF,
  layout?: Partial<StandardPdfLayout>,
): StandardPdfContext {
  const isPt = layout?.variant === 'pt';
  const margin = layout?.margin ?? STANDARD_PDF.margin;
  const hasPageSize =
    'internal' in doc &&
    Boolean(doc.internal?.pageSize) &&
    'getWidth' in doc.internal.pageSize &&
    'getHeight' in doc.internal.pageSize;
  let resolvedLayout = layout;
  if (isPt && layout && hasPageSize) {
    const docPageWidth = doc.internal.pageSize.getWidth();
    const docPageHeight = doc.internal.pageSize.getHeight();
    resolvedLayout = {
      ...layout,
      pageWidth: docPageWidth,
      pageHeight: docPageHeight,
      contentWidth: docPageWidth - margin * 2,
      safeBottomY:
        layout.safeBottomY === PT_PDF_LAYOUT.safeBottomY
          ? docPageHeight - 24
          : layout.safeBottomY,
    };
  }
  const contentTopY = resolvedLayout?.contentTopY ?? STANDARD_PDF.contentTopY;
  return {
    doc,
    y: contentTopY,
    pageTop: contentTopY,
    isDraft: false,
    layout: resolvedLayout,
  };
}

export type StandardHeaderOptions = {
  title: string;
  code: string;
  isDocumentNumber?: boolean;
  version?: string;
  date?: string;
  dateLabel?: string;
  status?: string;
  companyName?: string;
  logoBase64?: string | null;
  logoFormat?: 'PNG' | 'JPEG';
  isDraft?: boolean;
  margin?: number;
  contentWidth?: number;
  variant?: StandardPdfVariant;
};

export type StandardFooterOptions = {
  code: string;
  generatedAt: string;
  issuer?: string;
  isDraft?: boolean;
  margin?: number;
  variant?: StandardPdfVariant;
  skipHeader?: boolean;
  drawWatermark?: boolean;
};

export type StandardMetadataFieldTone =
  'danger' | 'warning' | 'success' | 'info' | 'default';

export type StandardMetadataField = {
  label: string;
  value?: string | number | null;
  tone?: StandardMetadataFieldTone;
  textColor?: Rgb;
};

export type StandardChecklistRow = {
  question?: string;
  answer?: string;
  justification?: string;
};

export type StandardEvidenceGalleryItem = {
  title?: string;
  description?: string;
  meta?: string;
  source?: string;
};

function resolveStandardFieldToneColor(
  tone?: StandardMetadataFieldTone,
  variant: StandardPdfVariant = 'standard',
): Rgb {
  if (tone === 'danger') return [185, 28, 28];
  if (tone === 'warning') return [180, 83, 9];
  if (tone === 'success') {
    return variant === 'pt' ? [22, 101, 52] : [21, 128, 61];
  }
  if (tone === 'info') return STANDARD_PDF.industrialBlue;
  return STANDARD_PDF.inkDark;
}

export type StandardSignatureProofMode =
  'signature' | 'operational_ack' | 'recorded' | 'lgpd_hidden' | 'unsigned';

export type StandardSignatureEntry = {
  label: string;
  name: string;
  role?: string;
  date?: string;
  imageData?: string | null;
  imageFormat?: 'PNG' | 'JPEG' | 'WEBP';
  signatureType?: string | null;
  signatureHash?: string | null;
  proofMode?: StandardSignatureProofMode;
};

export type StandardClosingOptions = {
  code: string;
  validationUrl: string;
  hash?: string | null;
  signatures?: StandardSignatureEntry[];
  title?: string;
  subtitle?: string;
  isDraft?: boolean;
  accentColor?: Rgb;
};

type AutoTableDoc = jsPDF & { lastAutoTable?: { finalY?: number } };

const STANDARD_WINANSI_WRAPPED = Symbol('standardWinAnsiFallbackWrapped');

export function applyStandardWinAnsiFallback(doc: jsPDF): jsPDF {
  const target = doc as jsPDF & { [STANDARD_WINANSI_WRAPPED]?: boolean };
  if (target[STANDARD_WINANSI_WRAPPED]) {
    return doc;
  }
  target[STANDARD_WINANSI_WRAPPED] = true;

  const originalText = doc.text.bind(doc) as (
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => jsPDF;
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const normalized = Array.isArray(text)
      ? text.map((line) => normalizePdfWinAnsiText(String(line)))
      : normalizePdfWinAnsiText(String(text));
    return originalText(normalized, x, y, options, transform);
  }) as jsPDF['text'];

  const originalSplit = doc.splitTextToSize.bind(doc) as (
    text: string,
    maxLen: number,
    options?: unknown,
  ) => string[];
  doc.splitTextToSize = ((text: string, maxLen: number, options?: unknown) =>
    originalSplit(
      normalizePdfWinAnsiText(String(text)),
      maxLen,
      options,
    )) as jsPDF['splitTextToSize'];

  return doc;
}

export function cleanWinAnsi(value: unknown): string {
  if (value === undefined || value === null || value === '') return '-';
  const raw =
    typeof value === 'string'
      ? value
      : typeof value === 'number' ||
          typeof value === 'boolean' ||
          typeof value === 'bigint'
        ? value.toString()
        : value instanceof Date
          ? value.toISOString()
          : JSON.stringify(value) || '-';
  const normalized = normalizePdfWinAnsiText(raw);
  if (normalized.includes('\n')) {
    const multiline = normalized
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
      .join('\n')
      .trim();
    return multiline || '-';
  }
  return normalized.replace(/[ \t]+/g, ' ').trim() || '-';
}

const UUID_VALUE_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_HEX_ID_PATTERN = /^[0-9a-f]{24,32}$/i;
const PREFIX_ID_PATTERN =
  /^(?:emp|company|comp|org|tenant|site|obra|unit|usr|user|resp|id)[-_]?\d+$/i;

export function isIdShapedValue(value?: string | null): boolean {
  const normalized = String(value ?? '').trim();
  if (!normalized) return false;
  return (
    UUID_VALUE_PATTERN.test(normalized) ||
    COMPACT_HEX_ID_PATTERN.test(normalized) ||
    PREFIX_ID_PATTERN.test(normalized)
  );
}

export function resolveSafeDisplayName(
  value?: string | null,
  fallback = '-',
): string {
  const normalized = String(value ?? '').trim();
  if (!normalized || isIdShapedValue(normalized)) return fallback;
  return normalized;
}

export function resolveCompanyNameWithoutCnpj(
  razaoSocial?: string | null,
  cnpj?: string | null,
): string {
  const name = String(razaoSocial || '').trim();
  if (!name || isIdShapedValue(name)) return '';
  const digits = String(cnpj || '').replace(/\D/g, '');
  const suffix = /\s*[·\-–|,]?\s*CNPJ\s*:?\s*([\d.\-/\s]+)\s*$/i.exec(name);
  if (!suffix) return name;
  const suffixDigits = (suffix[1] ?? '').replace(/\D/g, '');
  if (digits && suffixDigits && suffixDigits !== digits) return name;
  const resolved = name.slice(0, suffix.index).trim() || name;
  return isIdShapedValue(resolved) ? '' : resolved;
}

export function formatCnpj(value?: string | null): string {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 14) {
    return digits.replace(
      /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
      '$1.$2.$3/$4-$5',
    );
  }
  return trimmed;
}

export function extractCompanyCnpj(
  razaoSocial?: string | null,
  cnpj?: string | null,
): string | undefined {
  const direct = formatCnpj(cnpj);
  if (direct) return direct;
  const name = String(razaoSocial || '').trim();
  if (!name) return undefined;
  const suffix = /\s*[·\-–|,]?\s*CNPJ\s*:?\s*([\d.\-/\s]+)\s*$/i.exec(name);
  const extracted = formatCnpj(suffix?.[1]);
  return extracted || undefined;
}

export function extractInlineLogoDataUrl(
  logoUrl?: string | null,
): { base64: string; format: 'PNG' | 'JPEG' } | null {
  if (!logoUrl || typeof logoUrl !== 'string') return null;
  const match = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(logoUrl.trim());
  if (!match) return null;
  const format = match[1].toLowerCase() === 'png' ? 'PNG' : 'JPEG';
  return { base64: match[2], format };
}

export function wrapTextToWidth(
  doc: jsPDF,
  value: unknown,
  maxWidth: number,
): string[] {
  const initial = splitStandardText(doc, value, maxWidth);
  const result: string[] = [];
  for (const line of initial) {
    if (doc.getTextWidth(line) <= maxWidth) {
      result.push(line);
      continue;
    }
    let current = '';
    for (const ch of line) {
      const candidate = current + ch;
      if (current && doc.getTextWidth(candidate) > maxWidth) {
        result.push(current);
        current = ch;
      } else {
        current = candidate;
      }
    }
    if (current) result.push(current);
  }
  return result.length ? result : ['-'];
}

function splitUrlIntoSegments(source: string): string[] {
  const segments: string[] = [];
  let token = '';
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] ?? '';
    if (ch === '?' || ch === '&') {
      if (token) segments.push(token);
      token = ch;
      continue;
    }
    token += ch;
    if (ch === '/' && source[i + 1] !== '/') {
      segments.push(token);
      token = '';
    }
  }
  if (token) segments.push(token);
  return segments;
}

export function wrapUrlToWidth(
  doc: jsPDF,
  value: unknown,
  maxWidth: number,
): string[] {
  const source = cleanWinAnsi(value).trim();
  if (!source || source === '-') return ['-'];
  const fits = (text: string) => doc.getTextWidth(text) <= maxWidth;
  if (fits(source)) return [source];

  const lines: string[] = [];
  let current = '';
  for (const segment of splitUrlIntoSegments(source)) {
    const candidate = current ? `${current}${segment}` : segment;
    if (fits(candidate)) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    if (fits(segment)) {
      current = segment;
    } else {
      const fallback = wrapTextToWidth(doc, segment, maxWidth);
      lines.push(...fallback.slice(0, -1));
      current = fallback[fallback.length - 1] ?? '';
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : ['-'];
}

export function splitStandardText(
  doc: jsPDF,
  value: unknown,
  maxWidth: number,
): string[] {
  const raw = doc.splitTextToSize(cleanWinAnsi(value), maxWidth) as
    string | string[];
  return Array.isArray(raw) ? raw : [String(raw)];
}

export function formatBrDate(value?: string | Date | null): string {
  if (!value) return '-';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [year, month, day] = trimmed.split('-');
      return `${day}/${month}/${year}`;
    }
    const midnightIso = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.000)?Z$/i.exec(
      trimmed,
    );
    if (midnightIso) {
      return `${midnightIso[3]}/${midnightIso[2]}/${midnightIso[1]}`;
    }
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return cleanWinAnsi(value);
  if (
    parsed.getUTCHours() === 0 &&
    parsed.getUTCMinutes() === 0 &&
    parsed.getUTCSeconds() === 0 &&
    parsed.getUTCMilliseconds() === 0
  ) {
    const day = String(parsed.getUTCDate()).padStart(2, '0');
    const month = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const year = parsed.getUTCFullYear();
    return `${day}/${month}/${year}`;
  }
  return parsed.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

export function formatBrDateTime(
  value?: string | Date | null,
  options?: { defaultMidnightForDateOnly?: boolean },
): string {
  if (!value) return '-';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const formattedDate = formatBrDate(trimmed);
      return options?.defaultMidnightForDateOnly
        ? `${formattedDate} 00:00`
        : formattedDate;
    }
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return cleanWinAnsi(value);
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(parsed);
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  const rawHour = byType.get('hour') ?? '00';
  const hour = rawHour === '24' ? '00' : rawHour;
  return `${byType.get('day')}/${byType.get('month')}/${byType.get('year')} ${hour}:${byType.get('minute')}`;
}

export function drawStandardPageBackground(ctx: StandardPdfContext): void {
  const layout = resolveStandardPdfLayout(ctx);
  ctx.doc.setFillColor(...STANDARD_PDF.white);
  ctx.doc.rect(0, 0, layout.pageWidth, layout.pageHeight, 'F');
}

export function decorateStandardPage(ctx: StandardPdfContext): number {
  const layout = resolveStandardPdfLayout(ctx);
  const previousY = ctx.y;
  drawStandardPageBackground(ctx);
  let nextTop = layout.contentTopY;
  if (ctx.decoratePage) {
    ctx.y = layout.margin;
    const decoratedTop = ctx.decoratePage(ctx);
    if (typeof decoratedTop === 'number') {
      nextTop = Math.max(nextTop, decoratedTop);
    }
  }
  ctx.pageTop = nextTop;
  ctx.y = previousY;
  return nextTop;
}

export function startNewStandardPage(ctx: StandardPdfContext): number {
  const layout = resolveStandardPdfLayout(ctx);
  ctx.doc.addPage();
  const nextTop = ctx.decoratePage
    ? decorateStandardPage(ctx)
    : layout.contentTopY;
  ctx.y = Math.max(layout.contentTopY, nextTop);
  ctx.pageTop = ctx.y;
  return ctx.y;
}

export function ensureStandardSpace(
  ctx: StandardPdfContext,
  neededHeight: number,
): void {
  const layout = resolveStandardPdfLayout(ctx);
  if (ctx.y + neededHeight <= layout.safeBottomY) return;
  if (ctx.decoratePage) {
    startNewStandardPage(ctx);
    return;
  }
  ctx.doc.addPage();
  ctx.y = layout.contentTopY;
}

export function drawStandardSectionBand(
  doc: jsPDF,
  y: number,
  title: string,
  layoutInput?: Pick<
    StandardPdfLayout,
    | 'margin'
    | 'contentWidth'
    | 'sectionBandHeight'
    | 'gridLineWidth'
    | 'variant'
  > & { strokeColor?: Rgb },
): number {
  const margin = layoutInput?.margin ?? STANDARD_PDF.margin;
  const contentWidth = layoutInput?.contentWidth ?? STANDARD_PDF.contentWidth;
  const sectionBandHeight =
    layoutInput?.sectionBandHeight ?? STANDARD_PDF.sectionBandHeight;
  const gridLineWidth =
    layoutInput?.gridLineWidth ?? STANDARD_PDF.gridLineWidth;
  const isPt = layoutInput?.variant === 'pt';
  const { industrialBlue, white } = STANDARD_PDF;
  doc.setFillColor(...industrialBlue);
  doc.setDrawColor(...(layoutInput?.strokeColor ?? industrialBlue));
  doc.setLineWidth(gridLineWidth);
  doc.rect(margin, y, contentWidth, sectionBandHeight, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isPt ? 8.5 : 9);
  doc.setTextColor(...white);
  doc.text(
    cleanWinAnsi(title).toUpperCase(),
    margin + 3.5,
    y + (isPt ? 6 : 5.9),
  );
  return y + sectionBandHeight;
}

function drawHeaderLogoOrFallback(
  doc: jsPDF,
  options: StandardHeaderOptions,
): number {
  const isPt = options.variant === 'pt';
  const logoMaxW = 45;
  const logoMaxH = 14;
  const logoX = options.margin ?? STANDARD_PDF.margin;
  const logoY = isPt ? 8 : 6;

  if (options.logoBase64) {
    try {
      const dataUrl = options.logoBase64.startsWith('data:image/')
        ? options.logoBase64
        : `data:image/${(options.logoFormat || 'PNG').toLowerCase()};base64,${options.logoBase64}`;
      const imgProps = doc.getImageProperties(dataUrl);
      const format =
        options.logoFormat ||
        imgProps.fileType ||
        (/jpeg|jpg/i.test(dataUrl.slice(0, 32)) ? 'JPEG' : 'PNG');
      const ratio = Math.min(
        logoMaxW / Math.max(1, imgProps.width),
        logoMaxH / Math.max(1, imgProps.height),
      );
      const w = imgProps.width * ratio;
      const h = imgProps.height * ratio;
      const platePadX = 2;
      const platePadY = 1.4;
      const plateW = w + platePadX * 2;
      const plateH = h + platePadY * 2;
      const plateY = logoY + (logoMaxH - plateH) / 2;
      doc.setFillColor(...STANDARD_PDF.white);
      doc.rect(logoX, plateY, plateW, plateH, 'F');
      doc.addImage(
        dataUrl,
        format,
        logoX + platePadX,
        plateY + platePadY,
        w,
        h,
      );
      return logoX + Math.max(plateW, 26) + 5;
    } catch {
      // Fallback textual abaixo
    }
  }

  const fallbackName = cleanWinAnsi(options.companyName || 'Empresa');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...STANDARD_PDF.white);
  let nameLines: string[] = [];
  for (const size of [9.5, 8.5, 7.5, 7]) {
    doc.setFontSize(size);
    nameLines = splitStandardText(doc, fallbackName, logoMaxW);
    if (nameLines.length <= 3) break;
  }
  const lineH = 3.6;
  const startY = isPt
    ? logoY + 5 - ((nameLines.length - 1) * lineH) / 2 + 1
    : logoY + 7 - ((nameLines.length - 1) * lineH) / 2;
  doc.text(nameLines, logoX, startY);
  return logoX + logoMaxW + 5;
}

function resolveSecondaryHeaderStatus(options: StandardHeaderOptions): string {
  if (!options.isDraft) {
    return 'Documento oficial';
  }
  if (
    options.variant === 'pt' &&
    cleanWinAnsi(options.status).trim().toLowerCase() === 'rascunho'
  ) {
    return 'Sem validade oficial';
  }
  return 'Rascunho';
}

export function drawStandardHeader(
  doc: jsPDF,
  options: StandardHeaderOptions,
): void {
  const isPt = options.variant === 'pt';
  const margin = options.margin ?? STANDARD_PDF.margin;
  const contentWidth = options.contentWidth ?? STANDARD_PDF.contentWidth;
  const { headerBottomY } = STANDARD_PDF;
  const pageWidth = isPt ? margin * 2 + contentWidth : STANDARD_PDF.pageWidth;
  const logoY = isPt ? 8 : 6;

  doc.setFillColor(...STANDARD_PDF.industrialBlue);
  doc.rect(0, 0, pageWidth, headerBottomY, 'F');

  const titleX = drawHeaderLogoOrFallback(doc, options);
  const statusBlockW = 36;
  const titleW = Math.max(
    50,
    margin + contentWidth - statusBlockW - titleX - 4,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(...STANDARD_PDF.white);
  const titleLines = splitStandardText(doc, options.title, titleW).slice(0, 2);
  doc.text(titleLines, titleX, isPt ? logoY + 5.5 : 13.5);

  const idPrefix = options.isDocumentNumber ? 'Nº' : 'Código:';
  const metaLine = [
    `${idPrefix} ${cleanWinAnsi(options.code)}`,
    `Rev. ${cleanWinAnsi(options.version || '1')}`,
    options.date
      ? `${cleanWinAnsi(options.dateLabel || 'Emissão')}: ${cleanWinAnsi(options.date)}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...STANDARD_PDF.headerMeta);
  const metaLines = splitStandardText(doc, metaLine, titleW).slice(0, 2);
  const metaY = isPt
    ? logoY + 10.5 + Math.max(0, titleLines.length - 1) * 5.5
    : 18.5;
  doc.text(metaLines, titleX, metaY);

  const rightX = margin + contentWidth;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...STANDARD_PDF.white);
  doc.text(cleanWinAnsi(options.status), rightX, isPt ? logoY + 6 : 14, {
    align: 'right',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...STANDARD_PDF.headerMeta);
  doc.text(
    resolveSecondaryHeaderStatus(options),
    rightX,
    isPt ? logoY + 10.5 : 18.5,
    { align: 'right' },
  );
}

export function applyStandardInstitutionalHeader(
  ctx: StandardPdfContext,
  options: StandardHeaderOptions,
): number {
  const layout = resolveStandardPdfLayout(ctx);
  ctx.decoratePage = () => {
    drawStandardHeader(ctx.doc, {
      ...options,
      margin: layout.margin,
      contentWidth: layout.contentWidth,
      variant: layout.variant,
      isDraft: ctx.isDraft ?? options.isDraft,
    });
    return layout.contentTopY;
  };
  const topY = decorateStandardPage(ctx);
  ctx.y = topY;
  return topY;
}

export function applyStandardDraftWatermark(doc: jsPDF): void {
  const pages = doc.getNumberOfPages();
  const watermarkText = 'RASCUNHO';
  const capHeightMm = 90 * 0.3528 * 0.72;
  const cos45 = Math.SQRT1_2;

  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(90);
    doc.setTextColor(150, 150, 150);
    const textWidth = doc.getTextWidth(watermarkText);
    const startX =
      pageWidth / 2 - (textWidth / 2) * cos45 + (capHeightMm / 2) * cos45;
    const startY =
      pageHeight / 2 + (textWidth / 2) * cos45 + (capHeightMm / 2) * cos45;
    if ('setGState' in doc && 'GState' in doc) {
      doc.setGState(doc.GState({ opacity: 0.15 }));
    }
    doc.text(watermarkText, startX, startY, { angle: 45 });
    if ('setGState' in doc && 'GState' in doc) {
      doc.setGState(doc.GState({ opacity: 1 }));
    }
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7);
    doc.setTextColor(120, 120, 120);
    doc.text(
      'RASCUNHO — NÃO É DOCUMENTO OFICIAL',
      pageWidth / 2,
      pageHeight - 4.3,
      { align: 'center' },
    );
  }
}

type PtGridPadding = { baseOffset: number; gap: number; bottom: number };
type PtGridRowMetric = {
  labelLines: string[];
  valueLines: string[];
  rowHeight: number;
};
type PtGridRowGroup = {
  rowFields: StandardMetadataField[];
  rowData: PtGridRowMetric[];
  rowHeight: number;
};

const PT_LABEL_LINE_HEIGHT = 2.9;
const PT_VALUE_LINE_HEIGHT = 3.81;
const PT_GRID_STANDARD_PADDING: PtGridPadding = {
  baseOffset: 4.2,
  gap: 1.5,
  bottom: 3.4,
};
const PT_GRID_COMPACT_PADDING: PtGridPadding = {
  baseOffset: 3.7,
  gap: 1.1,
  bottom: 2.6,
};

function computePtGridRowHeight(
  labelLines: string[],
  valueLines: string[],
  padding: PtGridPadding,
): number {
  if (labelLines.length === 0 && valueLines.length === 0) {
    return padding.baseOffset + padding.bottom;
  }
  if (valueLines.length === 0) {
    return (
      padding.baseOffset +
      Math.max(0, labelLines.length - 1) * PT_LABEL_LINE_HEIGHT +
      padding.bottom
    );
  }
  const valueStartOffset =
    labelLines.length > 0
      ? padding.baseOffset +
        labelLines.length * PT_LABEL_LINE_HEIGHT +
        padding.gap
      : padding.baseOffset;
  return (
    valueStartOffset +
    Math.max(0, valueLines.length - 1) * PT_VALUE_LINE_HEIGHT +
    padding.bottom
  );
}

function splitTallPtGridRowGroup(
  group: PtGridRowGroup,
  maxRowHeight: number,
  padding: PtGridPadding,
): PtGridRowGroup[] {
  if (group.rowHeight <= maxRowHeight) {
    return [group];
  }
  const maxLabelLines = Math.max(
    1,
    ...group.rowData.map((cell) => cell.labelLines.length),
  );
  const overhead =
    padding.baseOffset +
    maxLabelLines * PT_LABEL_LINE_HEIGHT +
    padding.gap +
    padding.bottom;
  const maxLinesPerChunk = Math.max(
    1,
    Math.floor((maxRowHeight - overhead) / PT_VALUE_LINE_HEIGHT) + 1,
  );
  const totalLines = Math.max(
    1,
    ...group.rowData.map((cell) => cell.valueLines.length),
  );

  const chunks: PtGridRowGroup[] = [];
  for (let offset = 0; offset < totalLines; offset += maxLinesPerChunk) {
    const chunkData: PtGridRowMetric[] = group.rowData.map((cell) => {
      const valueSlice = cell.valueLines.slice(
        offset,
        offset + maxLinesPerChunk,
      );
      const labelLines =
        offset === 0
          ? cell.labelLines
          : valueSlice.length > 0
            ? [`${cell.labelLines[0] ?? ''} (CONT.)`.trim()]
            : [];
      return {
        labelLines,
        valueLines: valueSlice,
        rowHeight: computePtGridRowHeight(labelLines, valueSlice, padding),
      };
    });
    chunks.push({
      rowFields: group.rowFields,
      rowData: chunkData,
      rowHeight: Math.max(...chunkData.map((x) => x.rowHeight)),
    });
  }
  return chunks;
}

function measurePtGridRowGroups(
  ctx: StandardPdfContext,
  fields: StandardMetadataField[],
  columns: number,
  colWidth: number,
  padding: PtGridPadding,
): PtGridRowGroup[] {
  const { doc } = ctx;
  const layout = resolveStandardPdfLayout(ctx);
  const innerWidth = Math.max(12, colWidth - 7);
  const rowMetrics: PtGridRowMetric[] = fields.map((field) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    const labelLines = splitStandardText(
      doc,
      cleanWinAnsi(field.label).toUpperCase(),
      innerWidth,
    );
    const measureTone = Boolean(field.tone && field.tone !== 'default');
    doc.setFont('helvetica', measureTone ? 'bold' : 'normal');
    doc.setFontSize(9.4);
    const valueLines = splitStandardText(doc, field.value, innerWidth);
    return {
      labelLines,
      valueLines,
      rowHeight: computePtGridRowHeight(labelLines, valueLines, padding),
    };
  });

  const topBound = Math.max(
    layout.contentTopY,
    ctx.pageTop ?? layout.contentTopY,
  );
  const maxRowHeight = Math.max(
    28,
    layout.safeBottomY - topBound - layout.sectionBandHeight - 4,
  );
  const groups: PtGridRowGroup[] = [];
  for (let i = 0; i < fields.length; i += columns) {
    const rowFields = fields.slice(i, i + columns);
    const rowData = rowMetrics.slice(i, i + columns);
    const group: PtGridRowGroup = {
      rowFields,
      rowData,
      rowHeight: Math.max(...rowData.map((x) => x.rowHeight)),
    };
    groups.push(...splitTallPtGridRowGroup(group, maxRowHeight, padding));
  }
  return groups;
}

function renderPtMetadataCell(
  doc: jsPDF,
  field: StandardMetadataField,
  data: PtGridRowMetric,
  x: number,
  cursorY: number,
  rowHeight: number,
  colIndex: number,
  padding: PtGridPadding,
): void {
  const baseX = x + 3.5;
  const baseY = cursorY + padding.baseOffset;

  if (colIndex > 0) {
    doc.setDrawColor(...STANDARD_PDF.ptBorder);
    doc.setLineWidth(0.2);
    doc.line(x, cursorY, x, cursorY + rowHeight);
  }
  if (data.labelLines.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(...STANDARD_PDF.ptTextMuted);
    doc.text(data.labelLines, baseX, baseY);
  }
  if (data.valueLines.length > 0) {
    const tone = field.tone ?? 'default';
    doc.setFont('helvetica', tone !== 'default' ? 'bold' : 'normal');
    doc.setFontSize(9.4);
    doc.setTextColor(
      ...(field.textColor ?? resolveStandardFieldToneColor(tone, 'pt')),
    );
    const valueStart =
      data.labelLines.length > 0
        ? baseY + data.labelLines.length * PT_LABEL_LINE_HEIGHT + padding.gap
        : baseY;
    doc.text(data.valueLines, baseX, valueStart);
  }
}

function renderPtMetadataChunk(
  ctx: StandardPdfContext,
  chunk: PtGridRowGroup[],
  title: string,
  colWidth: number,
  padding: PtGridPadding,
): void {
  const { doc } = ctx;
  const layout = resolveStandardPdfLayout(ctx);
  const { margin, contentWidth, sectionBandHeight, sectionGap, gridLineWidth } =
    layout;
  const totalHeight =
    sectionBandHeight + chunk.reduce((sum, row) => sum + row.rowHeight, 0);

  doc.setFillColor(...STANDARD_PDF.white);
  doc.setDrawColor(...STANDARD_PDF.gridBorder);
  doc.setLineWidth(gridLineWidth);
  doc.rect(margin, ctx.y, contentWidth, totalHeight, 'FD');
  drawStandardSectionBand(doc, ctx.y, title, {
    ...layout,
    strokeColor: STANDARD_PDF.gridBorder,
  });

  let cursorY = ctx.y + sectionBandHeight;
  chunk.forEach((row, rowIndex) => {
    row.rowFields.forEach((field, colIndex) => {
      const data = row.rowData[colIndex];
      if (!data) return;
      renderPtMetadataCell(
        doc,
        field,
        data,
        margin + colIndex * colWidth,
        cursorY,
        row.rowHeight,
        colIndex,
        padding,
      );
    });
    cursorY += row.rowHeight;
    if (rowIndex + 1 < chunk.length) {
      doc.setDrawColor(...STANDARD_PDF.ptBorder);
      doc.setLineWidth(0.2);
      doc.line(margin, cursorY, margin + contentWidth, cursorY);
    }
  });

  ctx.y += totalHeight + sectionGap;
}

function tryCompactPtGridToAvoidWidow(
  ctx: StandardPdfContext,
  fields: StandardMetadataField[],
  columns: number,
  colWidth: number,
  startIndex: number,
  availableHeight: number,
): PtGridRowGroup[] | null {
  const layout = resolveStandardPdfLayout(ctx);
  const remainingFields = fields.slice(startIndex * columns);
  const compactGroups = measurePtGridRowGroups(
    ctx,
    remainingFields,
    columns,
    colWidth,
    PT_GRID_COMPACT_PADDING,
  );
  const compactHeight =
    layout.sectionBandHeight +
    compactGroups.reduce((sum, row) => sum + row.rowHeight, 0);
  return compactHeight <= availableHeight ? compactGroups : null;
}

function collectFittingPtGridChunk(
  rowGroups: PtGridRowGroup[],
  startIndex: number,
  availableHeight: number,
  sectionBandHeight: number,
): { chunk: PtGridRowGroup[]; nextCursor: number } {
  const chunk: PtGridRowGroup[] = [];
  let cursor = startIndex;
  let consumedHeight = sectionBandHeight;

  while (cursor < rowGroups.length) {
    const next = rowGroups[cursor];
    if (!next) break;
    if (chunk.length > 0 && consumedHeight + next.rowHeight > availableHeight) {
      break;
    }
    chunk.push(next);
    consumedHeight += next.rowHeight;
    cursor += 1;
  }

  if (chunk.length === 0) {
    chunk.push(rowGroups[cursor]);
    cursor += 1;
  }
  return { chunk, nextCursor: cursor };
}

function fitShortPtMetadataGrid(
  ctx: StandardPdfContext,
  fields: StandardMetadataField[],
  rowGroups: PtGridRowGroup[],
  columns: number,
  colWidth: number,
  title: string,
  topBound: number,
  freshPageHeight: number,
  isContinuation: boolean,
): { rendered: boolean; availableHeight: number } {
  const layout = resolveStandardPdfLayout(ctx);
  let availableHeight = Math.max(0, layout.safeBottomY - ctx.y);
  const wholeGridHeight =
    layout.sectionBandHeight +
    rowGroups.reduce((sum, row) => sum + row.rowHeight, 0);

  if (
    !isContinuation &&
    rowGroups.length <= 3 &&
    ctx.y > topBound &&
    wholeGridHeight > availableHeight &&
    wholeGridHeight <= freshPageHeight
  ) {
    const compacted = tryCompactPtGridToAvoidWidow(
      ctx,
      fields,
      columns,
      colWidth,
      0,
      availableHeight,
    );
    if (compacted) {
      renderPtMetadataChunk(
        ctx,
        compacted,
        title,
        colWidth,
        PT_GRID_COMPACT_PADDING,
      );
      return { rendered: true, availableHeight };
    }
    startNewStandardPage(ctx);
    availableHeight = Math.max(0, layout.safeBottomY - ctx.y);
  }

  return { rendered: false, availableHeight };
}

function adjustPtWidowChunk(
  ctx: StandardPdfContext,
  params: {
    fields: StandardMetadataField[];
    rowGroups: PtGridRowGroup[];
    chunk: PtGridRowGroup[];
    chunkStart: number;
    cursor: number;
    columns: number;
    colWidth: number;
    title: string;
    availableHeight: number;
    freshPageHeight: number;
    topBound: number;
    isContinuation: boolean;
  },
): { action: 'compacted' | 'retry' | 'render'; cursor: number } {
  const layout = resolveStandardPdfLayout(ctx);
  if (params.rowGroups.length - params.cursor !== 1) {
    return { action: 'render', cursor: params.cursor };
  }

  const hasSplitRows =
    params.rowGroups.length !==
    Math.ceil(params.fields.length / params.columns);
  const compacted = hasSplitRows
    ? null
    : tryCompactPtGridToAvoidWidow(
        ctx,
        params.fields,
        params.columns,
        params.colWidth,
        params.chunkStart,
        params.availableHeight,
      );
  if (compacted) {
    const heading = params.isContinuation
      ? `${params.title} (continuação)`
      : params.title;
    renderPtMetadataChunk(
      ctx,
      compacted,
      heading,
      params.colWidth,
      PT_GRID_COMPACT_PADDING,
    );
    return { action: 'compacted', cursor: params.rowGroups.length };
  }

  if (params.chunk.length >= 2) {
    params.chunk.pop();
    return { action: 'render', cursor: params.cursor - 1 };
  }

  const twoRowsHeight =
    layout.sectionBandHeight +
    params.chunk[0].rowHeight +
    (params.rowGroups[params.cursor]?.rowHeight ?? 0);
  if (
    params.chunk.length === 1 &&
    ctx.y > params.topBound &&
    twoRowsHeight <= params.freshPageHeight
  ) {
    startNewStandardPage(ctx);
    return { action: 'retry', cursor: params.cursor - 1 };
  }

  return { action: 'render', cursor: params.cursor };
}

function drawPtVariantMetadataGrid(
  ctx: StandardPdfContext,
  title: string,
  fields: StandardMetadataField[],
  columns: number,
): void {
  if (
    !fields.length ||
    fields.every((field) => cleanWinAnsi(field.value) === '-')
  ) {
    return;
  }

  const layout = resolveStandardPdfLayout(ctx);
  const colWidth = layout.contentWidth / columns;
  const rowGroups = measurePtGridRowGroups(
    ctx,
    fields,
    columns,
    colWidth,
    PT_GRID_STANDARD_PADDING,
  );

  let cursor = 0;
  let isContinuation = false;
  while (cursor < rowGroups.length) {
    ensureStandardSpace(ctx, 21);
    const topBound = Math.max(
      layout.contentTopY,
      ctx.pageTop ?? layout.contentTopY,
    );
    const freshPageHeight = layout.safeBottomY - topBound;

    const shortFit = fitShortPtMetadataGrid(
      ctx,
      fields,
      rowGroups,
      columns,
      colWidth,
      title,
      topBound,
      freshPageHeight,
      isContinuation,
    );
    if (shortFit.rendered) return;
    let availableHeight = shortFit.availableHeight;

    const nextRow = rowGroups[cursor];
    if (
      nextRow &&
      layout.sectionBandHeight + nextRow.rowHeight > availableHeight &&
      layout.sectionBandHeight + nextRow.rowHeight <= freshPageHeight &&
      ctx.y > topBound
    ) {
      startNewStandardPage(ctx);
      availableHeight = Math.max(0, layout.safeBottomY - ctx.y);
    }

    const chunkStart = cursor;
    const { chunk, nextCursor } = collectFittingPtGridChunk(
      rowGroups,
      cursor,
      availableHeight,
      layout.sectionBandHeight,
    );
    const adjustment = adjustPtWidowChunk(ctx, {
      fields,
      rowGroups,
      chunk,
      chunkStart,
      cursor: nextCursor,
      columns,
      colWidth,
      title,
      availableHeight,
      freshPageHeight,
      topBound,
      isContinuation,
    });
    cursor = adjustment.cursor;
    if (adjustment.action === 'compacted') return;
    if (adjustment.action === 'retry') continue;

    renderPtMetadataChunk(
      ctx,
      chunk,
      isContinuation ? `${title} (continuação)` : title,
      colWidth,
      PT_GRID_STANDARD_PADDING,
    );
    isContinuation = true;
  }
}

type StandardGridCell = {
  label: string;
  lines: string[];
  tone?: StandardMetadataFieldTone;
};
type StandardGridRow = {
  cells: StandardGridCell[];
  height: number;
};

function buildStandardGridRows(
  doc: jsPDF,
  fields: StandardMetadataField[],
  columns: number,
  colW: number,
): StandardGridRow[] {
  const rows: StandardGridRow[] = [];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const maxRowBodyHeight =
    STANDARD_PDF.safeBottomY -
    STANDARD_PDF.contentTopY -
    STANDARD_PDF.sectionBandHeight -
    2;
  const maxLinesPerRowChunk = Math.max(
    1,
    Math.floor((maxRowBodyHeight - 8) / 3.8),
  );

  for (let i = 0; i < fields.length; i += columns) {
    const slice = fields.slice(i, i + columns);
    const fullCells = slice.map((field) => ({
      label: cleanWinAnsi(field.label).toUpperCase(),
      lines: splitStandardText(doc, field.value, colW - 6),
      tone: field.tone,
    }));
    const totalLines = Math.max(1, ...fullCells.map((c) => c.lines.length));

    for (let offset = 0; offset < totalLines; offset += maxLinesPerRowChunk) {
      const cells = fullCells.map((cell) => ({
        label: offset === 0 ? cell.label : `${cell.label} (CONT.)`,
        lines: cell.lines.slice(offset, offset + maxLinesPerRowChunk),
        tone: cell.tone,
      }));
      const chunkLines = Math.max(1, ...cells.map((c) => c.lines.length));
      rows.push({ cells, height: Math.max(11, 5.8 + chunkLines * 3.8 + 2.2) });
    }
  }
  return rows;
}

function drawStandardGridRow(
  doc: jsPDF,
  row: StandardGridRow,
  cursorY: number,
  colW: number,
): number {
  const { margin, contentWidth, gridBorder, gridLineWidth, inkDark, inkMuted } =
    STANDARD_PDF;
  doc.setFillColor(...STANDARD_PDF.white);
  doc.setDrawColor(...gridBorder);
  doc.setLineWidth(gridLineWidth);
  doc.rect(margin, cursorY, contentWidth, row.height, 'FD');

  row.cells.forEach((cell, colIndex) => {
    const x = margin + colIndex * colW;
    if (colIndex > 0) {
      doc.line(x, cursorY, x, cursorY + row.height);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...inkMuted);
    doc.text(cell.label, x + 3, cursorY + 4.2);

    const hasSemanticTone = Boolean(cell.tone && cell.tone !== 'default');
    doc.setFont('helvetica', hasSemanticTone ? 'bold' : 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(
      ...(hasSemanticTone ? resolveStandardFieldToneColor(cell.tone) : inkDark),
    );
    doc.text(cell.lines, x + 3, cursorY + 8.3);
  });

  return cursorY + row.height;
}

function computeStandardGridTakeCount(
  ctx: StandardPdfContext,
  rows: StandardGridRow[],
  rowIndex: number,
  freshPageAvail: number,
): { take: number; pageAdvanced: boolean } {
  const bodyStartY = ctx.y + STANDARD_PDF.sectionBandHeight;
  let take = 0;
  let accHeight = 0;
  while (
    rowIndex + take < rows.length &&
    (take === 0 ||
      bodyStartY + accHeight + rows[rowIndex + take].height <=
        STANDARD_PDF.safeBottomY)
  ) {
    accHeight += rows[rowIndex + take].height;
    take += 1;
  }

  if (rows.length - (rowIndex + take) !== 1) {
    return { take, pageAdvanced: false };
  }
  if (take >= 2) {
    return { take: take - 1, pageAdvanced: false };
  }
  if (take === 1 && ctx.y > STANDARD_PDF.contentTopY) {
    const twoRowsHeight =
      STANDARD_PDF.sectionBandHeight +
      rows[rowIndex].height +
      rows[rowIndex + 1].height;
    if (twoRowsHeight <= freshPageAvail) {
      ctx.doc.addPage();
      ctx.y = STANDARD_PDF.contentTopY;
      return { take: 0, pageAdvanced: true };
    }
  }
  return { take, pageAdvanced: false };
}

export function drawStandardMetadataGrid(
  ctx: StandardPdfContext,
  title: string,
  fields: StandardMetadataField[],
  columns = 2,
): void {
  if (resolveStandardPdfLayout(ctx).variant === 'pt') {
    drawPtVariantMetadataGrid(ctx, title, fields, columns);
    return;
  }
  if (!fields.length) return;
  const { doc } = ctx;
  const colW = STANDARD_PDF.contentWidth / columns;
  const rows = buildStandardGridRows(doc, fields, columns, colW);

  const freshPageAvail = STANDARD_PDF.safeBottomY - STANDARD_PDF.contentTopY;
  let rowIndex = 0;
  let isContinuation = false;
  while (rowIndex < rows.length) {
    if (
      !isContinuation &&
      rows.length <= 3 &&
      ctx.y > STANDARD_PDF.contentTopY
    ) {
      const wholeHeight =
        STANDARD_PDF.sectionBandHeight +
        rows.reduce((acc, row) => acc + row.height, 0);
      if (
        ctx.y + wholeHeight > STANDARD_PDF.safeBottomY &&
        wholeHeight <= freshPageAvail
      ) {
        doc.addPage();
        ctx.y = STANDARD_PDF.contentTopY;
      }
    }

    ensureStandardSpace(
      ctx,
      STANDARD_PDF.sectionBandHeight + rows[rowIndex].height + 2,
    );

    const { take, pageAdvanced } = computeStandardGridTakeCount(
      ctx,
      rows,
      rowIndex,
      freshPageAvail,
    );
    if (pageAdvanced) continue;

    const bandTitle = isContinuation ? `${title} (continuação)` : title;
    let cursorY = drawStandardSectionBand(doc, ctx.y, bandTitle);
    for (let i = 0; i < take; i += 1) {
      cursorY = drawStandardGridRow(doc, rows[rowIndex], cursorY, colW);
      rowIndex += 1;
    }

    ctx.y = cursorY + 4.5;
    isContinuation = true;
  }
}

function drawPtVariantNarrativeSection(
  ctx: StandardPdfContext,
  title: string,
  content?: string | null,
): void {
  if (!content) return;
  const { doc } = ctx;
  const layout = resolveStandardPdfLayout(ctx);
  const { margin, contentWidth, sectionBandHeight, sectionGap, gridLineWidth } =
    layout;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.4);
  const lines = splitStandardText(doc, content, contentWidth - 7);
  const firstBaselineOffset = 13.8;
  const lineHeight = PT_VALUE_LINE_HEIGHT;
  const bottomAfterLastBaseline = 3.6;
  const computeBoxHeight = (lineCount: number) =>
    firstBaselineOffset +
    Math.max(0, lineCount - 1) * lineHeight +
    bottomAfterLastBaseline;
  const minHeight = computeBoxHeight(1);

  if (lines.length <= 6) {
    ensureStandardSpace(ctx, computeBoxHeight(lines.length) + 2);
  }

  let cursor = 0;
  let isContinuation = false;
  while (cursor < lines.length) {
    ensureStandardSpace(ctx, minHeight + 2);
    const availableHeight = Math.max(0, layout.safeBottomY - ctx.y);
    const maxLines = Math.max(
      1,
      Math.floor((availableHeight - minHeight) / lineHeight) + 1,
    );
    const chunk = lines.slice(cursor, cursor + maxLines);
    const height = computeBoxHeight(chunk.length);
    const bandTitle = isContinuation ? `${title} (continuação)` : title;

    doc.setFillColor(...STANDARD_PDF.white);
    doc.setDrawColor(...STANDARD_PDF.gridBorder);
    doc.setLineWidth(gridLineWidth);
    doc.rect(margin, ctx.y, contentWidth, height, 'FD');
    drawStandardSectionBand(doc, ctx.y, bandTitle, {
      margin,
      contentWidth,
      sectionBandHeight,
      gridLineWidth,
      variant: 'pt',
      strokeColor: STANDARD_PDF.gridBorder,
    });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.4);
    doc.setTextColor(...STANDARD_PDF.inkDark);
    doc.text(chunk, margin + 3.5, ctx.y + firstBaselineOffset);

    ctx.y += height + sectionGap;
    cursor += chunk.length;
    isContinuation = true;
  }
}

export function drawStandardNarrativeSection(
  ctx: StandardPdfContext,
  title: string,
  content?: string | null,
): void {
  if (resolveStandardPdfLayout(ctx).variant === 'pt') {
    drawPtVariantNarrativeSection(ctx, title, content);
    return;
  }
  const { doc } = ctx;
  const { margin, contentWidth, gridBorder, gridLineWidth, inkDark } =
    STANDARD_PDF;
  const text = cleanWinAnsi(content);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.6);
  const allLines = splitStandardText(doc, text, contentWidth - 7);
  const lineH = 4.1;
  const padY = 3.5;

  if (allLines.length <= 6) {
    ensureStandardSpace(
      ctx,
      STANDARD_PDF.sectionBandHeight + allLines.length * lineH + padY * 2 + 2,
    );
  }
  let offset = 0;
  let isContinuation = false;
  while (offset < allLines.length) {
    ensureStandardSpace(
      ctx,
      STANDARD_PDF.sectionBandHeight + lineH + padY * 2 + 2,
    );
    const available =
      STANDARD_PDF.safeBottomY -
      ctx.y -
      STANDARD_PDF.sectionBandHeight -
      padY * 2;
    const take = Math.max(1, Math.floor(available / lineH));
    const chunk = allLines.slice(offset, offset + take);
    const bodyH = chunk.length * lineH + padY * 2;

    const bandTitle = isContinuation ? `${title} (continuação)` : title;
    const bodyY = drawStandardSectionBand(doc, ctx.y, bandTitle);

    doc.setFillColor(...STANDARD_PDF.white);
    doc.setDrawColor(...gridBorder);
    doc.setLineWidth(gridLineWidth);
    doc.rect(margin, bodyY, contentWidth, bodyH, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.6);
    doc.setTextColor(...inkDark);
    doc.text(chunk, margin + 3.5, bodyY + padY + 3.1);

    ctx.y = bodyY + bodyH + 4.5;
    offset += chunk.length;
    isContinuation = true;
  }
}

function normalizeSemanticCellToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const SEMANTIC_DANGER_TOKENS = [
  'critico',
  'critical',
  'alto risco',
  'risco alto',
  'nao conforme',
  'bloqueado',
  'atrasado',
  'expirado',
  'interditado',
  'interdicao',
  'vencido',
  'reprov',
  'cancelada',
  'cancelado',
  'negada',
];

const SEMANTIC_WARNING_TOKENS = [
  'alto',
  'moderad',
  'medio',
  'em validacao',
  'parcial',
  'parcialmente',
  'vence hoje',
  'vence em',
  'pendente',
  'em andamento',
  'aguardando',
  'condicionada',
  'condicionado',
];

const SEMANTIC_SUCCESS_TOKENS = [
  'conforme',
  'aprovad',
  'encerrad',
  'baixo',
  'risco baixo',
  'regularizado',
  'ok',
  'sim',
  'valido',
  'concluid',
  'liberada',
  'liberado',
];

function resolveStandardSemanticCellStyle(
  value: string,
): { textColor: Rgb; fontStyle: 'bold' | 'normal' } | null {
  const token = normalizeSemanticCellToken(value);
  if (SEMANTIC_DANGER_TOKENS.some((item) => token.includes(item))) {
    return { textColor: [185, 28, 28], fontStyle: 'bold' };
  }
  if (SEMANTIC_WARNING_TOKENS.some((item) => token.includes(item))) {
    return { textColor: [180, 83, 9], fontStyle: 'bold' };
  }
  if (SEMANTIC_SUCCESS_TOKENS.some((item) => token.includes(item))) {
    return { textColor: [22, 101, 52], fontStyle: 'bold' };
  }
  if (token === 'n/a' || token === 'na' || token === '-') {
    return { textColor: STANDARD_PDF.ptTextMuted, fontStyle: 'normal' };
  }
  return null;
}

function readRawCellText(raw: unknown): string {
  if (
    typeof raw === 'string' ||
    typeof raw === 'number' ||
    typeof raw === 'boolean'
  ) {
    return String(raw);
  }
  return '';
}

export type StandardAutoTableOptions = {
  title: string;
  head: string[][];
  body: Array<Array<string | number>>;
  columnStyles?: Record<
    number,
    { cellWidth?: number; halign?: 'left' | 'center' | 'right' }
  >;
  semanticColumns?: number[] | false;
  repeatTitleOnPageBreak?: boolean;
  overrides?: Record<string, unknown>;
};

function drawPtVariantAutoTable(
  ctx: StandardPdfContext,
  autoTableFn: typeof autoTable,
  options: StandardAutoTableOptions,
): void {
  const { doc } = ctx;
  const layout = resolveStandardPdfLayout(ctx);
  ensureStandardSpace(ctx, 34);
  drawStandardSectionBand(doc, ctx.y, options.title, layout);

  const semanticColumns = options.semanticColumns;
  autoTableFn(doc, {
    startY: ctx.y + 10.5,
    tableWidth: layout.contentWidth,
    rowPageBreak: 'avoid',
    margin: {
      left: layout.margin,
      right: layout.margin,
      top: (ctx.pageTop ?? layout.margin) + 10.5,
      bottom: 20,
    },
    showHead: 'everyPage',
    head: options.head.map((row) => row.map((cell) => String(cell))),
    body: options.body,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      textColor: STANDARD_PDF.inkDark,
      lineColor: STANDARD_PDF.gridBorder,
      lineWidth: 0.18,
      cellPadding: 2.25,
      overflow: 'linebreak',
      valign: 'top',
    },
    headStyles: {
      fillColor: STANDARD_PDF.industrialBlue,
      textColor: STANDARD_PDF.white,
      lineColor: STANDARD_PDF.industrialBlue,
      lineWidth: 0.18,
      fontStyle: 'bold',
      fontSize: 7.6,
      cellPadding: 2.15,
    },
    alternateRowStyles: {
      fillColor: STANDARD_PDF.white,
    },
    willDrawPage: (data: { pageNumber?: number }) => {
      if ((data.pageNumber || 1) <= 1) return;
      if (ctx.decoratePage) {
        decorateStandardPage(ctx);
      }
      if (options.repeatTitleOnPageBreak !== false) {
        drawStandardSectionBand(
          doc,
          ctx.pageTop ?? layout.margin,
          `${options.title} (continuação)`,
          layout,
        );
      }
    },
    didParseCell: (data: {
      section?: string;
      column: { index: number };
      cell: {
        raw?: unknown;
        styles: { textColor?: Rgb; fontStyle?: string };
      };
    }) => {
      if (
        data.section !== 'body' ||
        semanticColumns === false ||
        !Array.isArray(semanticColumns) ||
        !semanticColumns.includes(data.column.index)
      ) {
        return;
      }
      const style = resolveStandardSemanticCellStyle(
        readRawCellText(data.cell.raw),
      );
      if (!style) return;
      data.cell.styles.textColor = style.textColor;
      data.cell.styles.fontStyle = style.fontStyle;
    },
    ...(options.columnStyles ? { columnStyles: options.columnStyles } : {}),
    ...(options.overrides ?? {}),
  } as Parameters<typeof autoTable>[1]);

  const finalY = (doc as AutoTableDoc).lastAutoTable?.finalY;
  ctx.y =
    (typeof finalY === 'number' ? finalY : ctx.y + 20) + layout.sectionGap;
}

export function drawStandardAutoTable(
  ctx: StandardPdfContext,
  autoTableFn: typeof autoTable,
  options: StandardAutoTableOptions,
): void {
  if (resolveStandardPdfLayout(ctx).variant === 'pt') {
    drawPtVariantAutoTable(ctx, autoTableFn, options);
    return;
  }
  const { doc } = ctx;
  ensureStandardSpace(ctx, STANDARD_PDF.sectionBandHeight + 18);
  const tableStartY = drawStandardSectionBand(doc, ctx.y, options.title);

  autoTableFn(doc, {
    startY: tableStartY,
    rowPageBreak: 'avoid',
    head: options.head.map((row) => row.map((cell) => cleanWinAnsi(cell))),
    body: options.body.map((row) =>
      row.map((cell) => (typeof cell === 'number' ? cell : cleanWinAnsi(cell))),
    ),
    theme: 'grid',
    showHead: 'everyPage',
    tableWidth: STANDARD_PDF.contentWidth,
    margin: {
      left: STANDARD_PDF.margin,
      right: STANDARD_PDF.margin,
      top: STANDARD_PDF.contentTopY,
      bottom: 20,
    },
    styles: {
      font: 'helvetica',
      fontSize: 7.7,
      cellPadding: 2.1,
      textColor: STANDARD_PDF.inkDark,
      lineColor: STANDARD_PDF.gridBorder,
      lineWidth: STANDARD_PDF.gridLineWidth,
      valign: 'top',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: STANDARD_PDF.industrialBlue,
      textColor: STANDARD_PDF.white,
      fontStyle: 'bold',
      fontSize: 7.5,
      lineColor: STANDARD_PDF.industrialBlue,
      lineWidth: STANDARD_PDF.gridLineWidth,
    },
    alternateRowStyles: {
      fillColor: STANDARD_PDF.white,
    },
    columnStyles: options.columnStyles,
  });

  const finalY = (doc as AutoTableDoc).lastAutoTable?.finalY;
  ctx.y = (typeof finalY === 'number' ? finalY : tableStartY + 14) + 5;
}

export function drawStandardChecklistTable(
  ctx: StandardPdfContext,
  autoTableFn: typeof autoTable,
  title: string,
  rows: StandardChecklistRow[],
): void {
  if (!rows.length) return;
  const layout = resolveStandardPdfLayout(ctx);
  const hasJustification = rows.some((row) =>
    Boolean(cleanWinAnsi(row.justification).replace(/^-$/, '').trim()),
  );
  const answerWidth = 24;
  const justificationWidth = 42;
  const questionWidth = !hasJustification
    ? Math.max(96, layout.contentWidth - answerWidth)
    : Math.max(84, layout.contentWidth - answerWidth - justificationWidth);

  drawStandardAutoTable(ctx, autoTableFn, {
    title,
    head: [
      hasJustification
        ? ['Pergunta', 'Resposta', 'Justificativa']
        : ['Pergunta', 'Resposta'],
    ],
    body: rows.map((row) =>
      hasJustification
        ? [
            cleanWinAnsi(row.question),
            cleanWinAnsi(row.answer),
            cleanWinAnsi(row.justification),
          ]
        : [cleanWinAnsi(row.question), cleanWinAnsi(row.answer)],
    ),
    semanticColumns: [1],
    overrides: {
      tableWidth: layout.contentWidth,
      styles: { fontSize: 7.4, cellPadding: 2 },
      columnStyles: hasJustification
        ? {
            0: { cellWidth: questionWidth },
            1: { cellWidth: answerWidth },
            2: { cellWidth: justificationWidth },
          }
        : { 0: { cellWidth: questionWidth }, 1: { cellWidth: answerWidth } },
    },
  });
}

export function drawStandardParticipantTable(
  ctx: StandardPdfContext,
  autoTableFn: typeof autoTable,
  title: string,
  participants: Array<{ name?: string | null; role?: string | null }>,
): void {
  if (!participants.length) return;
  const layout = resolveStandardPdfLayout(ctx);
  const numberColumnWidth = 12;
  const roleColumnWidth = 52;
  const tableWidth = layout.contentWidth;
  const nameColumnWidth = tableWidth - numberColumnWidth - roleColumnWidth;

  drawStandardAutoTable(ctx, autoTableFn, {
    title,
    head: [['#', 'Nome', 'Função']],
    body: participants.map((participant, index) => [
      index + 1,
      cleanWinAnsi(participant.name),
      cleanWinAnsi(participant.role),
    ]),
    overrides: {
      tableWidth,
      columnStyles: {
        0: { cellWidth: numberColumnWidth },
        1: { cellWidth: nameColumnWidth },
        2: { cellWidth: roleColumnWidth },
      },
    },
  });
}

const EVIDENCE_CARD_PADDING = 5;
const EVIDENCE_LABEL_Y_OFFSET = 8;
const EVIDENCE_TITLE_Y_OFFSET = 13.4;
const EVIDENCE_TITLE_LINE_STEP = 4.2;
const EVIDENCE_DESC_LINE_STEP = 3.6;
const EVIDENCE_META_LINE_STEP = 3.1;

type EvidenceImageState = 'loaded' | 'missing' | 'error';

type MeasuredEvidenceCard = {
  index: number;
  dataUrl: string | null;
  imageState: EvidenceImageState;
  hasImage: boolean;
  imageWrapW: number;
  titleLines: string[];
  descLines: string[];
  metaLines: string[];
  descYOffset: number;
  metaYOffset: number;
  cardH: number;
};

function normalizeEvidenceInlineDataUrl(value?: string | null): string | null {
  const source = String(value || '').trim();
  if (!source.startsWith('data:image/')) {
    return null;
  }
  return source.replace(/\s+/g, '');
}

function inferEvidenceImageFormat(
  dataUrl: string,
): 'PNG' | 'JPEG' | 'WEBP' | 'GIF' | 'BMP' {
  const mimeMatch = /^data:image\/([a-z0-9.+-]+);base64,/i.exec(dataUrl);
  const mime = mimeMatch?.[1]?.toLowerCase() ?? '';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'JPEG';
  if (mime.includes('webp')) return 'WEBP';
  if (mime.includes('gif')) return 'GIF';
  if (mime.includes('bmp')) return 'BMP';
  return 'PNG';
}

async function resolveEvidenceImageData(
  item: StandardEvidenceGalleryItem,
  index: number,
  resolver?: (
    item: StandardEvidenceGalleryItem,
    index: number,
  ) => Promise<string | null>,
  strict = false,
): Promise<{ dataUrl: string | null; imageState: EvidenceImageState }> {
  let dataUrl: string | null = null;
  let imageState: EvidenceImageState = 'missing';

  if (resolver) {
    try {
      dataUrl = normalizeEvidenceInlineDataUrl(
        await resolver(item, index),
      );
      imageState = dataUrl ? 'loaded' : 'missing';
    } catch {
      if (strict) {
        throw new Error(
          `Evidência fotográfica ${index + 1} indisponível para emissão oficial.`,
        );
      }
      imageState = 'error';
    }
  } else {
    dataUrl = normalizeEvidenceInlineDataUrl(item.source);
    if (dataUrl) {
      imageState = 'loaded';
    }
  }

  if (!dataUrl && item.source?.startsWith('data:')) {
    dataUrl = normalizeEvidenceInlineDataUrl(item.source);
    imageState = 'loaded';
  }

  if (strict && !dataUrl) {
    throw new Error(
      `Evidência fotográfica ${index + 1} indisponível para emissão oficial.`,
    );
  }

  return { dataUrl, imageState };
}

function measureEvidenceCard(
  ctx: StandardPdfContext,
  item: StandardEvidenceGalleryItem,
  index: number,
  resolved: { dataUrl: string | null; imageState: EvidenceImageState },
  cardW: number,
): MeasuredEvidenceCard {
  const { doc } = ctx;
  const layout = resolveStandardPdfLayout(ctx);
  const scale = cardW / layout.contentWidth;
  const hasImage =
    resolved.imageState === 'loaded' && Boolean(resolved.dataUrl);
  const imageWrapW = hasImage
    ? Math.max(24, Math.round(74 * scale))
    : Math.max(18, Math.round(48 * scale));
  const imageWrapH = hasImage
    ? Math.max(20, Math.round(52 * scale))
    : Math.max(14, Math.round(30 * scale));
  const detailsW = Math.max(20, cardW - imageWrapW - EVIDENCE_CARD_PADDING * 3);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  const titleLines = splitStandardText(
    doc,
    item.title || 'Registro fotográfico',
    detailsW,
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  const descLines = splitStandardText(doc, item.description, detailsW);

  let metaLines: string[] = [];
  if (item.meta && String(item.meta).trim()) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    metaLines = splitStandardText(doc, item.meta, detailsW);
  }

  const descYOffset =
    EVIDENCE_TITLE_Y_OFFSET +
    Math.max(0, titleLines.length - 1) * EVIDENCE_TITLE_LINE_STEP +
    4.4;
  const descLastBaseline =
    descYOffset + Math.max(0, descLines.length - 1) * EVIDENCE_DESC_LINE_STEP;
  const metaYOffset = descLastBaseline + 4.2;
  const lastTextBaseline =
    metaLines.length > 0
      ? metaYOffset +
        Math.max(0, metaLines.length - 1) * EVIDENCE_META_LINE_STEP
      : descLastBaseline;
  const cardH = Math.max(
    imageWrapH + EVIDENCE_CARD_PADDING * 2,
    lastTextBaseline + EVIDENCE_CARD_PADDING,
  );

  return {
    index,
    dataUrl: resolved.dataUrl,
    imageState: resolved.imageState,
    hasImage,
    imageWrapW,
    titleLines,
    descLines,
    metaLines,
    descYOffset,
    metaYOffset,
    cardH,
  };
}

function drawEvidenceCardImageOrPlaceholder(
  doc: jsPDF,
  card: MeasuredEvidenceCard,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): void {
  if (card.hasImage && card.dataUrl) {
    try {
      const format = inferEvidenceImageFormat(card.dataUrl);
      const maxImgW = Math.max(4, boxW - 4);
      const maxImgH = Math.max(4, boxH - 4);
      let w = maxImgW;
      let h = maxImgH;
      try {
        const props = doc.getImageProperties(card.dataUrl);
        const ratio = Math.min(
          maxImgW / Math.max(1, props.width),
          maxImgH / Math.max(1, props.height),
        );
        w = props.width * ratio;
        h = props.height * ratio;
      } catch {
        // Mantem dimensao segura caso o parser nao leia largura/altura
      }
      doc.addImage(
        card.dataUrl,
        format,
        boxX + (boxW - w) / 2,
        boxY + (boxH - h) / 2,
        w,
        h,
      );
      return;
    } catch {
      card.imageState = 'error';
    }
  }

  const centerX = boxX + boxW / 2;
  const centerY = boxY + boxH / 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(...STANDARD_PDF.ptTextMuted);
  doc.text(
    card.imageState === 'error' ? 'FOTO INDISPONÍVEL' : 'SEM FOTO',
    centerX,
    centerY - 2.5,
    { align: 'center' },
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  doc.setTextColor(
    ...(card.imageState === 'error'
      ? ([185, 28, 28] as Rgb)
      : ([51, 65, 85] as Rgb)),
  );
  doc.text(
    card.imageState === 'error'
      ? 'Registro visual não pôde ser carregado.'
      : 'Evidência textual preservada no documento.',
    centerX,
    centerY + 3,
    { align: 'center', maxWidth: Math.max(12, boxW - 6) },
  );
}

function drawMeasuredEvidenceCard(
  ctx: StandardPdfContext,
  card: MeasuredEvidenceCard,
  cardX: number,
  cardY: number,
  cardW: number,
  cardH: number,
): void {
  const { doc } = ctx;
  const layout = resolveStandardPdfLayout(ctx);
  const boxX = cardX + EVIDENCE_CARD_PADDING;
  const boxY = cardY + EVIDENCE_CARD_PADDING;
  const boxW = card.imageWrapW;
  const boxH = Math.max(12, cardH - EVIDENCE_CARD_PADDING * 2);

  doc.setFillColor(...STANDARD_PDF.white);
  doc.setDrawColor(...STANDARD_PDF.ptBorder);
  doc.setLineWidth(0.22);
  doc.rect(cardX, cardY, cardW, cardH, 'FD');

  doc.setFillColor(...STANDARD_PDF.ptSurfaceMuted);
  doc.rect(boxX, boxY, boxW, boxH, 'F');
  doc.setDrawColor(...STANDARD_PDF.ptBorderStrong);
  doc.setLineWidth(layout.gridLineWidth);
  doc.rect(boxX, boxY, boxW, boxH, 'S');

  const textX = boxX + boxW + EVIDENCE_CARD_PADDING;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(...STANDARD_PDF.ptTextMuted);
  doc.text(
    `EVIDÊNCIA ${card.index + 1}`,
    textX,
    cardY + EVIDENCE_LABEL_Y_OFFSET,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(...STANDARD_PDF.inkDark);
  doc.text(card.titleLines, textX, cardY + EVIDENCE_TITLE_Y_OFFSET);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  doc.setTextColor(51, 65, 85);
  doc.text(card.descLines, textX, cardY + card.descYOffset);

  if (card.metaLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(...STANDARD_PDF.ptTextMuted);
    doc.text(card.metaLines, textX, cardY + card.metaYOffset);
  }

  drawEvidenceCardImageOrPlaceholder(doc, card, boxX, boxY, boxW, boxH);
}

export async function drawStandardEvidenceGallery(
  ctx: StandardPdfContext,
  options: {
    title: string;
    items: StandardEvidenceGalleryItem[];
    strict?: boolean;
    resolveImageDataUrl?: (
      item: StandardEvidenceGalleryItem,
      index: number,
    ) => Promise<string | null>;
  },
): Promise<void> {
  if (!options.items.length) return;
  const layout = resolveStandardPdfLayout(ctx);
  const { margin, contentWidth, sectionGap } = layout;
  const strict = options.strict ?? false;
  const useDoubleColumn = options.items.length >= 2;
  const gap = 5;
  const cardW = useDoubleColumn ? (contentWidth - gap) / 2 : contentWidth;

  const measuredCards: MeasuredEvidenceCard[] = [];
  for (const [index, item] of options.items.entries()) {
    const resolved = await resolveEvidenceImageData(
      item,
      index,
      options.resolveImageDataUrl,
      strict,
    );
    measuredCards.push(measureEvidenceCard(ctx, item, index, resolved, cardW));
  }

  const step = useDoubleColumn ? 2 : 1;
  const rows: Array<{
    left: MeasuredEvidenceCard;
    right?: MeasuredEvidenceCard;
    rowHeight: number;
  }> = [];
  for (let i = 0; i < measuredCards.length; i += step) {
    const left = measuredCards[i];
    const right = useDoubleColumn ? measuredCards[i + 1] : undefined;
    rows.push({
      left,
      right,
      rowHeight: Math.max(left.cardH, right?.cardH ?? 0),
    });
  }

  ensureStandardSpace(ctx, 11.5 + rows[0].rowHeight + 2);
  drawStandardSectionBand(ctx.doc, ctx.y, options.title, layout);
  ctx.y += 11.5;

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (rowIndex > 0) {
      ensureStandardSpace(ctx, row.rowHeight + 2);
    }
    const rowY = ctx.y;
    drawMeasuredEvidenceCard(ctx, row.left, margin, rowY, cardW, row.rowHeight);
    if (row.right) {
      drawMeasuredEvidenceCard(
        ctx,
        row.right,
        margin + cardW + gap,
        rowY,
        cardW,
        row.rowHeight,
      );
    }
    ctx.y += row.rowHeight + sectionGap;
  }
}

const CLOSING_PROOF_W = 26;
const CLOSING_PROOF_H = 9.4;
const CLOSING_QR_SIZE = 23;
const CLOSING_QR_X = 3.5;
const CLOSING_QR_Y = 7.5;
const CLOSING_RIGHT_COL_X = CLOSING_QR_X + CLOSING_QR_SIZE + 3;
const CLOSING_CARD_PAD = 3.5;
const CLOSING_HEADER_H = 8.8;
const CLOSING_HEADER_ALLOWANCE = 11.5;
const CLOSING_PANEL_HEADING_OFFSET = 7;
const CLOSING_PANEL_BOTTOM_PAD = 2;
const CLOSING_DRAFT_TEXT =
  'Rascunho, sem validade como documento oficial. O QR Code de verificação é gerado na emissão oficial.';
const CLOSING_DEFAULT_SUBTITLE =
  'Confira este documento pelo QR Code ou pelo link.';

type MeasuredStandardSignatureRow = {
  signature: StandardSignatureEntry;
  labelText: string;
  nameLines: string[];
  detailLines: string[];
  detailsYOffset: number;
  height: number;
};

type StandardValidationPanelLayout = {
  isDraft: boolean;
  draftLines: string[];
  subtitleLines: string[];
  subtitleYOffset: number;
  codePrefix: string | null;
  codePrefixYOffset: number;
  codeLines: string[];
  codeYOffset: number;
  codeFontSize: number;
  urlXOffset: number;
  urlLines: string[];
  urlYOffset: number;
  hashXOffset: number;
  hashLines: string[];
  hashYOffset: number;
  height: number;
};

function normalizeStandardComparison(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function formatStandardSignatureDate(raw?: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const brMatch = trimmed.match(
    /^(\d{2}\/\d{2}\/\d{4})(?:,?\s+(\d{1,2}:\d{2})(?::\d{2})?)?$/,
  );
  if (brMatch) {
    return brMatch[2] ? `${brMatch[1]} ${brMatch[2]}` : brMatch[1];
  }
  return formatBrDateTime(trimmed);
}

function buildStandardSignatureDetails(sig: StandardSignatureEntry): string {
  const labelKey = normalizeStandardComparison(sig.label);
  const rawRole = sig.role ? cleanWinAnsi(sig.role) : '';
  const roleKey = normalizeStandardComparison(rawRole);
  const effectiveRole =
    rawRole && rawRole !== '-' && roleKey !== labelKey ? rawRole : '';
  const formattedDate = formatStandardSignatureDate(sig.date);
  return [effectiveRole, formattedDate]
    .filter((v) => v && v !== '-')
    .join(' · ');
}

type StandardClosingStyle = {
  layout: StandardPdfLayout;
  isPt: boolean;
  headerAllowance: number;
  qrBorderOffset: number;
  qrBorderColor: Rgb;
  panelBorderColor: Rgb;
  mutedColor: Rgb;
  hashFont: 'courier' | 'helvetica';
  codePrefixFontSize: number;
  codePrefixColor: Rgb;
  accentColor: Rgb;
  contPanelHeading: string;
};

function resolveStandardClosingStyle(
  ctx: StandardPdfContext,
  accentColor?: Rgb,
): StandardClosingStyle {
  const layout = resolveStandardPdfLayout(ctx);
  const isPt = layout.variant === 'pt';
  return {
    layout,
    isPt,
    headerAllowance: isPt ? 10.5 : CLOSING_HEADER_ALLOWANCE,
    qrBorderOffset: isPt ? 0.6 : 0.8,
    qrBorderColor: isPt ? STANDARD_PDF.ptBorder : STANDARD_PDF.gridBorder,
    panelBorderColor: isPt ? STANDARD_PDF.ptBorder : STANDARD_PDF.gridBorder,
    mutedColor: isPt ? STANDARD_PDF.ptTextMuted : STANDARD_PDF.inkMuted,
    hashFont: isPt ? 'courier' : 'helvetica',
    codePrefixFontSize: isPt ? 7 : 7.6,
    codePrefixColor: isPt ? STANDARD_PDF.ptTextMuted : STANDARD_PDF.inkDark,
    accentColor: accentColor ?? STANDARD_PDF.industrialBlue,
    contPanelHeading: isPt
      ? 'RESPONSABILIDADES E ASSINATURAS (CONT.)'
      : 'RESPONSABILIDADES E ASSINATURAS (CONTINUAÇÃO)',
  };
}

function measureStandardSignatureRow(
  doc: jsPDF,
  signature: StandardSignatureEntry,
  panelWidth: number,
): MeasuredStandardSignatureRow {
  const textColWidth = Math.max(24, panelWidth - CLOSING_PROOF_W - 9);
  const labelText = cleanWinAnsi(signature.label).toUpperCase();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.4);
  const nameLines = splitStandardText(doc, signature.name, textColWidth);
  const safeNameLines = nameLines.length > 0 ? nameLines : ['-'];

  const detailsText = buildStandardSignatureDetails(signature);
  let detailLines: string[] = [];
  if (detailsText) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    detailLines = splitStandardText(doc, detailsText, textColWidth);
  }

  const extraNameLines = Math.max(0, safeNameLines.length - 1);
  const detailsYOffset = 10.3 + extraNameLines * 3.4;
  const height =
    11 + 3.4 * extraNameLines + 3.5 * Math.max(1, detailLines.length);

  return {
    signature,
    labelText,
    nameLines: safeNameLines,
    detailLines,
    detailsYOffset,
    height,
  };
}

function isStandardHmacSignature(signature: StandardSignatureEntry): boolean {
  if (
    String(signature.signatureType || '')
      .trim()
      .toLowerCase() === 'hmac'
  ) {
    return true;
  }
  const raw = String(signature.imageData || '').trim();
  return !raw.startsWith('data:image') && /^[a-f0-9]{64}$/i.test(raw);
}

function resolveStandardImageDataUrl(
  signature: StandardSignatureEntry,
): { dataUrl: string; format: 'PNG' | 'JPEG' | 'WEBP' } | null {
  const raw = String(signature.imageData || '').trim();
  if (!raw || /^[a-f0-9]{64}$/i.test(raw)) return null;
  const dataUriMatch = /^data:image\/(png|jpe?g|webp);base64,/i.exec(raw);
  if (dataUriMatch) {
    const ext = dataUriMatch[1].toLowerCase();
    return {
      dataUrl: raw,
      format: ext === 'png' ? 'PNG' : ext === 'webp' ? 'WEBP' : 'JPEG',
    };
  }
  if (
    signature.imageFormat &&
    /^[A-Za-z0-9+/=\s]+$/.test(raw) &&
    raw.length > 32
  ) {
    const mime =
      signature.imageFormat === 'JPEG'
        ? 'jpeg'
        : signature.imageFormat === 'WEBP'
          ? 'webp'
          : 'png';
    return {
      dataUrl: `data:image/${mime};base64,${raw}`,
      format: signature.imageFormat,
    };
  }
  return null;
}

function tryDrawSignatureImageProof(
  doc: jsPDF,
  signature: StandardSignatureEntry,
  proofX: number,
  proofY: number,
): boolean {
  const image = isLgpdErasedPersonName(signature.name)
    ? null
    : resolveStandardImageDataUrl(signature);
  if (!image) return false;
  try {
    let drawW = CLOSING_PROOF_W;
    let drawH = CLOSING_PROOF_H;
    try {
      const props = doc.getImageProperties(image.dataUrl);
      const ratio = Math.min(
        CLOSING_PROOF_W / Math.max(1, props.width),
        CLOSING_PROOF_H / Math.max(1, props.height),
      );
      drawW = props.width * ratio;
      drawH = props.height * ratio;
    } catch {
      // Mantém encaixe seguro se o parser não extrair dimensões.
    }
    const imgX = proofX + (CLOSING_PROOF_W - drawW) / 2;
    const imgY = proofY + (CLOSING_PROOF_H - drawH) / 2;
    doc.addImage(image.dataUrl, image.format, imgX, imgY, drawW, drawH);
    return true;
  } catch {
    return false;
  }
}

function drawStandardSignatureProof(
  doc: jsPDF,
  signature: StandardSignatureEntry,
  proofX: number,
  proofY: number,
  mutedColor: Rgb = STANDARD_PDF.inkMuted,
  accentColor: Rgb = STANDARD_PDF.industrialBlue,
): void {
  const centerX = proofX + CLOSING_PROOF_W / 2;
  const centerY = proofY + CLOSING_PROOF_H / 2;

  if (isStandardHmacSignature(signature)) {
    const rawHash = signature.signatureHash || signature.imageData || '';
    const preview = rawHash.trim()
      ? rawHash.trim().slice(0, 8).toUpperCase()
      : '--------';
    doc.setDrawColor(...accentColor);
    doc.setLineWidth(0.2);
    doc.rect(proofX, proofY, CLOSING_PROOF_W, CLOSING_PROOF_H, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...accentColor);
    doc.text('PIN CONFIRMADO', centerX, proofY + 3.9, { align: 'center' });
    doc.setFont('courier', 'normal');
    doc.setFontSize(7);
    doc.text(preview, centerX, proofY + 7.9, { align: 'center' });
    return;
  }

  if (tryDrawSignatureImageProof(doc, signature, proofX, proofY)) {
    return;
  }

  const sigType = String(signature.signatureType || '')
    .trim()
    .toLowerCase();
  if (
    signature.proofMode === 'operational_ack' ||
    sigType === 'acknowledgement' ||
    sigType === 'simple'
  ) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...accentColor);
    doc.text('Aceite eletrônico', centerX, centerY + 1, { align: 'center' });
    return;
  }

  if (signature.proofMode === 'recorded') {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...mutedColor);
    doc.text('Registrado no SGS', centerX, centerY + 1, { align: 'center' });
    return;
  }

  if (
    signature.proofMode === 'lgpd_hidden' ||
    isLgpdErasedPersonName(signature.name)
  ) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...mutedColor);
    doc.text('Assinatura registrada', centerX, centerY + 1, {
      align: 'center',
    });
    return;
  }

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.2);
  doc.line(proofX, proofY + 6, proofX + CLOSING_PROOF_W, proofY + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...mutedColor);
  doc.text('assinatura', centerX, proofY + 9, { align: 'center' });
}

function fitStandardCodeOnSingleLine(
  doc: jsPDF,
  code: string,
  maxWidth: number,
): { prefix: string | null; lines: string[]; fontSize: number } {
  const cleanCode = cleanWinAnsi(code);
  const fullText = `Código: ${cleanCode}`;
  const sizes = [8.4, 8, 7.6, 7.2, 7];

  doc.setFont('helvetica', 'bold');
  for (const size of sizes) {
    doc.setFontSize(size);
    if (doc.getTextWidth(fullText) <= maxWidth) {
      return { prefix: null, lines: [fullText], fontSize: size };
    }
  }

  for (const size of sizes) {
    doc.setFontSize(size);
    if (doc.getTextWidth(cleanCode) <= maxWidth) {
      return { prefix: 'Código:', lines: [cleanCode], fontSize: size };
    }
  }

  doc.setFontSize(7);
  return {
    prefix: 'Código:',
    lines: wrapTextToWidth(doc, cleanCode, maxWidth),
    fontSize: 7,
  };
}

function buildDraftValidationPanelLayout(
  doc: jsPDF,
  width: number,
): StandardValidationPanelLayout {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const draftLines = splitStandardText(
    doc,
    CLOSING_DRAFT_TEXT,
    Math.max(24, width - CLOSING_CARD_PAD * 2),
  );
  const lastBaseline = 10.5 + Math.max(0, draftLines.length - 1) * 3.8;
  return {
    isDraft: true,
    draftLines,
    subtitleLines: [],
    subtitleYOffset: 0,
    codePrefix: null,
    codePrefixYOffset: 0,
    codeLines: [],
    codeYOffset: 0,
    codeFontSize: 8,
    urlXOffset: CLOSING_CARD_PAD,
    urlLines: [],
    urlYOffset: 0,
    hashXOffset: CLOSING_CARD_PAD,
    hashLines: [],
    hashYOffset: 0,
    height: Math.max(24, lastBaseline + 5.5),
  };
}

function resolveValidationUrlPlacement(
  width: number,
  rightColWidth: number,
  qrBottom: number,
  rightColBottom: number,
  hasSignatures: boolean,
  isPt: boolean,
): { urlXOffset: number; urlWidth: number; urlYOffset: number } {
  const urlXOffset = hasSignatures ? CLOSING_CARD_PAD : CLOSING_RIGHT_COL_X;
  const urlWidth = hasSignatures
    ? Math.max(30, width - CLOSING_CARD_PAD * 2)
    : rightColWidth;
  if (isPt) {
    const ptUrlY = hasSignatures
      ? Math.max(qrBottom + 4.2, rightColBottom + 3.4)
      : rightColBottom + 3.8;
    return { urlXOffset, urlWidth, urlYOffset: ptUrlY };
  }
  const standardUrlY = hasSignatures
    ? Math.max(qrBottom, rightColBottom) + 3.6
    : rightColBottom + 1.5;
  return { urlXOffset, urlWidth, urlYOffset: standardUrlY };
}

function measureValidationUrlAndHash(
  doc: jsPDF,
  params: {
    width: number;
    rightColWidth: number;
    qrBottom: number;
    rightColBottom: number;
    hasSignatures: boolean;
    style: StandardClosingStyle;
    hash?: string | null;
    url?: string;
  },
) {
  const {
    width,
    rightColWidth,
    qrBottom,
    rightColBottom,
    hasSignatures,
    style,
  } = params;
  const { urlXOffset, urlWidth, urlYOffset } = resolveValidationUrlPlacement(
    width,
    rightColWidth,
    qrBottom,
    rightColBottom,
    hasSignatures,
    style.isPt,
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  const urlLines = params.url ? wrapUrlToWidth(doc, params.url, urlWidth) : [];
  const urlStep = style.isPt ? 3.0 : 3.1;
  const urlEnd = style.isPt
    ? urlYOffset + Math.max(0, urlLines.length - 1) * urlStep
    : urlYOffset + urlLines.length * urlStep;
  const hashYOffset = urlLines.length
    ? urlEnd + (style.isPt ? 3.2 : 1.4)
    : urlYOffset;

  let hashLines: string[] = [];
  if (params.hash) {
    doc.setFont(style.hashFont, 'normal');
    doc.setFontSize(7);
    hashLines = wrapTextToWidth(
      doc,
      `Hash: ${cleanWinAnsi(params.hash)}`,
      urlWidth,
    );
  }

  let contentBottom = Math.max(qrBottom, rightColBottom);
  if (hashLines.length) {
    contentBottom = hashYOffset + (hashLines.length - 1) * 3.2;
  } else if (urlLines.length) {
    contentBottom = style.isPt
      ? urlEnd
      : urlYOffset + (urlLines.length - 1) * 3.1;
  }

  return {
    urlXOffset,
    urlLines,
    urlYOffset,
    hashXOffset: urlXOffset,
    hashLines,
    hashYOffset,
    height: Math.max(38, Math.max(qrBottom, contentBottom) + 7.5),
  };
}

function measureStandardValidationPanel(
  doc: jsPDF,
  width: number,
  subtitle: string,
  code: string,
  hasSignatures: boolean,
  isDraft: boolean,
  style: StandardClosingStyle,
  hash?: string | null,
  url?: string,
): StandardValidationPanelLayout {
  if (isDraft) {
    return buildDraftValidationPanelLayout(doc, width);
  }

  const rightColWidth = Math.max(
    28,
    width - CLOSING_RIGHT_COL_X - CLOSING_CARD_PAD,
  );
  const qrBottom = CLOSING_QR_Y + CLOSING_QR_SIZE;
  const subtitleYOffset = CLOSING_QR_Y + 2.6;
  let subtitleLines: string[] = [];
  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    subtitleLines = splitStandardText(doc, subtitle, rightColWidth);
  }

  const codeFit = fitStandardCodeOnSingleLine(doc, code, rightColWidth);
  const codeBlockStart = subtitleLines.length
    ? subtitleYOffset + subtitleLines.length * 3.4 + 1.8
    : CLOSING_QR_Y + 3;
  const codeYOffset = codeFit.prefix ? codeBlockStart + 3.4 : codeBlockStart;
  const rightColBottom = style.isPt
    ? codeYOffset + Math.max(0, codeFit.lines.length - 1) * 3.4
    : codeYOffset + codeFit.lines.length * 3.5;

  const urlAndHash = measureValidationUrlAndHash(doc, {
    width,
    rightColWidth,
    qrBottom,
    rightColBottom,
    hasSignatures,
    style,
    hash,
    url,
  });

  return {
    isDraft: false,
    draftLines: [],
    subtitleLines,
    subtitleYOffset,
    codePrefix: codeFit.prefix,
    codePrefixYOffset: codeBlockStart,
    codeLines: codeFit.lines,
    codeYOffset,
    codeFontSize: codeFit.fontSize,
    ...urlAndHash,
  };
}

function drawStandardSignaturePanel(
  doc: jsPDF,
  x: number,
  y: number,
  width: number,
  height: number,
  rows: MeasuredStandardSignatureRow[],
  style: StandardClosingStyle,
  heading = 'RESPONSABILIDADES E ASSINATURAS',
): void {
  const { inkDark } = STANDARD_PDF;
  const textSecondary: Rgb = [51, 65, 85];

  doc.setDrawColor(...style.panelBorderColor);
  doc.setLineWidth(0.2);
  doc.rect(x, y, width, height, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(...style.mutedColor);
  doc.text(heading, x + 3, y + 4.8);

  let rowY = y + CLOSING_PANEL_HEADING_OFFSET;
  rows.forEach((row, index) => {
    if (index > 0) {
      doc.setDrawColor(...style.panelBorderColor);
      doc.setLineWidth(0.16);
      doc.line(x + 3, rowY - 1.2, x + width - 3, rowY - 1.2);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(...style.mutedColor);
    doc.text(row.labelText, x + 3, rowY + 2.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(...inkDark);
    row.nameLines.forEach((line, lineIdx) => {
      doc.text(line, x + 3, rowY + 6.8 + lineIdx * 3.4);
    });

    if (row.detailLines.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.1);
      doc.setTextColor(...textSecondary);
      row.detailLines.forEach((line, lineIdx) => {
        doc.text(line, x + 3, rowY + row.detailsYOffset + lineIdx * 3.5);
      });
    }

    const proofX = x + width - 3 - CLOSING_PROOF_W;
    const proofY = rowY + Math.max(1.2, (row.height - CLOSING_PROOF_H) / 2);
    drawStandardSignatureProof(
      doc,
      row.signature,
      proofX,
      proofY,
      style.mutedColor,
      style.accentColor,
    );

    rowY += row.height;
  });
}

function drawValidationCardTextLines(
  doc: jsPDF,
  lines: string[],
  x: number,
  y: number,
  step: number,
  isPt: boolean,
): void {
  if (isPt) {
    doc.text(lines, x, y);
    return;
  }
  lines.forEach((line, idx) => {
    doc.text(line, x, y + idx * step);
  });
}

async function drawStandardValidationCard(
  doc: jsPDF,
  x: number,
  y: number,
  width: number,
  height: number,
  layout: StandardValidationPanelLayout,
  url: string,
  style: StandardClosingStyle,
): Promise<void> {
  const { inkDark } = STANDARD_PDF;
  const textSecondary: Rgb = [51, 65, 85];
  const urlStep = style.isPt ? 3.0 : 3.1;

  doc.setDrawColor(...STANDARD_PDF.gridBorder);
  doc.setLineWidth(0.18);
  doc.rect(x, y, width, height, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(...style.mutedColor);
  doc.text('VERIFICAÇÃO DO DOCUMENTO', x + CLOSING_CARD_PAD, y + 4.8);

  if (layout.isDraft) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...textSecondary);
    drawValidationCardTextLines(
      doc,
      layout.draftLines,
      x + CLOSING_CARD_PAD,
      y + 10.5,
      3.8,
      style.isPt,
    );
    return;
  }

  const qrX = x + CLOSING_QR_X;
  const qrY = y + CLOSING_QR_Y;
  if (url) {
    const qrDataUrl = await QRCode.toDataURL(url, {
      margin: 0,
      width: 256,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
    doc.addImage(qrDataUrl, 'PNG', qrX, qrY, CLOSING_QR_SIZE, CLOSING_QR_SIZE);
    doc.setDrawColor(...style.qrBorderColor);
    doc.setLineWidth(0.16);
    doc.rect(
      qrX - style.qrBorderOffset,
      qrY - style.qrBorderOffset,
      CLOSING_QR_SIZE + style.qrBorderOffset * 2,
      CLOSING_QR_SIZE + style.qrBorderOffset * 2,
      'S',
    );
  }

  const rightX = x + CLOSING_RIGHT_COL_X;
  if (layout.subtitleLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(...textSecondary);
    drawValidationCardTextLines(
      doc,
      layout.subtitleLines,
      rightX,
      y + layout.subtitleYOffset,
      3.4,
      style.isPt,
    );
  }

  if (layout.codePrefix) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(style.codePrefixFontSize);
    doc.setTextColor(...style.codePrefixColor);
    doc.text(layout.codePrefix, rightX, y + layout.codePrefixYOffset);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(layout.codeFontSize);
  doc.setTextColor(...inkDark);
  drawValidationCardTextLines(
    doc,
    layout.codeLines,
    rightX,
    y + layout.codeYOffset,
    3.5,
    style.isPt,
  );

  if (layout.urlLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...inkDark);
    drawValidationCardTextLines(
      doc,
      layout.urlLines,
      x + layout.urlXOffset,
      y + layout.urlYOffset,
      urlStep,
      style.isPt,
    );
  }

  if (layout.hashLines.length > 0) {
    doc.setFont(style.hashFont, 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...style.mutedColor);
    drawValidationCardTextLines(
      doc,
      layout.hashLines,
      x + layout.hashXOffset,
      y + layout.hashYOffset,
      3.2,
      style.isPt,
    );
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(...inkDark);
  doc.text(
    'Status: Documento final válido',
    x + CLOSING_CARD_PAD,
    y + height - 3.2,
  );
}

function drawStandardClosingBand(
  doc: jsPDF,
  y: number,
  title: string,
  layout?: Pick<StandardPdfLayout, 'margin' | 'contentWidth'>,
): void {
  const margin = layout?.margin ?? STANDARD_PDF.margin;
  const contentWidth = layout?.contentWidth ?? STANDARD_PDF.contentWidth;
  doc.setFillColor(...STANDARD_PDF.industrialBlue);
  doc.setDrawColor(...STANDARD_PDF.industrialBlue);
  doc.setLineWidth(0.18);
  doc.rect(margin, y, contentWidth, CLOSING_HEADER_H, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...STANDARD_PDF.white);
  doc.text(cleanWinAnsi(title).toUpperCase(), margin + 3.5, y + 6);
}

function takeStandardSignatureChunk(
  rows: MeasuredStandardSignatureRow[],
  startIndex: number,
  maxRowsHeight: number,
): {
  chunk: MeasuredStandardSignatureRow[];
  height: number;
  nextIndex: number;
} {
  const chunk: MeasuredStandardSignatureRow[] = [];
  let accHeight = 0;
  let index = startIndex;
  while (index < rows.length) {
    const candidate = rows[index];
    const limit = Math.max(candidate.height, maxRowsHeight);
    if (chunk.length > 0 && accHeight + candidate.height > limit) {
      break;
    }
    chunk.push(candidate);
    accHeight += candidate.height;
    index += 1;
  }
  return {
    chunk,
    height: CLOSING_PANEL_HEADING_OFFSET + accHeight + CLOSING_PANEL_BOTTOM_PAD,
    nextIndex: index,
  };
}

function drawStandardContinuationPages(
  ctx: StandardPdfContext,
  measuredRows: MeasuredStandardSignatureRow[],
  startIndex: number,
  title: string,
  style: StandardClosingStyle,
): void {
  const { doc } = ctx;
  const { margin, contentWidth, safeBottomY, sectionGap } = style.layout;
  let cursor = startIndex;
  while (cursor < measuredRows.length) {
    startNewStandardPage(ctx);
    const maxContRowsH =
      safeBottomY -
      ctx.y -
      style.headerAllowance -
      CLOSING_PANEL_HEADING_OFFSET -
      CLOSING_PANEL_BOTTOM_PAD;
    const { chunk, height, nextIndex } = takeStandardSignatureChunk(
      measuredRows,
      cursor,
      maxContRowsH,
    );
    cursor = nextIndex;
    drawStandardClosingBand(doc, ctx.y, `${title} (continuação)`, style.layout);
    const contInnerY = ctx.y + style.headerAllowance;
    drawStandardSignaturePanel(
      doc,
      margin,
      contInnerY,
      contentWidth,
      height,
      chunk,
      style,
      style.contPanelHeading,
    );
    ctx.y = contInnerY + height + sectionGap;
  }
}

function resolveFirstPageClosingSplit(
  ctx: StandardPdfContext,
  measuredRows: MeasuredStandardSignatureRow[],
  validationHeight: number,
  style: StandardClosingStyle,
): {
  firstRows: MeasuredStandardSignatureRow[];
  firstBodyH: number;
  nextCursor: number;
} {
  const { safeBottomY, contentTopY } = style.layout;
  const totalSigH = measuredRows.length
    ? CLOSING_PANEL_HEADING_OFFSET +
      measuredRows.reduce((sum, r) => sum + r.height, 0) +
      CLOSING_PANEL_BOTTOM_PAD
    : 0;
  const singlePageBodyH = Math.max(totalSigH, validationHeight);
  const singlePageTotalH = style.headerAllowance + singlePageBodyH;
  const topBound = Math.max(contentTopY, ctx.pageTop ?? contentTopY);
  const freshPageCapacity = safeBottomY - topBound;
  const remainingHeight = safeBottomY - ctx.y;

  if (singlePageTotalH <= freshPageCapacity) {
    if (singlePageTotalH > remainingHeight && ctx.y > topBound) {
      startNewStandardPage(ctx);
    }
    return {
      firstRows: measuredRows,
      firstBodyH: singlePageBodyH,
      nextCursor: measuredRows.length,
    };
  }

  const minFirstPageH =
    style.headerAllowance +
    Math.max(
      validationHeight,
      CLOSING_PANEL_HEADING_OFFSET +
        (measuredRows[0]?.height ?? 14) +
        CLOSING_PANEL_BOTTOM_PAD,
    );
  if (minFirstPageH > remainingHeight && ctx.y > topBound) {
    startNewStandardPage(ctx);
  }
  const maxFirstRowsH =
    safeBottomY -
    ctx.y -
    style.headerAllowance -
    CLOSING_PANEL_HEADING_OFFSET -
    CLOSING_PANEL_BOTTOM_PAD;
  const firstChunk = takeStandardSignatureChunk(measuredRows, 0, maxFirstRowsH);
  return {
    firstRows: firstChunk.chunk,
    firstBodyH: Math.max(firstChunk.height, validationHeight),
    nextCursor: firstChunk.nextIndex,
  };
}

/**
 * Bloco de fechamento unificado do servidor (item 6.1) — mesmos números,
 * proporções e textos da Seção 2 (`GovernanceClosingBlock.ts`).
 * Usado por Checklist, ARR, PT e Dossiê.
 */
export async function drawStandardClosingBlock(
  ctx: StandardPdfContext,
  options: StandardClosingOptions,
): Promise<void> {
  const { doc } = ctx;
  const style = resolveStandardClosingStyle(ctx, options.accentColor);
  const { margin, contentWidth, sectionGap } = style.layout;
  const title = options.title || 'Validação e autenticidade';
  const subtitle = cleanWinAnsi(options.subtitle || CLOSING_DEFAULT_SUBTITLE);
  const isDraft = Boolean(options.isDraft ?? ctx.isDraft);
  const signatures = (options.signatures ?? []).filter(
    (s) => s.name || s.role || s.imageData,
  );
  const hasSignatures = signatures.length > 0;
  const gap = 5;
  const validationW = hasSignatures
    ? Math.round(contentWidth * 0.41 * 10) / 10
    : contentWidth;
  const signatureW = hasSignatures ? contentWidth - validationW - gap : 0;

  const measuredRows = hasSignatures
    ? signatures.map((sig) => measureStandardSignatureRow(doc, sig, signatureW))
    : [];
  const validationLayout = measureStandardValidationPanel(
    doc,
    validationW,
    subtitle,
    options.code,
    hasSignatures,
    isDraft,
    style,
    options.hash,
    isDraft ? '' : options.validationUrl,
  );
  const { firstRows, firstBodyH, nextCursor } = resolveFirstPageClosingSplit(
    ctx,
    measuredRows,
    validationLayout.height,
    style,
  );

  drawStandardClosingBand(doc, ctx.y, title, style.layout);
  const innerY = ctx.y + style.headerAllowance;
  if (hasSignatures) {
    drawStandardSignaturePanel(
      doc,
      margin,
      innerY,
      signatureW,
      firstBodyH,
      firstRows,
      style,
    );
  }
  const validationX = hasSignatures ? margin + signatureW + gap : margin;
  await drawStandardValidationCard(
    doc,
    validationX,
    innerY,
    validationW,
    firstBodyH,
    validationLayout,
    options.validationUrl,
    style,
  );
  ctx.y = innerY + firstBodyH + sectionGap;

  if (nextCursor < measuredRows.length) {
    drawStandardContinuationPages(ctx, measuredRows, nextCursor, title, style);
  }
}

function isStandardPdfContext(
  value: jsPDF | StandardPdfContext,
): value is StandardPdfContext {
  return 'doc' in value && !('getNumberOfPages' in value);
}

/**
 * Cabeçalho institucional e rodapé unificado idêntico ao navegador (item 6.2):
 * esquerda: "Emitido pelo SGS" / "Gerado em ..."; centro: "ID <code>";
 * direita: "Página x de y" / "Documento eletrônico SGS".
 */
export function applyStandardHeadersAndFooters(
  ctxOrDoc: jsPDF | StandardPdfContext,
  headerOptions: StandardHeaderOptions,
  footerOptions: StandardFooterOptions,
): void {
  const ctx = isStandardPdfContext(ctxOrDoc) ? ctxOrDoc : null;
  const doc: jsPDF = isStandardPdfContext(ctxOrDoc) ? ctxOrDoc.doc : ctxOrDoc;
  const layout = resolveStandardPdfLayout(ctx);
  const margin = footerOptions.margin ?? layout.margin;
  const variant = footerOptions.variant ?? layout.variant;
  const mutedColor =
    variant === 'pt' ? STANDARD_PDF.ptTextMuted : STANDARD_PDF.inkMuted;
  const totalPages = doc.getNumberOfPages();

  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    if (!footerOptions.skipHeader) {
      drawStandardHeader(doc, {
        ...headerOptions,
        margin: headerOptions.margin ?? margin,
        contentWidth: headerOptions.contentWidth ?? layout.contentWidth,
        variant: headerOptions.variant ?? variant,
      });
    }

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const footerRuleY = pageHeight - 13.5;
    const primaryY = pageHeight - 8.3;
    const secondaryY = pageHeight - 4.3;

    doc.setDrawColor(...STANDARD_PDF.gridBorder);
    doc.setLineWidth(0.18);
    doc.line(margin, footerRuleY, pageWidth - margin, footerRuleY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...STANDARD_PDF.inkDark);
    doc.text('Emitido pelo SGS', margin, primaryY);

    doc.setFont('courier', 'normal');
    doc.setFontSize(variant === 'pt' ? 7.1 : 7);
    doc.setTextColor(...mutedColor);
    doc.text(
      `ID ${cleanWinAnsi(footerOptions.code)}`,
      pageWidth / 2,
      primaryY,
      { align: 'center' },
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(...mutedColor);
    doc.text(`Página ${page} de ${totalPages}`, pageWidth - margin, primaryY, {
      align: 'right',
    });
    doc.text(
      `Gerado em ${cleanWinAnsi(footerOptions.generatedAt)}`,
      margin,
      secondaryY,
    );
    doc.text(
      footerOptions.isDraft
        ? 'Prévia — documento não oficial'
        : 'Documento eletrônico SGS',
      pageWidth - margin,
      secondaryY,
      { align: 'right' },
    );
  }

  if (footerOptions.drawWatermark === true) {
    applyStandardDraftWatermark(doc);
  }
}
