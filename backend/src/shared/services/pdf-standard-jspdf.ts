import type { jsPDF } from 'jspdf';
import type autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import { normalizePdfWinAnsiText } from '../utils/pdf-winansi.util';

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

export type StandardSignatureEntry = {
  label: string;
  name: string;
  role?: string;
  date?: string;
  imageData?: string | null;
  imageFormat?: 'PNG' | 'JPEG';
};

export type StandardClosingOptions = {
  code: string;
  validationUrl: string;
  hash?: string | null;
  signatures?: StandardSignatureEntry[];
  subtitle?: string;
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

export function extractCompanyCnpj(
  razaoSocial?: string | null,
  cnpj?: string | null,
): string | undefined {
  const direct = String(cnpj || '').trim();
  if (direct) return direct;
  const name = String(razaoSocial || '').trim();
  if (!name) return undefined;
  const suffix = /\s*[·\-–|,]?\s*CNPJ\s*:?\s*([\d.\-/\s]+)\s*$/i.exec(name);
  const extracted = suffix?.[1]?.trim();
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
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return cleanWinAnsi(value);
  return parsed.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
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
        doc.setFontSize(6.8);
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

function drawSignaturesGrid(
  ctx: StandardPdfContext,
  signatures: StandardSignatureEntry[],
): void {
  if (!signatures.length) return;
  const { doc } = ctx;
  const { margin, contentWidth, gridBorder, gridLineWidth, inkDark, inkMuted } =
    STANDARD_PDF;
  const cols = 2;
  const gap = 4;
  const cardW = (contentWidth - gap) / cols;
  const cardH = 34;

  ensureStandardSpace(ctx, STANDARD_PDF.sectionBandHeight + cardH + 6);
  ctx.y = drawStandardSectionBand(doc, ctx.y, 'Assinaturas') + 3;

  for (let i = 0; i < signatures.length; i += cols) {
    const pair = signatures.slice(i, i + cols);
    const measured = pair.map((sig) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      const nameLines = splitStandardText(doc, sig.name, cardW - 6);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      const meta = [sig.role, sig.date].filter(Boolean).join(' · ');
      const metaLines = meta ? splitStandardText(doc, meta, cardW - 6) : [];
      const rowHeight = Math.max(
        cardH,
        24 + nameLines.length * 3.8 + metaLines.length * 3.2 + 3,
      );
      return { sig, nameLines, metaLines, rowHeight };
    });
    const rowCardH = Math.max(...measured.map((item) => item.rowHeight), cardH);
    ensureStandardSpace(ctx, rowCardH + 4);

    measured.forEach(({ sig, nameLines, metaLines }, idx) => {
      const x = margin + idx * (cardW + gap);
      doc.setFillColor(...STANDARD_PDF.white);
      doc.setDrawColor(...gridBorder);
      doc.setLineWidth(gridLineWidth);
      doc.rect(x, ctx.y, cardW, rowCardH, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...inkMuted);
      doc.text(cleanWinAnsi(sig.label).toUpperCase(), x + 3, ctx.y + 4.5);

      if (sig.imageData) {
        try {
          doc.addImage(
            sig.imageData,
            sig.imageFormat || 'PNG',
            x + 3,
            ctx.y + 6.5,
            40,
            13,
          );
        } catch {
          // Segue sem imagem
        }
      }

      doc.setDrawColor(...gridBorder);
      doc.line(x + 3, ctx.y + 21, x + cardW - 3, ctx.y + 21);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(...inkDark);
      doc.text(nameLines, x + 3, ctx.y + 25.2);

      if (metaLines.length) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(...inkMuted);
        doc.text(metaLines, x + 3, ctx.y + 25.2 + nameLines.length * 3.8 + 0.6);
      }
    });

    ctx.y += rowCardH + 3.5;
  }

  ctx.y += 2;
}

export async function drawStandardClosingBlock(
  ctx: StandardPdfContext,
  options: StandardClosingOptions,
): Promise<void> {
  if (options.signatures?.length) {
    drawSignaturesGrid(ctx, options.signatures);
  }

  const { doc } = ctx;
  const { margin, contentWidth, gridBorder, gridLineWidth, inkDark, inkMuted } =
    STANDARD_PDF;
  const qrSize = 24;
  const textX = margin + 4 + qrSize + 5;
  const textMaxW = margin + contentWidth - textX - 4;

  const subtitle = cleanWinAnsi(
    options.subtitle ||
      'Valide a autenticidade pelo QR Code, pelo código público ou pela URL abaixo.',
  );
  const codeText = `Código: ${cleanWinAnsi(options.code)}`;
  const urlText = cleanWinAnsi(options.validationUrl);
  const hashText = options.hash
    ? `Hash SHA-256: ${cleanWinAnsi(options.hash)}`
    : null;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  const subLines = splitStandardText(doc, subtitle, textMaxW);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  const codeLines = wrapTextToWidth(doc, codeText, textMaxW);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  const urlLines = wrapUrlToWidth(doc, urlText, textMaxW);
  const hashLines = hashText ? wrapTextToWidth(doc, hashText, textMaxW) : [];

  const textHeight =
    subLines.length * 3.5 +
    1.5 +
    codeLines.length * 3.9 +
    1.5 +
    urlLines.length * 3.2 +
    (hashLines.length ? 1.5 + hashLines.length * 3.1 : 0);
  const boxH = Math.max(qrSize + 8, textHeight + 8);

  ensureStandardSpace(ctx, STANDARD_PDF.sectionBandHeight + boxH + 4);
  const boxY = drawStandardSectionBand(
    doc,
    ctx.y,
    'Autenticidade e verificação',
  );

  doc.setFillColor(...STANDARD_PDF.white);
  doc.setDrawColor(...gridBorder);
  doc.setLineWidth(gridLineWidth);
  doc.rect(margin, boxY, contentWidth, boxH, 'FD');

  const qrDataUrl = await QRCode.toDataURL(options.validationUrl, {
    margin: 0,
    width: 256,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  doc.addImage(qrDataUrl, 'PNG', margin + 4, boxY + 4, qrSize, qrSize);

  let ty = boxY + 6.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...inkMuted);
  doc.text(subLines, textX, ty);
  ty += subLines.length * 3.5 + 1.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...inkDark);
  doc.text(codeLines, textX, ty);
  ty += codeLines.length * 3.9 + 1.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(...inkDark);
  doc.text(urlLines, textX, ty);
  ty += urlLines.length * 3.2;

  if (hashLines.length) {
    ty += 1.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...inkMuted);
    doc.text(hashLines, textX, ty);
  }

  ctx.y = boxY + boxH + 5;
}

export function applyStandardHeadersAndFooters(
  doc: jsPDF,
  headerOptions: StandardHeaderOptions,
  footerOptions: StandardFooterOptions,
): void {
  const { pageWidth, margin, gridBorder, gridLineWidth, inkMuted } =
    STANDARD_PDF;
  const totalPages = doc.getNumberOfPages();

  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    drawStandardHeader(doc, headerOptions);

    doc.setDrawColor(...gridBorder);
    doc.setLineWidth(gridLineWidth);
    doc.line(margin, 283.5, pageWidth - margin, 283.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...inkMuted);
    doc.text(
      cleanWinAnsi(
        footerOptions.issuer || 'SGS - Sistema de Gestão de Segurança',
      ),
      margin,
      288.2,
    );

    doc.setFont('helvetica', 'normal');
    doc.text(
      `Gerado em ${cleanWinAnsi(footerOptions.generatedAt)}`,
      margin,
      292.2,
    );

    doc.setFont('helvetica', 'bold');
    doc.text(
      `Código: ${cleanWinAnsi(footerOptions.code)}`,
      pageWidth - margin,
      288.2,
      { align: 'right' },
    );

    doc.setFont('helvetica', 'normal');
    doc.text(`Página ${page} de ${totalPages}`, pageWidth - margin, 292.2, {
      align: 'right',
    });
  }
}

/**
 * R14: fechamento do dossiê do colaborador no backend idêntico ao do frontend
 * (Governança/Validação e autenticidade): faixa "Validação e autenticidade",
 * painel de assinaturas à esquerda e painel de verificação à direita.
 * Usado apenas pelo dossiê; ARR e checklist mantêm drawStandardClosingBlock.
 */
/**
 * Código de verificação em uma única linha: reduz o corpo de 8.4 pt até o
 * mínimo de 6.5 pt; só se ainda não couber, quebra pela largura.
 */
function fitVerificationCodeLines(
  doc: jsPDF,
  codeText: string,
  maxWidth: number,
): { fontSize: number; lines: string[] } {
  let fontSize = 8.4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(fontSize);
  while (fontSize > 6.5 && doc.getTextWidth(codeText) > maxWidth) {
    fontSize = Math.max(6.5, Math.round((fontSize - 0.2) * 10) / 10);
    doc.setFontSize(fontSize);
  }
  const lines =
    doc.getTextWidth(codeText) <= maxWidth
      ? [codeText]
      : wrapTextToWidth(doc, codeText, maxWidth);
  return { fontSize, lines };
}

export async function drawStandardGovernanceClosingBlock(
  ctx: StandardPdfContext,
  options: StandardClosingOptions & { title?: string; isDraft?: boolean },
): Promise<void> {
  const { doc } = ctx;
  const { margin, contentWidth, gridBorder, inkDark, inkMuted } = STANDARD_PDF;
  const borderStrong: Rgb = [148, 163, 184];
  const textSecondary: Rgb = [51, 65, 85];
  const title = options.title || 'Validação e autenticidade';
  const subtitle = cleanWinAnsi(
    options.subtitle ||
      'Valide a autenticidade pelo QR Code, pelo código público ou pela URL abaixo.',
  );
  const signatures = (options.signatures ?? []).filter(
    (signature) => signature.name || signature.role,
  );
  const hasSignatures = signatures.length > 0;
  const gap = 5;
  const validationW = hasSignatures
    ? Math.max(62, Math.round(contentWidth * 0.37))
    : contentWidth - 6;
  const signatureW = hasSignatures ? contentWidth - validationW - gap - 6 : 0;

  const qrSize = 23;
  const textInset = 4.5 + qrSize + 4;
  const textWidth = Math.max(35, validationW - textInset - 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  const subtitleLines = doc.splitTextToSize(subtitle, textWidth) as string[];
  // O código de verificação nunca quebra no meio: reduz o corpo (mín. 6.5 pt)
  // até caber em uma linha; só então cai na quebra por largura.
  const codeLayout = fitVerificationCodeLines(
    doc,
    `Código: ${cleanWinAnsi(options.code)}`,
    textWidth,
  );
  const codeFontSize = codeLayout.fontSize;
  const codeLines = codeLayout.lines;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  const urlLines = wrapUrlToWidth(
    doc,
    cleanWinAnsi(options.validationUrl),
    textWidth,
  );
  const validationH = Math.max(
    40,
    13 +
      subtitleLines.length * 3.4 +
      codeLines.length * 3.4 +
      urlLines.length * 3.1 +
      11,
  );
  const rowH = 14.5;
  const signatureH = hasSignatures ? 8 + signatures.length * rowH + 2 : 0;
  const bodyHeight = Math.max(signatureH, validationH, 36);
  const totalHeight = bodyHeight + 15;

  ensureStandardSpace(ctx, totalHeight + 4);

  // Faixa de seção (Variante B)
  doc.setFillColor(...STANDARD_PDF.industrialBlue);
  doc.setDrawColor(...STANDARD_PDF.industrialBlue);
  doc.setLineWidth(0.18);
  doc.rect(margin, ctx.y, contentWidth, 8.8, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(title.toUpperCase(), margin + 3.5, ctx.y + 6);

  const innerY = ctx.y + 11.5;
  if (hasSignatures) {
    doc.setDrawColor(...gridBorder);
    doc.setLineWidth(0.2);
    doc.rect(margin, innerY, signatureW, bodyHeight, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(...inkMuted);
    doc.text('RESPONSABILIDADES E ASSINATURAS', margin + 3, innerY + 4.8);

    signatures.forEach((signature, index) => {
      const rowY = innerY + 7 + index * rowH;
      const separatorY = rowY + rowH - 1.2;
      if (index > 0) {
        doc.setDrawColor(...gridBorder);
        doc.setLineWidth(0.16);
        doc.line(margin + 3, rowY - 1.5, margin + signatureW - 3, rowY - 1.5);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.1);
      doc.setTextColor(...inkMuted);
      doc.text(
        cleanWinAnsi(signature.label).toUpperCase(),
        margin + 3,
        rowY + 2.8,
      );
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.4);
      doc.setTextColor(...inkDark);
      doc.text(cleanWinAnsi(signature.name), margin + 3, rowY + 6.8, {
        maxWidth: signatureW - 28,
      });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.1);
      doc.setTextColor(...textSecondary);
      const details = [signature.role, signature.date]
        .map((value) => cleanWinAnsi(value ?? ''))
        .filter((value) => value && value !== '-')
        .join(' · ');
      if (details) {
        doc.text(details, margin + 3, rowY + 10.3, {
          maxWidth: signatureW - 28,
        });
      }
      const proofX = margin + signatureW - 22;
      const proofW = 18;
      doc.setDrawColor(...borderStrong);
      doc.setLineWidth(0.2);
      doc.line(proofX, rowY + 9.6, proofX + proofW, rowY + 9.6);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(4.8);
      doc.setTextColor(...inkMuted);
      doc.text('assinatura', proofX + proofW / 2, rowY + 12, {
        align: 'center',
      });
      if (index === signatures.length - 1) {
        doc.setDrawColor(...gridBorder);
        doc.setLineWidth(0.14);
        doc.line(margin + 3, separatorY, margin + signatureW - 3, separatorY);
      }
    });
  }

  const validationX = hasSignatures ? margin + signatureW + gap : margin;
  doc.setDrawColor(...gridBorder);
  doc.setLineWidth(0.18);
  doc.rect(validationX, innerY, validationW, bodyHeight, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(...inkMuted);
  doc.text('VERIFICAÇÃO DO DOCUMENTO', validationX + 4.5, innerY + 4.8);

  const qrDataUrl = await QRCode.toDataURL(options.validationUrl, {
    margin: 0,
    width: 256,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  const qrX = validationX + 4.5;
  const qrY = innerY + 8;
  doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
  doc.setDrawColor(...gridBorder);
  doc.setLineWidth(0.16);
  doc.rect(qrX - 0.8, qrY - 0.8, qrSize + 1.6, qrSize + 1.6, 'S');

  const textX = qrX + qrSize + 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  doc.setTextColor(...textSecondary);
  doc.text(subtitleLines, textX, qrY + 2.6);
  const codeY = qrY + 3 + subtitleLines.length * 3.5 + 3;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(codeFontSize);
  doc.setTextColor(...inkDark);
  doc.text(codeLines, textX, codeY);
  const urlY = codeY + codeLines.length * 3.5 + 1.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(...inkDark);
  doc.text(urlLines, textX, urlY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(...inkDark);
  doc.text(
    options.isDraft
      ? 'Status: Rascunho — prévia não oficial'
      : 'Status: Documento final válido',
    validationX + 4.5,
    innerY + bodyHeight - 3.2,
  );

  ctx.y += totalHeight + 7;
}

/**
 * R14: rodapé do dossiê do colaborador no backend idêntico ao rodapé padrão do
 * frontend ("Emitido pelo SGS" · ID central · Página; "Gerado em" · "Documento
 * eletrônico SGS"). Usado apenas pelo dossiê.
 */
export function applyStandardFrontendParityFooter(
  doc: jsPDF,
  footerOptions: StandardFooterOptions,
  headerOptions?: StandardHeaderOptions,
): void {
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    if (headerOptions) drawStandardHeader(doc, headerOptions);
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
    doc.setFontSize(Math.max(5.8, 7.1 - 0.4));
    doc.setTextColor(...STANDARD_PDF.inkMuted);
    doc.text(
      `ID ${cleanWinAnsi(footerOptions.code)}`,
      pageWidth / 2,
      primaryY,
      {
        align: 'center',
      },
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
