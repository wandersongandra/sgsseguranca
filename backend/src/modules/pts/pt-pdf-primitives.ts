import {
  formatPtPdfDateTime,
  PT_PDF_CONSTANTS,
  PtPdfDocLike,
  PtPdfRgb,
  resolvePtCompanyNameWithoutCnpj,
  resolvePtPdfSafeDisplayName,
  sanitizePtPdfText,
} from './pt-pdf-format';

export type PtPdfContext = {
  doc: PtPdfDocLike;
  pageWidth: number;
  pageHeight: number;
  margin: number;
  contentWidth: number;
  y: number;
  pageTop: number;
  isDraft: boolean;
  decoratePage?: (ctx: PtPdfContext) => number | void;
};

export type PtAutoTableFn = (
  doc: PtPdfDocLike,
  options: Record<string, unknown>,
) => void;

export type PtHeaderOptions = {
  title: string;
  code: string;
  codeLabel?: string;
  date?: string;
  dateLabel?: string;
  version?: string;
  status?: string;
  company?: string;
  logoUrl?: string | null;
  documentKindLabel?: string;
};

export type PtMetadataFieldTone =
  | 'danger'
  | 'warning'
  | 'success'
  | 'info'
  | 'default';

export type PtMetadataField = {
  label: string;
  value?: string | number | null;
  tone?: PtMetadataFieldTone;
};

export type PtEvidenceGalleryItem = {
  title?: string;
  description?: string;
  meta?: string;
  source?: string;
};

export function createPtPdfContext(doc: PtPdfDocLike): PtPdfContext {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = PT_PDF_CONSTANTS.pageMargin;
  const pageTop = Math.max(PT_PDF_CONSTANTS.safeTop, margin);
  return {
    doc,
    pageWidth,
    pageHeight,
    margin,
    contentWidth: pageWidth - margin * 2,
    y: pageTop,
    pageTop,
    isDraft: false,
  };
}

export function drawPtPageBackground(ctx: PtPdfContext): void {
  ctx.doc.setFillColor(...PT_PDF_CONSTANTS.tone.pageBg);
  ctx.doc.rect(0, 0, ctx.pageWidth, ctx.pageHeight, 'F');
}

export function decoratePtCurrentPage(ctx: PtPdfContext): number {
  const previousY = ctx.y;
  drawPtPageBackground(ctx);

  let nextTop = Math.max(PT_PDF_CONSTANTS.safeTop, ctx.margin);
  if (ctx.decoratePage) {
    ctx.y = ctx.margin;
    const decoratedTop = ctx.decoratePage(ctx);
    nextTop = Math.max(
      nextTop,
      typeof decoratedTop === 'number' ? decoratedTop : ctx.y,
    );
  }

  ctx.pageTop = nextTop;
  ctx.y = previousY;
  return nextTop;
}

export function getPtRemainingHeight(
  ctx: PtPdfContext,
  safeBottom = PT_PDF_CONSTANTS.safeBottom,
): number {
  return Math.max(0, ctx.pageHeight - safeBottom - ctx.y);
}

export function startNewPtPage(
  ctx: PtPdfContext,
  top = PT_PDF_CONSTANTS.safeTop,
): number {
  ctx.doc.addPage();
  const decoratedTop = decoratePtCurrentPage(ctx);
  ctx.y = Math.max(top, decoratedTop, ctx.margin);
  ctx.pageTop = ctx.y;
  return ctx.y;
}

export function ensurePtSpace(
  ctx: PtPdfContext,
  heightNeeded: number,
  top = PT_PDF_CONSTANTS.safeTop,
): number {
  if (ctx.y + heightNeeded <= ctx.pageHeight - PT_PDF_CONSTANTS.safeBottom) {
    return ctx.y;
  }
  return startNewPtPage(ctx, top);
}

export function movePtY(ctx: PtPdfContext, delta: number): number {
  ctx.y += delta;
  return ctx.y;
}

export function drawPtSectionBand(
  ctx: PtPdfContext,
  title: string,
  y: number,
): void {
  const { doc, margin, contentWidth } = ctx;
  doc.setFillColor(...PT_PDF_CONSTANTS.tone.brand);
  doc.setDrawColor(...PT_PDF_CONSTANTS.tone.brand);
  doc.setLineWidth(PT_PDF_CONSTANTS.gridLineWidth);
  doc.rect(margin, y, contentWidth, PT_PDF_CONSTANTS.titleBarHeight, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.brandOn);
  doc.text(title.toUpperCase(), margin + 3.5, y + 6);
}

function drawHeaderLogoOrCompanyName(
  ctx: PtPdfContext,
  options: PtHeaderOptions,
): number {
  const { doc, margin } = ctx;
  const logoMaxW = 45;
  const logoMaxH = 14;
  const logoX = margin;
  const logoY = 8;

  if (options.logoUrl) {
    try {
      const imgProps = doc.getImageProperties(options.logoUrl);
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
      doc.setFillColor(255, 255, 255);
      doc.rect(logoX, plateY, plateW, plateH, 'F');
      doc.addImage(
        options.logoUrl,
        imgProps.fileType || 'PNG',
        logoX + platePadX,
        plateY + platePadY,
        w,
        h,
      );
      return logoX + Math.max(plateW, 26) + 5;
    } catch {
      // fallback para nome textual da empresa
    }
  }

  const cleanedCompany = resolvePtCompanyNameWithoutCnpj(options.company);
  const fallbackName = sanitizePtPdfText(
    resolvePtPdfSafeDisplayName(cleanedCompany, 'Empresa'),
  );
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(255, 255, 255);

  let nameLines: string[] = [];
  for (const size of [9.5, 8.5, 7.5, 7]) {
    doc.setFontSize(size);
    nameLines = doc.splitTextToSize(fallbackName, logoMaxW);
    if (nameLines.length <= 3) break;
  }
  const lineH = 3.6;
  const startY = logoY + 5 - ((nameLines.length - 1) * lineH) / 2 + 1;
  doc.text(nameLines, logoX, startY);
  return logoX + logoMaxW + 5;
}

export function drawPtDocumentHeader(
  ctx: PtPdfContext,
  options: PtHeaderOptions,
): void {
  const { doc, margin, contentWidth } = ctx;
  const logoY = 8;

  doc.setFillColor(...PT_PDF_CONSTANTS.tone.brand);
  doc.rect(0, 0, ctx.pageWidth, PT_PDF_CONSTANTS.headerBottomY, 'F');

  const titleX = drawHeaderLogoOrCompanyName(ctx, options);
  const statusBlockW = 36;
  const titleW = Math.max(
    50,
    margin + contentWidth - statusBlockW - titleX - 4,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  const titleLines = doc
    .splitTextToSize(sanitizePtPdfText(options.title), titleW)
    .slice(0, 2);
  doc.text(titleLines, titleX, logoY + 5.5);

  const normalizedLabel = String(options.codeLabel || '').trim();
  const isDocNumber = /^(n[úu]mero|n[º°])/i.test(normalizedLabel);
  const identifierText = isDocNumber
    ? `Nº ${sanitizePtPdfText(options.code)}`
    : `Código: ${sanitizePtPdfText(options.code)}`;
  const metaLine = [
    identifierText,
    `Rev. ${sanitizePtPdfText(options.version || '1')}`,
    options.date
      ? `${sanitizePtPdfText(options.dateLabel || 'Emissão')}: ${sanitizePtPdfText(options.date)}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.headerMeta);
  const metaLines = doc.splitTextToSize(metaLine, titleW).slice(0, 2);
  const metaY = logoY + 10.5 + Math.max(0, titleLines.length - 1) * 5.5;
  doc.text(metaLines, titleX, metaY);

  const rightX = margin + contentWidth;
  const statusText = sanitizePtPdfText(options.status);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text(statusText, rightX, logoY + 6, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.headerMeta);
  const secondaryStatus = ctx.isDraft
    ? statusText.trim().toLowerCase() === 'rascunho'
      ? 'Sem validade oficial'
      : 'Rascunho'
    : sanitizePtPdfText(options.documentKindLabel || 'Documento oficial');
  doc.text(secondaryStatus, rightX, logoY + 10.5, { align: 'right' });

  ctx.y = Math.max(ctx.y, PT_PDF_CONSTANTS.headerBottomY + 4);
}

export function applyPtInstitutionalHeader(
  ctx: PtPdfContext,
  options: PtHeaderOptions,
): number {
  ctx.decoratePage = () => {
    drawPtDocumentHeader(ctx, options);
    return ctx.y;
  };
  return decoratePtCurrentPage(ctx);
}

function applyPtDraftWatermark(ctx: PtPdfContext): void {
  const { doc } = ctx;
  const pages = doc.getNumberOfPages();
  const GStateClass = doc.GState;
  const watermarkText = 'RASCUNHO';
  const capHeightMm = 90 * 0.3528 * 0.72;
  const cos45 = Math.SQRT1_2;

  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    const pageWidth = doc.internal?.pageSize?.getWidth?.() ?? ctx.pageWidth;
    const pageHeight = doc.internal?.pageSize?.getHeight?.() ?? ctx.pageHeight;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(90);
    doc.setTextColor(150, 150, 150);
    const textWidth =
      typeof doc.getTextWidth === 'function'
        ? doc.getTextWidth(watermarkText)
        : 178;
    const startX =
      pageWidth / 2 - (textWidth / 2) * cos45 + (capHeightMm / 2) * cos45;
    const startY =
      pageHeight / 2 + (textWidth / 2) * cos45 + (capHeightMm / 2) * cos45;
    if (GStateClass && doc.setGState) {
      doc.setGState(new GStateClass({ opacity: 0.15 }));
    }
    doc.text(watermarkText, startX, startY, { angle: 45 });
    if (GStateClass && doc.setGState) {
      doc.setGState(new GStateClass({ opacity: 1 }));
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

export function applyPtFooterAndWatermark(
  ctx: PtPdfContext,
  options: { code: string; generatedAt?: string; draft?: boolean },
): void {
  const pages = ctx.doc.getNumberOfPages();
  const generatedAt =
    options.generatedAt || formatPtPdfDateTime(new Date().toISOString());

  for (let page = 1; page <= pages; page += 1) {
    ctx.doc.setPage(page);
    const pageWidth = ctx.doc.internal.pageSize.getWidth();
    const pageHeight = ctx.doc.internal.pageSize.getHeight();
    const footerRuleY = pageHeight - 13.5;
    const footerPrimaryTextY = pageHeight - 8.3;
    const footerSecondaryTextY = pageHeight - 4.3;

    ctx.doc.setDrawColor(...PT_PDF_CONSTANTS.tone.gridBorder);
    ctx.doc.setLineWidth(PT_PDF_CONSTANTS.gridLineWidth);
    ctx.doc.line(ctx.margin, footerRuleY, pageWidth - ctx.margin, footerRuleY);

    ctx.doc.setFont('helvetica', 'bold');
    ctx.doc.setFontSize(7);
    ctx.doc.setTextColor(...PT_PDF_CONSTANTS.tone.textPrimary);
    ctx.doc.text('Emitido pelo SGS', ctx.margin, footerPrimaryTextY);

    ctx.doc.setFont('courier', 'normal');
    ctx.doc.setFontSize(Math.max(7, PT_PDF_CONSTANTS.typography.caption));
    ctx.doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
    ctx.doc.text(`ID ${options.code}`, pageWidth / 2, footerPrimaryTextY, {
      align: 'center',
    });

    ctx.doc.setFont('helvetica', 'normal');
    ctx.doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
    ctx.doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
    ctx.doc.text(
      `Página ${page} de ${pages}`,
      pageWidth - ctx.margin,
      footerPrimaryTextY,
      { align: 'right' },
    );

    ctx.doc.text(
      `Gerado em ${generatedAt}`,
      ctx.margin,
      footerSecondaryTextY,
    );
    ctx.doc.text(
      options.draft === true
        ? 'Prévia — documento não oficial'
        : 'Documento eletrônico SGS',
      pageWidth - ctx.margin,
      footerSecondaryTextY,
      { align: 'right' },
    );
  }

  if (options.draft === true) {
    applyPtDraftWatermark(ctx);
  }
}

type RowPadding = { baseOffset: number; gap: number; bottom: number };
type RowMetric = {
  labelLines: string[];
  valueLines: string[];
  rowHeight: number;
};
type RowGroup = {
  rowFields: PtMetadataField[];
  rowData: RowMetric[];
  rowHeight: number;
};

const LABEL_LINE_HEIGHT = 2.9;
const VALUE_LINE_HEIGHT = 3.81;
const STANDARD_PADDING: RowPadding = {
  baseOffset: 4.2,
  gap: 1.5,
  bottom: 3.4,
};
const COMPACT_PADDING: RowPadding = {
  baseOffset: 3.7,
  gap: 1.1,
  bottom: 2.6,
};

const FIELD_TONE_COLORS: Record<PtMetadataFieldTone, PtPdfRgb> = {
  danger: PT_PDF_CONSTANTS.tone.danger,
  warning: PT_PDF_CONSTANTS.tone.warning,
  success: PT_PDF_CONSTANTS.tone.success,
  info: PT_PDF_CONSTANTS.tone.info,
  default: PT_PDF_CONSTANTS.tone.textPrimary,
};

function computeRowHeight(
  labelLines: string[],
  valueLines: string[],
  padding: RowPadding,
): number {
  if (labelLines.length === 0 && valueLines.length === 0) {
    return padding.baseOffset + padding.bottom;
  }
  if (valueLines.length === 0) {
    return (
      padding.baseOffset +
      Math.max(0, labelLines.length - 1) * LABEL_LINE_HEIGHT +
      padding.bottom
    );
  }
  const valueStartOffset =
    labelLines.length > 0
      ? padding.baseOffset + labelLines.length * LABEL_LINE_HEIGHT + padding.gap
      : padding.baseOffset;
  return (
    valueStartOffset +
    Math.max(0, valueLines.length - 1) * VALUE_LINE_HEIGHT +
    padding.bottom
  );
}

function splitTallRowGroup(
  group: RowGroup,
  maxRowHeight: number,
  padding: RowPadding,
): RowGroup[] {
  if (group.rowHeight <= maxRowHeight) {
    return [group];
  }
  const maxLabelLines = Math.max(
    1,
    ...group.rowData.map((cell) => cell.labelLines.length),
  );
  const overhead =
    padding.baseOffset +
    maxLabelLines * LABEL_LINE_HEIGHT +
    padding.gap +
    padding.bottom;
  const maxLinesPerChunk = Math.max(
    1,
    Math.floor((maxRowHeight - overhead) / VALUE_LINE_HEIGHT) + 1,
  );
  const totalLines = Math.max(
    1,
    ...group.rowData.map((cell) => cell.valueLines.length),
  );

  const chunks: RowGroup[] = [];
  for (let offset = 0; offset < totalLines; offset += maxLinesPerChunk) {
    const chunkData: RowMetric[] = group.rowData.map((cell) => {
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
        rowHeight: computeRowHeight(labelLines, valueSlice, padding),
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

function measureRowGroups(
  ctx: PtPdfContext,
  fields: PtMetadataField[],
  columns: number,
  colWidth: number,
  padding: RowPadding,
): RowGroup[] {
  const { doc } = ctx;
  const innerWidth = Math.max(12, colWidth - 7);
  const rowMetrics: RowMetric[] = fields.map((field) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
    const labelLines = doc.splitTextToSize(
      field.label.toUpperCase(),
      innerWidth,
    );
    const measureTone = Boolean(field.tone && field.tone !== 'default');
    doc.setFont('helvetica', measureTone ? 'bold' : 'normal');
    doc.setFontSize(PT_PDF_CONSTANTS.typography.body);
    const valueLines = doc.splitTextToSize(
      sanitizePtPdfText(field.value),
      innerWidth,
    );
    return {
      labelLines,
      valueLines,
      rowHeight: computeRowHeight(labelLines, valueLines, padding),
    };
  });

  const topBound = Math.max(PT_PDF_CONSTANTS.safeTop, ctx.pageTop);
  const maxRowHeight = Math.max(
    28,
    ctx.pageHeight -
      PT_PDF_CONSTANTS.safeBottom -
      topBound -
      PT_PDF_CONSTANTS.titleBarHeight -
      4,
  );
  const groups: RowGroup[] = [];
  for (let i = 0; i < fields.length; i += columns) {
    const rowFields = fields.slice(i, i + columns);
    const rowData = rowMetrics.slice(i, i + columns);
    const group: RowGroup = {
      rowFields,
      rowData,
      rowHeight: Math.max(...rowData.map((x) => x.rowHeight)),
    };
    groups.push(...splitTallRowGroup(group, maxRowHeight, padding));
  }
  return groups;
}

function renderMetadataCell(
  ctx: PtPdfContext,
  field: PtMetadataField,
  data: RowMetric,
  x: number,
  cursorY: number,
  rowHeight: number,
  colIndex: number,
  padding: RowPadding,
): void {
  const { doc } = ctx;
  const baseX = x + 3.5;
  const baseY = cursorY + padding.baseOffset;

  if (colIndex > 0) {
    doc.setDrawColor(...PT_PDF_CONSTANTS.tone.border);
    doc.setLineWidth(0.2);
    doc.line(x, cursorY, x, cursorY + rowHeight);
  }
  if (data.labelLines.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
    doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
    doc.text(data.labelLines, baseX, baseY);
  }
  if (data.valueLines.length > 0) {
    const tone = field.tone ?? 'default';
    doc.setFont('helvetica', tone !== 'default' ? 'bold' : 'normal');
    doc.setFontSize(PT_PDF_CONSTANTS.typography.body);
    doc.setTextColor(...FIELD_TONE_COLORS[tone]);
    const valueStart =
      data.labelLines.length > 0
        ? baseY + data.labelLines.length * LABEL_LINE_HEIGHT + padding.gap
        : baseY;
    doc.text(data.valueLines, baseX, valueStart);
  }
}

function renderMetadataChunk(
  ctx: PtPdfContext,
  chunk: RowGroup[],
  title: string,
  colWidth: number,
  padding: RowPadding,
): void {
  const { doc, margin, contentWidth } = ctx;
  const totalHeight =
    PT_PDF_CONSTANTS.titleBarHeight +
    chunk.reduce((sum, row) => sum + row.rowHeight, 0);

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...PT_PDF_CONSTANTS.tone.gridBorder);
  doc.setLineWidth(PT_PDF_CONSTANTS.gridLineWidth);
  doc.rect(margin, ctx.y, contentWidth, totalHeight, 'FD');
  doc.setFillColor(...PT_PDF_CONSTANTS.tone.brand);
  doc.rect(margin, ctx.y, contentWidth, PT_PDF_CONSTANTS.titleBarHeight, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(title.toUpperCase(), margin + 3.5, ctx.y + 6);

  let cursorY = ctx.y + PT_PDF_CONSTANTS.titleBarHeight;
  chunk.forEach((row, rowIndex) => {
    row.rowFields.forEach((field, colIndex) => {
      const data = row.rowData[colIndex];
      if (!data) return;
      renderMetadataCell(
        ctx,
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
      doc.setDrawColor(...PT_PDF_CONSTANTS.tone.border);
      doc.setLineWidth(0.2);
      doc.line(margin, cursorY, margin + contentWidth, cursorY);
    }
  });

  movePtY(ctx, totalHeight + PT_PDF_CONSTANTS.sectionGap);
}

function tryCompactGridToAvoidWidow(
  ctx: PtPdfContext,
  fields: PtMetadataField[],
  columns: number,
  colWidth: number,
  startIndex: number,
  availableHeight: number,
): RowGroup[] | null {
  const remainingFields = fields.slice(startIndex * columns);
  const compactGroups = measureRowGroups(
    ctx,
    remainingFields,
    columns,
    colWidth,
    COMPACT_PADDING,
  );
  const compactHeight =
    PT_PDF_CONSTANTS.titleBarHeight +
    compactGroups.reduce((sum, row) => sum + row.rowHeight, 0);
  return compactHeight <= availableHeight ? compactGroups : null;
}

function collectFittingMetadataChunk(
  rowGroups: RowGroup[],
  startIndex: number,
  availableHeight: number,
): { chunk: RowGroup[]; nextCursor: number } {
  const chunk: RowGroup[] = [];
  let cursor = startIndex;
  let consumedHeight = PT_PDF_CONSTANTS.titleBarHeight;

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
    chunk.push(rowGroups[cursor]!);
    cursor += 1;
  }
  return { chunk, nextCursor: cursor };
}

function fitShortMetadataGrid(
  ctx: PtPdfContext,
  fields: PtMetadataField[],
  rowGroups: RowGroup[],
  columns: number,
  colWidth: number,
  title: string,
  topBound: number,
  freshPageHeight: number,
  isContinuation: boolean,
): { rendered: boolean; availableHeight: number } {
  let availableHeight = getPtRemainingHeight(ctx);
  const wholeGridHeight =
    PT_PDF_CONSTANTS.titleBarHeight +
    rowGroups.reduce((sum, row) => sum + row.rowHeight, 0);

  if (
    !isContinuation &&
    rowGroups.length <= 3 &&
    ctx.y > topBound &&
    wholeGridHeight > availableHeight &&
    wholeGridHeight <= freshPageHeight
  ) {
    const compacted = tryCompactGridToAvoidWidow(
      ctx,
      fields,
      columns,
      colWidth,
      0,
      availableHeight,
    );
    if (compacted) {
      renderMetadataChunk(ctx, compacted, title, colWidth, COMPACT_PADDING);
      return { rendered: true, availableHeight };
    }
    startNewPtPage(ctx);
    availableHeight = getPtRemainingHeight(ctx);
  }

  return { rendered: false, availableHeight };
}

function adjustWidowChunk(
  ctx: PtPdfContext,
  params: {
    fields: PtMetadataField[];
    rowGroups: RowGroup[];
    chunk: RowGroup[];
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
  if (params.rowGroups.length - params.cursor !== 1) {
    return { action: 'render', cursor: params.cursor };
  }

  const hasSplitRows =
    params.rowGroups.length !==
    Math.ceil(params.fields.length / params.columns);
  const compacted = hasSplitRows
    ? null
    : tryCompactGridToAvoidWidow(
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
    renderMetadataChunk(ctx, compacted, heading, params.colWidth, COMPACT_PADDING);
    return { action: 'compacted', cursor: params.rowGroups.length };
  }

  if (params.chunk.length >= 2) {
    params.chunk.pop();
    return { action: 'render', cursor: params.cursor - 1 };
  }

  const twoRowsHeight =
    PT_PDF_CONSTANTS.titleBarHeight +
    params.chunk[0]!.rowHeight +
    (params.rowGroups[params.cursor]?.rowHeight ?? 0);
  if (
    params.chunk.length === 1 &&
    ctx.y > params.topBound &&
    twoRowsHeight <= params.freshPageHeight
  ) {
    startNewPtPage(ctx);
    return { action: 'retry', cursor: params.cursor - 1 };
  }

  return { action: 'render', cursor: params.cursor };
}

export function drawPtMetadataGrid(
  ctx: PtPdfContext,
  options: {
    title: string;
    fields: PtMetadataField[];
    columns?: 2 | 3;
    compact?: boolean;
  },
): void {
  if (
    !options.fields.length ||
    options.fields.every((field) => sanitizePtPdfText(field.value) === '-')
  ) {
    return;
  }

  const columns = options.columns || 2;
  const colWidth = ctx.contentWidth / columns;
  const padding = options.compact ? COMPACT_PADDING : STANDARD_PADDING;
  const rowGroups = measureRowGroups(
    ctx,
    options.fields,
    columns,
    colWidth,
    padding,
  );

  let cursor = 0;
  let isContinuation = false;
  while (cursor < rowGroups.length) {
    ensurePtSpace(ctx, 21);
    const topBound = Math.max(PT_PDF_CONSTANTS.safeTop, ctx.pageTop);
    const freshPageHeight =
      ctx.pageHeight - PT_PDF_CONSTANTS.safeBottom - topBound;

    const shortFit = fitShortMetadataGrid(
      ctx,
      options.fields,
      rowGroups,
      columns,
      colWidth,
      options.title,
      topBound,
      freshPageHeight,
      isContinuation,
    );
    if (shortFit.rendered) return;
    let availableHeight = shortFit.availableHeight;

    const nextRow = rowGroups[cursor];
    if (
      nextRow &&
      PT_PDF_CONSTANTS.titleBarHeight + nextRow.rowHeight > availableHeight &&
      PT_PDF_CONSTANTS.titleBarHeight + nextRow.rowHeight <= freshPageHeight &&
      ctx.y > topBound
    ) {
      startNewPtPage(ctx);
      availableHeight = getPtRemainingHeight(ctx);
    }

    const chunkStart = cursor;
    const { chunk, nextCursor } = collectFittingMetadataChunk(
      rowGroups,
      cursor,
      availableHeight,
    );
    const adjustment = adjustWidowChunk(ctx, {
      fields: options.fields,
      rowGroups,
      chunk,
      chunkStart,
      cursor: nextCursor,
      columns,
      colWidth,
      title: options.title,
      availableHeight,
      freshPageHeight,
      topBound,
      isContinuation,
    });
    cursor = adjustment.cursor;
    if (adjustment.action === 'compacted') return;
    if (adjustment.action === 'retry') continue;

    renderMetadataChunk(
      ctx,
      chunk,
      isContinuation ? `${options.title} (continuação)` : options.title,
      colWidth,
      padding,
    );
    isContinuation = true;
  }
}

export function drawPtNarrativeSection(
  ctx: PtPdfContext,
  options: { title: string; content?: string | null },
): void {
  if (!options.content) return;
  const { doc, margin, contentWidth } = ctx;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.body);
  const lines = doc
    .splitTextToSize(sanitizePtPdfText(options.content), contentWidth - 7)
    .map((line) => String(line));
  const titleBarHeight = PT_PDF_CONSTANTS.titleBarHeight;
  const firstBaselineOffset = 13.8;
  const lineHeight = 3.81;
  const bottomAfterLastBaseline = 3.6;
  const computeBoxHeight = (lineCount: number) =>
    firstBaselineOffset +
    Math.max(0, lineCount - 1) * lineHeight +
    bottomAfterLastBaseline;
  const minHeight = computeBoxHeight(1);

  if (lines.length <= 6) {
    ensurePtSpace(ctx, computeBoxHeight(lines.length) + 2);
  }

  let cursor = 0;
  let isContinuation = false;
  while (cursor < lines.length) {
    ensurePtSpace(ctx, minHeight + 2);
    const availableHeight = getPtRemainingHeight(ctx);
    const maxLines = Math.max(
      1,
      Math.floor((availableHeight - minHeight) / lineHeight) + 1,
    );
    const chunk = lines.slice(cursor, cursor + maxLines);
    const height = computeBoxHeight(chunk.length);
    const title = isContinuation
      ? `${options.title} (continuação)`
      : options.title;

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...PT_PDF_CONSTANTS.tone.gridBorder);
    doc.setLineWidth(PT_PDF_CONSTANTS.gridLineWidth);
    doc.rect(margin, ctx.y, contentWidth, height, 'FD');
    doc.setFillColor(...PT_PDF_CONSTANTS.tone.brand);
    doc.rect(margin, ctx.y, contentWidth, titleBarHeight, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(title.toUpperCase(), margin + 3.5, ctx.y + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(PT_PDF_CONSTANTS.typography.body);
    doc.setTextColor(...PT_PDF_CONSTANTS.tone.textPrimary);
    doc.text(chunk, margin + 3.5, ctx.y + firstBaselineOffset);

    movePtY(ctx, height + PT_PDF_CONSTANTS.sectionGap);
    cursor += chunk.length;
    isContinuation = true;
  }
}

function normalizeSemanticToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const PT_SEMANTIC_DANGER = [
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

const PT_SEMANTIC_WARNING = [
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

const PT_SEMANTIC_SUCCESS = [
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

function resolvePtChecklistCellStyle(
  value: string,
): { textColor: PtPdfRgb; fontStyle: 'bold' | 'normal' } | null {
  const v = normalizeSemanticToken(value);
  if (PT_SEMANTIC_DANGER.some((token) => v.includes(token))) {
    return { textColor: PT_PDF_CONSTANTS.tone.danger, fontStyle: 'bold' };
  }
  if (PT_SEMANTIC_WARNING.some((token) => v.includes(token))) {
    return { textColor: PT_PDF_CONSTANTS.tone.warning, fontStyle: 'bold' };
  }
  if (PT_SEMANTIC_SUCCESS.some((token) => v.includes(token))) {
    return { textColor: PT_PDF_CONSTANTS.tone.success, fontStyle: 'bold' };
  }
  if (v === 'n/a' || v === 'na' || v === '-') {
    return { textColor: PT_PDF_CONSTANTS.tone.textMuted, fontStyle: 'normal' };
  }
  return null;
}

export type PtSemanticTableOptions = {
  title: string;
  head: string[][];
  body: Array<Array<string | number>>;
  autoTable: PtAutoTableFn;
  semanticColumns?: number[] | false;
  repeatTitleOnPageBreak?: boolean;
  overrides?: Record<string, unknown>;
};

export function drawPtSemanticTable(
  ctx: PtPdfContext,
  options: PtSemanticTableOptions,
): number {
  const { doc, margin } = ctx;
  ensurePtSpace(ctx, 34);
  drawPtSectionBand(ctx, options.title, ctx.y);

  const semanticColumns = options.semanticColumns;
  options.autoTable(doc, {
    startY: ctx.y + 10.5,
    tableWidth: ctx.contentWidth,
    rowPageBreak: 'avoid',
    margin: {
      left: margin,
      right: margin,
      top: (ctx.pageTop ?? margin) + 10.5,
      bottom: 20,
    },
    showHead: 'everyPage',
    head: options.head.map((row) => row.map((cell) => String(cell))),
    body: options.body,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      textColor: PT_PDF_CONSTANTS.tone.textPrimary,
      lineColor: [203, 213, 225],
      lineWidth: 0.18,
      cellPadding: 2.25,
      overflow: 'linebreak',
      valign: 'top',
    },
    headStyles: {
      fillColor: [31, 78, 121],
      textColor: [255, 255, 255],
      lineColor: [31, 78, 121],
      lineWidth: 0.18,
      fontStyle: 'bold',
      fontSize: 7.6,
      cellPadding: 2.15,
    },
    alternateRowStyles: {
      fillColor: [255, 255, 255],
    },
    willDrawPage: (data: { pageNumber?: number }) => {
      if ((data.pageNumber || 1) <= 1) return;
      decoratePtCurrentPage(ctx);
      if (options.repeatTitleOnPageBreak !== false) {
        drawPtSectionBand(
          ctx,
          `${options.title} (continuação)`,
          ctx.pageTop ?? margin,
        );
      }
    },
    didParseCell: (data: {
      section?: string;
      column: { index: number };
      cell: {
        raw?: unknown;
        styles: { textColor?: PtPdfRgb; fontStyle?: string };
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
      const style = resolvePtChecklistCellStyle(String(data.cell.raw || ''));
      if (!style) return;
      data.cell.styles.textColor = style.textColor;
      data.cell.styles.fontStyle = style.fontStyle;
    },
    ...options.overrides,
  });

  const withTable = doc as PtPdfDocLike & {
    lastAutoTable?: { finalY?: number };
  };
  ctx.y =
    (withTable.lastAutoTable?.finalY || ctx.y + 20) +
    PT_PDF_CONSTANTS.sectionGap;
  return ctx.y;
}

export function drawPtChecklistTable(
  ctx: PtPdfContext,
  autoTable: PtAutoTableFn,
  title: string,
  rows: Array<{ question?: string; answer?: string; justification?: string }>,
): void {
  if (!rows.length) return;
  const hasJustification = rows.some((row) =>
    Boolean(sanitizePtPdfText(row.justification).replace(/^-$/, '').trim()),
  );
  const answerWidth = 24;
  const justificationWidth = 42;
  const questionWidth = !hasJustification
    ? Math.max(96, ctx.contentWidth - answerWidth)
    : Math.max(84, ctx.contentWidth - answerWidth - justificationWidth);

  drawPtSemanticTable(ctx, {
    title,
    autoTable,
    head: [
      hasJustification
        ? ['Pergunta', 'Resposta', 'Justificativa']
        : ['Pergunta', 'Resposta'],
    ],
    body: rows.map((row) =>
      hasJustification
        ? [
            sanitizePtPdfText(row.question),
            sanitizePtPdfText(row.answer),
            sanitizePtPdfText(row.justification),
          ]
        : [sanitizePtPdfText(row.question), sanitizePtPdfText(row.answer)],
    ),
    semanticColumns: [1],
    overrides: {
      tableWidth: ctx.contentWidth,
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

export function drawPtParticipantTable(
  ctx: PtPdfContext,
  autoTable: PtAutoTableFn,
  title: string,
  participants: Array<{ name?: string | null; role?: string | null }>,
): void {
  if (!participants.length) return;
  const numberColumnWidth = 12;
  const roleColumnWidth = 52;
  const tableWidth = ctx.contentWidth;
  const nameColumnWidth = tableWidth - numberColumnWidth - roleColumnWidth;

  drawPtSemanticTable(ctx, {
    title,
    autoTable,
    head: [['#', 'Nome', 'Função']],
    body: participants.map((participant, index) => [
      index + 1,
      sanitizePtPdfText(participant.name),
      sanitizePtPdfText(participant.role),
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

const CARD_PADDING = 5;
const LABEL_Y_OFFSET = 8;
const TITLE_Y_OFFSET = 13.4;
const TITLE_LINE_STEP = 4.2;
const DESC_LINE_STEP = 3.6;
const META_LINE_STEP = 3.1;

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

function normalizeInlineDataUrl(value?: string | null): string | null {
  const source = String(value || '').trim();
  if (!source.startsWith('data:image/')) {
    return null;
  }
  return source.replace(/\s+/g, '');
}

function inferEvidenceImageFormat(
  dataUrl: string,
): 'PNG' | 'JPEG' | 'WEBP' | 'GIF' | 'BMP' {
  const mimeMatch = dataUrl.match(/^data:image\/([a-z0-9.+-]+);base64,/i);
  const mime = mimeMatch?.[1]?.toLowerCase() ?? '';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'JPEG';
  if (mime.includes('webp')) return 'WEBP';
  if (mime.includes('gif')) return 'GIF';
  if (mime.includes('bmp')) return 'BMP';
  return 'PNG';
}

async function resolveEvidenceImageData(
  item: PtEvidenceGalleryItem,
  index: number,
  resolver?: (
    item: PtEvidenceGalleryItem,
    index: number,
  ) => Promise<string | null>,
): Promise<{ dataUrl: string | null; imageState: EvidenceImageState }> {
  if (resolver) {
    try {
      const dataUrl = normalizeInlineDataUrl(await resolver(item, index));
      return { dataUrl, imageState: dataUrl ? 'loaded' : 'missing' };
    } catch {
      return { dataUrl: null, imageState: 'error' };
    }
  }
  const inlineUrl = normalizeInlineDataUrl(item.source);
  return {
    dataUrl: inlineUrl,
    imageState: inlineUrl ? 'loaded' : 'missing',
  };
}

function measureEvidenceCard(
  ctx: PtPdfContext,
  item: PtEvidenceGalleryItem,
  index: number,
  resolved: { dataUrl: string | null; imageState: EvidenceImageState },
  cardW: number,
): MeasuredEvidenceCard {
  const { doc } = ctx;
  const scale = cardW / ctx.contentWidth;
  const hasImage =
    resolved.imageState === 'loaded' && Boolean(resolved.dataUrl);
  const imageWrapW = hasImage
    ? Math.max(24, Math.round(74 * scale))
    : Math.max(18, Math.round(48 * scale));
  const imageWrapH = hasImage
    ? Math.max(20, Math.round(52 * scale))
    : Math.max(14, Math.round(30 * scale));
  const detailsW = Math.max(20, cardW - imageWrapW - CARD_PADDING * 3);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.headingSm);
  const titleLines = doc
    .splitTextToSize(
      sanitizePtPdfText(item.title || 'Registro fotográfico'),
      detailsW,
    )
    .map(String);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.bodySm);
  const descLines = doc
    .splitTextToSize(sanitizePtPdfText(item.description), detailsW)
    .map(String);

  const metaLines =
    item.meta && String(item.meta).trim()
      ? (() => {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
          return doc
            .splitTextToSize(sanitizePtPdfText(item.meta), detailsW)
            .map(String);
        })()
      : [];

  const descYOffset =
    TITLE_Y_OFFSET + Math.max(0, titleLines.length - 1) * TITLE_LINE_STEP + 4.4;
  const descLastBaseline =
    descYOffset + Math.max(0, descLines.length - 1) * DESC_LINE_STEP;
  const metaYOffset = descLastBaseline + 4.2;
  const lastTextBaseline =
    metaLines.length > 0
      ? metaYOffset + Math.max(0, metaLines.length - 1) * META_LINE_STEP
      : descLastBaseline;
  const cardH = Math.max(
    imageWrapH + CARD_PADDING * 2,
    lastTextBaseline + CARD_PADDING,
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
  doc: PtPdfDocLike,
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
        // mantem dimensao segura caso o parser nao leia largura/altura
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
  doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
  doc.text(
    card.imageState === 'error' ? 'FOTO INDISPONÍVEL' : 'SEM FOTO',
    centerX,
    centerY - 2.5,
    { align: 'center' },
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.bodySm);
  doc.setTextColor(
    ...(card.imageState === 'error'
      ? PT_PDF_CONSTANTS.tone.danger
      : PT_PDF_CONSTANTS.tone.textSecondary),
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
  ctx: PtPdfContext,
  card: MeasuredEvidenceCard,
  cardX: number,
  cardY: number,
  cardW: number,
  cardH: number,
): void {
  const { doc } = ctx;
  const boxX = cardX + CARD_PADDING;
  const boxY = cardY + CARD_PADDING;
  const boxW = card.imageWrapW;
  const boxH = Math.max(12, cardH - CARD_PADDING * 2);

  doc.setFillColor(...PT_PDF_CONSTANTS.tone.surface);
  doc.setDrawColor(...PT_PDF_CONSTANTS.tone.border);
  doc.setLineWidth(0.22);
  doc.rect(cardX, cardY, cardW, cardH, 'FD');

  doc.setFillColor(...PT_PDF_CONSTANTS.tone.surfaceMuted);
  doc.rect(boxX, boxY, boxW, boxH, 'F');
  doc.setDrawColor(...PT_PDF_CONSTANTS.tone.borderStrong);
  doc.setLineWidth(PT_PDF_CONSTANTS.gridLineWidth);
  doc.rect(boxX, boxY, boxW, boxH, 'S');

  const textX = boxX + boxW + CARD_PADDING;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
  doc.text(`EVIDÊNCIA ${card.index + 1}`, textX, cardY + LABEL_Y_OFFSET);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.headingSm);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.textPrimary);
  doc.text(card.titleLines, textX, cardY + TITLE_Y_OFFSET);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.bodySm);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.textSecondary);
  doc.text(card.descLines, textX, cardY + card.descYOffset);

  if (card.metaLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
    doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
    doc.text(card.metaLines, textX, cardY + card.metaYOffset);
  }

  drawEvidenceCardImageOrPlaceholder(doc, card, boxX, boxY, boxW, boxH);
}

export async function drawPtEvidenceGallery(
  ctx: PtPdfContext,
  options: {
    title: string;
    items: PtEvidenceGalleryItem[];
    resolveImageDataUrl?: (
      item: PtEvidenceGalleryItem,
      index: number,
    ) => Promise<string | null>;
  },
): Promise<void> {
  if (!options.items.length) return;
  const { margin, contentWidth } = ctx;
  const useDoubleColumn = options.items.length >= 2;
  const gap = 5;
  const cardW = useDoubleColumn ? (contentWidth - gap) / 2 : contentWidth;

  const measuredCards: MeasuredEvidenceCard[] = [];
  for (const [index, item] of options.items.entries()) {
    const resolved = await resolveEvidenceImageData(
      item,
      index,
      options.resolveImageDataUrl,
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
    const left = measuredCards[i]!;
    const right = useDoubleColumn ? measuredCards[i + 1] : undefined;
    rows.push({
      left,
      right,
      rowHeight: Math.max(left.cardH, right?.cardH ?? 0),
    });
  }

  const firstRow = rows[0]!;
  ensurePtSpace(ctx, 11.5 + firstRow.rowHeight + 2);
  drawPtSectionBand(ctx, options.title, ctx.y);
  movePtY(ctx, 11.5);

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex]!;
    if (rowIndex > 0) {
      ensurePtSpace(ctx, row.rowHeight + 2);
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
    movePtY(ctx, row.rowHeight + PT_PDF_CONSTANTS.sectionGap);
  }
}
