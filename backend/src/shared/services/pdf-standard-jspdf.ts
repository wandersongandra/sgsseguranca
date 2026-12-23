import type { jsPDF } from 'jspdf';
import type autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import { normalizePdfWinAnsiText } from '../utils/pdf-winansi.util';
import { isLgpdErasedPersonName } from './pdf-signature-labels';

export type Rgb = [number, number, number];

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
  headerMeta: [226, 232, 240] as Rgb,
  gridBorder: [203, 213, 225] as Rgb,
  white: [255, 255, 255] as Rgb,
} as const;

export type StandardPdfContext = {
  doc: jsPDF;
  y: number;
};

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
};

export type StandardFooterOptions = {
  code: string;
  generatedAt: string;
  issuer?: string;
  isDraft?: boolean;
};

export type StandardMetadataFieldTone =
  'danger' | 'warning' | 'success' | 'default';

export type StandardMetadataField = {
  label: string;
  value?: string | number | null;
  tone?: StandardMetadataFieldTone;
};

function resolveStandardFieldToneColor(tone?: StandardMetadataFieldTone): Rgb {
  if (tone === 'danger') return [185, 28, 28];
  if (tone === 'warning') return [180, 83, 9];
  if (tone === 'success') return [21, 128, 61];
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
};

type AutoTableDoc = jsPDF & { lastAutoTable?: { finalY?: number } };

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
  const normalized = normalizePdfWinAnsiText(raw)
    .replace(/[ \t]+/g, ' ')
    .trim();
  return normalized || '-';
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

export function formatBrDateTime(value?: string | Date | null): string {
  if (!value) return '-';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return formatBrDate(trimmed);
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
  return `${byType.get('day')}/${byType.get('month')}/${byType.get('year')} ${byType.get('hour')}:${byType.get('minute')}`;
}

export function ensureStandardSpace(
  ctx: StandardPdfContext,
  neededHeight: number,
): void {
  if (ctx.y + neededHeight <= STANDARD_PDF.safeBottomY) return;
  ctx.doc.addPage();
  ctx.y = STANDARD_PDF.contentTopY;
}

export function drawStandardSectionBand(
  doc: jsPDF,
  y: number,
  title: string,
): number {
  const { margin, contentWidth, sectionBandHeight, industrialBlue, white } =
    STANDARD_PDF;
  doc.setFillColor(...industrialBlue);
  doc.setDrawColor(...industrialBlue);
  doc.setLineWidth(STANDARD_PDF.gridLineWidth);
  doc.rect(margin, y, contentWidth, sectionBandHeight, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...white);
  doc.text(cleanWinAnsi(title).toUpperCase(), margin + 3.5, y + 5.9);
  return y + sectionBandHeight;
}

function drawHeaderLogoOrFallback(
  doc: jsPDF,
  options: StandardHeaderOptions,
): number {
  const logoMaxW = 45;
  const logoMaxH = 14;
  const logoX = STANDARD_PDF.margin;
  const logoY = 6;

  if (options.logoBase64) {
    try {
      const format = options.logoFormat || 'PNG';
      const dataUrl = `data:image/${format.toLowerCase()};base64,${options.logoBase64}`;
      const imgProps = doc.getImageProperties(dataUrl);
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
  const startY = logoY + 7 - ((nameLines.length - 1) * lineH) / 2;
  doc.text(nameLines, logoX, startY);
  return logoX + logoMaxW + 5;
}

export function drawStandardHeader(
  doc: jsPDF,
  options: StandardHeaderOptions,
): void {
  const { pageWidth, margin, contentWidth, headerBottomY } = STANDARD_PDF;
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
  doc.text(titleLines, titleX, 13.5);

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
  doc.text(metaLines, titleX, 18.5);

  const rightX = margin + contentWidth;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...STANDARD_PDF.white);
  doc.text(cleanWinAnsi(options.status), rightX, 14, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...STANDARD_PDF.headerMeta);
  doc.text(options.isDraft ? 'Rascunho' : 'Documento oficial', rightX, 18.5, {
    align: 'right',
  });
}

export function drawStandardMetadataGrid(
  ctx: StandardPdfContext,
  title: string,
  fields: StandardMetadataField[],
  columns = 2,
): void {
  if (!fields.length) return;
  const { doc } = ctx;
  const { margin, contentWidth, gridBorder, gridLineWidth, inkDark, inkMuted } =
    STANDARD_PDF;
  const colW = contentWidth / columns;

  const rows: Array<{
    cells: Array<{
      label: string;
      lines: string[];
      tone?: StandardMetadataFieldTone;
    }>;
    height: number;
  }> = [];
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

    // Regra anti-linha-órfã: se restaria apenas 1 linha para a página seguinte,
    // move as 2 últimas linhas juntas (ou o bloco inteiro se houver apenas 2 linhas).
    if (rows.length - (rowIndex + take) === 1) {
      if (take >= 2) {
        take -= 1;
      } else if (take === 1 && ctx.y > STANDARD_PDF.contentTopY) {
        const twoRowsHeight =
          STANDARD_PDF.sectionBandHeight +
          rows[rowIndex].height +
          rows[rowIndex + 1].height;
        if (twoRowsHeight <= freshPageAvail) {
          doc.addPage();
          ctx.y = STANDARD_PDF.contentTopY;
          continue;
        }
      }
    }

    const bandTitle = isContinuation ? `${title} (continuação)` : title;
    const blockStartY = drawStandardSectionBand(doc, ctx.y, bandTitle);
    let cursorY = blockStartY;

    for (let i = 0; i < take; i += 1) {
      const row = rows[rowIndex];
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
          ...(hasSemanticTone
            ? resolveStandardFieldToneColor(cell.tone)
            : inkDark),
        );
        doc.text(cell.lines, x + 3, cursorY + 8.3);
      });

      cursorY += row.height;
      rowIndex += 1;
    }

    ctx.y = cursorY + 4.5;
    isContinuation = true;
  }
}

export function drawStandardNarrativeSection(
  ctx: StandardPdfContext,
  title: string,
  content?: string | null,
): void {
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

export function drawStandardAutoTable(
  ctx: StandardPdfContext,
  autoTableFn: typeof autoTable,
  options: {
    title: string;
    head: string[][];
    body: string[][];
    columnStyles?: Record<
      number,
      { cellWidth?: number; halign?: 'left' | 'center' | 'right' }
    >;
  },
): void {
  const { doc } = ctx;
  ensureStandardSpace(ctx, STANDARD_PDF.sectionBandHeight + 18);
  const tableStartY = drawStandardSectionBand(doc, ctx.y, options.title);

  autoTableFn(doc, {
    startY: tableStartY,
    rowPageBreak: 'avoid',
    head: options.head.map((row) => row.map((cell) => cleanWinAnsi(cell))),
    body: options.body.map((row) => row.map((cell) => cleanWinAnsi(cell))),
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

function drawStandardSignatureProof(
  doc: jsPDF,
  signature: StandardSignatureEntry,
  proofX: number,
  proofY: number,
): void {
  const centerX = proofX + CLOSING_PROOF_W / 2;
  const centerY = proofY + CLOSING_PROOF_H / 2;

  if (isStandardHmacSignature(signature)) {
    const rawHash = signature.signatureHash || signature.imageData || '';
    const preview = rawHash.trim()
      ? rawHash.trim().slice(0, 8).toUpperCase()
      : '--------';
    doc.setDrawColor(...STANDARD_PDF.industrialBlue);
    doc.setLineWidth(0.2);
    doc.rect(proofX, proofY, CLOSING_PROOF_W, CLOSING_PROOF_H, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...STANDARD_PDF.industrialBlue);
    doc.text('PIN CONFIRMADO', centerX, proofY + 3.9, { align: 'center' });
    doc.setFont('courier', 'normal');
    doc.setFontSize(7);
    doc.text(preview, centerX, proofY + 7.9, { align: 'center' });
    return;
  }

  const image = isLgpdErasedPersonName(signature.name)
    ? null
    : resolveStandardImageDataUrl(signature);
  if (image) {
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
      return;
    } catch {
      // Fallback para texto abaixo se a imagem estiver inválida.
    }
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
    doc.setTextColor(...STANDARD_PDF.industrialBlue);
    doc.text('Aceite eletrônico', centerX, centerY + 1, { align: 'center' });
    return;
  }

  if (signature.proofMode === 'recorded') {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...STANDARD_PDF.inkMuted);
    doc.text('Registrado no SGS', centerX, centerY + 1, { align: 'center' });
    return;
  }

  if (
    signature.proofMode === 'lgpd_hidden' ||
    isLgpdErasedPersonName(signature.name)
  ) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...STANDARD_PDF.inkMuted);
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
  doc.setTextColor(...STANDARD_PDF.inkMuted);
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

function measureStandardValidationPanel(
  doc: jsPDF,
  width: number,
  subtitle: string,
  code: string,
  hasSignatures: boolean,
  isDraft: boolean,
  hash?: string | null,
  url?: string,
): StandardValidationPanelLayout {
  if (isDraft) {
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
  const codePrefixYOffset = codeBlockStart;
  const codeYOffset = codeFit.prefix ? codeBlockStart + 3.4 : codeBlockStart;
  const rightColBottom = codeYOffset + codeFit.lines.length * 3.5;

  const urlBelowQr = hasSignatures;
  const urlXOffset = urlBelowQr ? CLOSING_CARD_PAD : CLOSING_RIGHT_COL_X;
  const urlWidth = urlBelowQr
    ? Math.max(30, width - CLOSING_CARD_PAD * 2)
    : rightColWidth;
  const urlYOffset = urlBelowQr
    ? Math.max(qrBottom, rightColBottom) + 3.6
    : rightColBottom + 1.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  const urlLines = url ? wrapUrlToWidth(doc, url, urlWidth) : [];

  const hashXOffset = urlXOffset;
  const hashYOffset = urlLines.length
    ? urlYOffset + urlLines.length * 3.1 + 1.4
    : urlYOffset;
  let hashLines: string[] = [];
  if (hash) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    hashLines = wrapTextToWidth(doc, `Hash: ${cleanWinAnsi(hash)}`, urlWidth);
  }

  const contentBottom = hashLines.length
    ? hashYOffset + (hashLines.length - 1) * 3.2
    : urlLines.length
      ? urlYOffset + (urlLines.length - 1) * 3.1
      : Math.max(qrBottom, rightColBottom);

  const height = Math.max(38, Math.max(qrBottom, contentBottom) + 7.5);

  return {
    isDraft: false,
    draftLines: [],
    subtitleLines,
    subtitleYOffset,
    codePrefix: codeFit.prefix,
    codePrefixYOffset,
    codeLines: codeFit.lines,
    codeYOffset,
    codeFontSize: codeFit.fontSize,
    urlXOffset,
    urlLines,
    urlYOffset,
    hashXOffset,
    hashLines,
    hashYOffset,
    height,
  };
}

function drawStandardSignaturePanel(
  doc: jsPDF,
  x: number,
  y: number,
  width: number,
  height: number,
  rows: MeasuredStandardSignatureRow[],
  heading = 'RESPONSABILIDADES E ASSINATURAS',
): void {
  const { gridBorder, inkDark, inkMuted } = STANDARD_PDF;
  const textSecondary: Rgb = [51, 65, 85];

  doc.setDrawColor(...gridBorder);
  doc.setLineWidth(0.2);
  doc.rect(x, y, width, height, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(...inkMuted);
  doc.text(heading, x + 3, y + 4.8);

  let rowY = y + CLOSING_PANEL_HEADING_OFFSET;
  rows.forEach((row, index) => {
    if (index > 0) {
      doc.setDrawColor(...gridBorder);
      doc.setLineWidth(0.16);
      doc.line(x + 3, rowY - 1.2, x + width - 3, rowY - 1.2);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(...inkMuted);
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
    drawStandardSignatureProof(doc, row.signature, proofX, proofY);

    rowY += row.height;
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
): Promise<void> {
  const { gridBorder, inkDark, inkMuted } = STANDARD_PDF;
  const textSecondary: Rgb = [51, 65, 85];

  doc.setDrawColor(...gridBorder);
  doc.setLineWidth(0.18);
  doc.rect(x, y, width, height, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(...inkMuted);
  doc.text('VERIFICAÇÃO DO DOCUMENTO', x + CLOSING_CARD_PAD, y + 4.8);

  if (layout.isDraft) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...textSecondary);
    layout.draftLines.forEach((line, idx) => {
      doc.text(line, x + CLOSING_CARD_PAD, y + 10.5 + idx * 3.8);
    });
    return;
  }

  const qrX = x + CLOSING_QR_X;
  const qrY = y + CLOSING_QR_Y;
  const qrDataUrl = await QRCode.toDataURL(url, {
    margin: 0,
    width: 256,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  doc.addImage(qrDataUrl, 'PNG', qrX, qrY, CLOSING_QR_SIZE, CLOSING_QR_SIZE);
  doc.setDrawColor(...gridBorder);
  doc.setLineWidth(0.16);
  doc.rect(
    qrX - 0.8,
    qrY - 0.8,
    CLOSING_QR_SIZE + 1.6,
    CLOSING_QR_SIZE + 1.6,
    'S',
  );

  const rightX = x + CLOSING_RIGHT_COL_X;
  if (layout.subtitleLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(...textSecondary);
    layout.subtitleLines.forEach((line, idx) => {
      doc.text(line, rightX, y + layout.subtitleYOffset + idx * 3.4);
    });
  }

  if (layout.codePrefix) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(...inkDark);
    doc.text(layout.codePrefix, rightX, y + layout.codePrefixYOffset);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(layout.codeFontSize);
  doc.setTextColor(...inkDark);
  layout.codeLines.forEach((line, idx) => {
    doc.text(line, rightX, y + layout.codeYOffset + idx * 3.5);
  });

  if (layout.urlLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...inkDark);
    layout.urlLines.forEach((line, idx) => {
      doc.text(line, x + layout.urlXOffset, y + layout.urlYOffset + idx * 3.1);
    });
  }

  if (layout.hashLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...inkMuted);
    layout.hashLines.forEach((line, idx) => {
      doc.text(
        line,
        x + layout.hashXOffset,
        y + layout.hashYOffset + idx * 3.2,
      );
    });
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

function drawStandardClosingBand(doc: jsPDF, y: number, title: string): void {
  doc.setFillColor(...STANDARD_PDF.industrialBlue);
  doc.setDrawColor(...STANDARD_PDF.industrialBlue);
  doc.setLineWidth(0.18);
  doc.rect(
    STANDARD_PDF.margin,
    y,
    STANDARD_PDF.contentWidth,
    CLOSING_HEADER_H,
    'FD',
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...STANDARD_PDF.white);
  doc.text(cleanWinAnsi(title).toUpperCase(), STANDARD_PDF.margin + 3.5, y + 6);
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
): void {
  const { doc } = ctx;
  const { margin, contentWidth } = STANDARD_PDF;
  let cursor = startIndex;
  while (cursor < measuredRows.length) {
    doc.addPage();
    ctx.y = STANDARD_PDF.contentTopY;
    const maxContRowsH =
      STANDARD_PDF.safeBottomY -
      ctx.y -
      CLOSING_HEADER_ALLOWANCE -
      CLOSING_PANEL_HEADING_OFFSET -
      CLOSING_PANEL_BOTTOM_PAD;
    const { chunk, height, nextIndex } = takeStandardSignatureChunk(
      measuredRows,
      cursor,
      maxContRowsH,
    );
    cursor = nextIndex;
    drawStandardClosingBand(doc, ctx.y, `${title} (continuação)`);
    const contInnerY = ctx.y + CLOSING_HEADER_ALLOWANCE;
    drawStandardSignaturePanel(
      doc,
      margin,
      contInnerY,
      contentWidth,
      height,
      chunk,
      'RESPONSABILIDADES E ASSINATURAS (CONTINUAÇÃO)',
    );
    ctx.y = contInnerY + height + 5;
  }
}

/**
 * Bloco de fechamento unificado do servidor (item 6.1) — mesmos números,
 * proporções e textos da Seção 2 (`GovernanceClosingBlock.ts`).
 * Usado por Checklist, ARR e Dossiê.
 */
export async function drawStandardClosingBlock(
  ctx: StandardPdfContext,
  options: StandardClosingOptions,
): Promise<void> {
  const { doc } = ctx;
  const { margin, contentWidth } = STANDARD_PDF;
  const title = options.title || 'Validação e autenticidade';
  const subtitle = cleanWinAnsi(options.subtitle || CLOSING_DEFAULT_SUBTITLE);
  const isDraft = Boolean(options.isDraft);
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
  const totalSigH = hasSignatures
    ? CLOSING_PANEL_HEADING_OFFSET +
      measuredRows.reduce((sum, r) => sum + r.height, 0) +
      CLOSING_PANEL_BOTTOM_PAD
    : 0;
  const validationLayout = measureStandardValidationPanel(
    doc,
    validationW,
    subtitle,
    options.code,
    hasSignatures,
    isDraft,
    options.hash,
    isDraft ? '' : options.validationUrl,
  );

  const singlePageBodyH = Math.max(totalSigH, validationLayout.height);
  const singlePageTotalH = CLOSING_HEADER_ALLOWANCE + singlePageBodyH;
  const freshPageCapacity = STANDARD_PDF.safeBottomY - STANDARD_PDF.contentTopY;
  const remainingHeight = STANDARD_PDF.safeBottomY - ctx.y;

  let firstRows = measuredRows;
  let firstBodyH = singlePageBodyH;
  let nextCursor = measuredRows.length;

  if (singlePageTotalH <= freshPageCapacity) {
    if (singlePageTotalH > remainingHeight) {
      doc.addPage();
      ctx.y = STANDARD_PDF.contentTopY;
    }
  } else {
    const minFirstPageH =
      CLOSING_HEADER_ALLOWANCE +
      Math.max(
        validationLayout.height,
        CLOSING_PANEL_HEADING_OFFSET +
          (measuredRows[0]?.height ?? 14) +
          CLOSING_PANEL_BOTTOM_PAD,
      );
    if (minFirstPageH > remainingHeight) {
      doc.addPage();
      ctx.y = STANDARD_PDF.contentTopY;
    }
    const maxFirstRowsH =
      STANDARD_PDF.safeBottomY -
      ctx.y -
      CLOSING_HEADER_ALLOWANCE -
      CLOSING_PANEL_HEADING_OFFSET -
      CLOSING_PANEL_BOTTOM_PAD;
    const firstChunk = takeStandardSignatureChunk(
      measuredRows,
      0,
      maxFirstRowsH,
    );
    firstRows = firstChunk.chunk;
    firstBodyH = Math.max(firstChunk.height, validationLayout.height);
    nextCursor = firstChunk.nextIndex;
  }

  drawStandardClosingBand(doc, ctx.y, title);
  const innerY = ctx.y + CLOSING_HEADER_ALLOWANCE;
  if (hasSignatures) {
    drawStandardSignaturePanel(
      doc,
      margin,
      innerY,
      signatureW,
      firstBodyH,
      firstRows,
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
  );
  ctx.y = innerY + firstBodyH + 5;

  if (nextCursor < measuredRows.length) {
    drawStandardContinuationPages(ctx, measuredRows, nextCursor, title);
  }
}

/**
 * Cabeçalho institucional e rodapé unificado idêntico ao navegador (item 6.2):
 * esquerda: "Emitido pelo SGS" / "Gerado em ..."; centro: "ID <code>";
 * direita: "Página x de y" / "Documento eletrônico SGS".
 */
export function applyStandardHeadersAndFooters(
  doc: jsPDF,
  headerOptions: StandardHeaderOptions,
  footerOptions: StandardFooterOptions,
): void {
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    drawStandardHeader(doc, headerOptions);

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = STANDARD_PDF.margin;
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
    doc.setFontSize(7);
    doc.setTextColor(...STANDARD_PDF.inkMuted);
    doc.text(
      `ID ${cleanWinAnsi(footerOptions.code)}`,
      pageWidth / 2,
      primaryY,
      { align: 'center' },
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(...STANDARD_PDF.inkMuted);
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
}
