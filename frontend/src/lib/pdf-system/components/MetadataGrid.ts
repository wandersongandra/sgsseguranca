import type { PdfContext } from "../core/types";
import {
  ensureSpace,
  getRemainingHeight,
  moveY,
  PDF_SAFE_BOTTOM,
  PDF_SAFE_TOP,
  startNewPage,
} from "../core/grid";
import { sanitize } from "../core/format";

export type MetadataFieldTone = "danger" | "warning" | "success" | "info" | "default";

export type MetadataField = {
  label: string;
  value?: string | number | null;
  tone?: MetadataFieldTone;
};

type MetadataGridOptions = {
  title: string;
  fields: MetadataField[];
  columns?: 2 | 3;
};

type RowPadding = {
  top: number;
  bottom: number;
  gap: number;
  baseOffset: number;
};

type RowMetric = {
  labelLines: string[];
  valueLines: string[];
  rowHeight: number;
};

type RowGroup = {
  rowFields: MetadataField[];
  rowData: RowMetric[];
  rowHeight: number;
};

const LABEL_LINE_HEIGHT = 3.6;
const VALUE_LINE_HEIGHT = 4.8;
const TITLE_BAR_HEIGHT = 10.5;

const STANDARD_PADDING: RowPadding = {
  top: 4.8,
  bottom: 4.8,
  gap: 1.8,
  baseOffset: 4.2,
};

const COMPACT_PADDING: RowPadding = {
  top: 3.1,
  bottom: 3.1,
  gap: 1.2,
  baseOffset: 3.1,
};

function resolveFieldToneColor(
  ctx: PdfContext,
  tone?: MetadataFieldTone,
): [number, number, number] {
  if (tone === "danger") return ctx.theme.tone.danger;
  if (tone === "warning") return ctx.theme.tone.warning;
  if (tone === "success") return ctx.theme.tone.success;
  if (tone === "info") return ctx.theme.tone.info;
  return ctx.theme.tone.textPrimary;
}

function softWrapLongTokens(value: string, maxTokenLength = 26): string {
  const splitIntoChunks = (segment: string): string[] => {
    const chunks: string[] = [];
    for (let i = 0; i < segment.length; i += maxTokenLength) {
      chunks.push(segment.slice(i, i + maxTokenLength));
    }
    return chunks;
  };

  return value
    .split("\n")
    .map((line) =>
      line
        .split(/(\s+)/)
        .map((segment) => {
          if (!segment || /^\s+$/.test(segment) || segment.length <= maxTokenLength) {
            return segment;
          }
          return splitIntoChunks(segment).join(" ");
        })
        .join(""),
    )
    .join("\n");
}

function computeRowHeight(
  labelLines: string[],
  valueLines: string[],
  padding: RowPadding,
): number {
  return (
    padding.top +
    labelLines.length * LABEL_LINE_HEIGHT +
    padding.gap +
    valueLines.length * VALUE_LINE_HEIGHT +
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
    padding.top +
    maxLabelLines * LABEL_LINE_HEIGHT +
    padding.gap +
    padding.bottom;
  const maxLinesPerChunk = Math.max(
    1,
    Math.floor((maxRowHeight - overhead) / VALUE_LINE_HEIGHT),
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
            ? [`${cell.labelLines[0] ?? ""} (CONT.)`.trim()]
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
      rowHeight: Math.max(...chunkData.map((x) => x.rowHeight), 11),
    });
  }
  return chunks;
}

function measureRowGroups(
  ctx: PdfContext,
  fields: MetadataField[],
  columns: number,
  colWidth: number,
  padding: RowPadding,
): RowGroup[] {
  const { doc, theme } = ctx;
  const rowMetrics: RowMetric[] = fields.map((field) => {
    const safeLabel = softWrapLongTokens(field.label.toUpperCase());
    const safeValue = softWrapLongTokens(sanitize(field.value));
    if (ctx.standardLayout) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(theme.typography.caption);
    }
    const labelLines = doc.splitTextToSize(safeLabel, colWidth - 10) as string[];
    const measureTone = Boolean(field.tone && field.tone !== "default");
    if (ctx.standardLayout) {
      doc.setFont("helvetica", measureTone ? "bold" : "normal");
      doc.setFontSize(theme.typography.body);
    }
    const valueLines = doc.splitTextToSize(safeValue, colWidth - 10) as string[];
    const rowHeight =
      padding.top +
      labelLines.length * LABEL_LINE_HEIGHT +
      padding.gap +
      valueLines.length * VALUE_LINE_HEIGHT +
      padding.bottom;
    return { labelLines, valueLines, rowHeight };
  });

  const topBound = getTopBound(ctx);
  const maxRowHeight = Math.max(
    28,
    ctx.pageHeight - PDF_SAFE_BOTTOM - topBound - TITLE_BAR_HEIGHT - 4,
  );
  const groups: RowGroup[] = [];
  for (let i = 0; i < fields.length; i += columns) {
    const rowFields = fields.slice(i, i + columns);
    const rowData = rowMetrics.slice(i, i + columns);
    const group: RowGroup = {
      rowFields,
      rowData,
      rowHeight: Math.max(...rowData.map((x) => x.rowHeight), 11),
    };
    groups.push(...splitTallRowGroup(group, maxRowHeight, padding));
  }
  return groups;
}

function renderMetadataChunk(
  ctx: PdfContext,
  chunk: RowGroup[],
  title: string,
  colWidth: number,
  padding: RowPadding,
) {
  const { doc, margin, contentWidth, theme } = ctx;
  const totalHeight =
    TITLE_BAR_HEIGHT + chunk.reduce((sum, row) => sum + row.rowHeight, 0);

  if (ctx.standardLayout) {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.18);
    doc.rect(margin, ctx.y, contentWidth, totalHeight, "FD");
    doc.setFillColor(31, 78, 121);
    doc.rect(margin, ctx.y, contentWidth, TITLE_BAR_HEIGHT, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(title.toUpperCase(), margin + 3.5, ctx.y + 6.8);
  } else {
    doc.setFillColor(...theme.tone.surface);
    doc.setDrawColor(...theme.tone.borderStrong);
    doc.setLineWidth(0.24);
    doc.rect(margin, ctx.y, contentWidth, totalHeight, "FD");
    doc.setFillColor(...theme.tone.brandStrong);
    doc.rect(margin, ctx.y, contentWidth, 2.1, "F");
    doc.setDrawColor(...theme.tone.border);
    doc.setLineWidth(0.18);
    doc.line(
      margin,
      ctx.y + TITLE_BAR_HEIGHT,
      margin + contentWidth,
      ctx.y + TITLE_BAR_HEIGHT,
    );
    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.headingSm);
    doc.setTextColor(...theme.tone.textPrimary);
    doc.text(title, margin + 4, ctx.y + 7);
  }

  let cursorY = ctx.y + TITLE_BAR_HEIGHT;
  chunk.forEach((row, rowIndex) => {
    row.rowFields.forEach((field, colIndex) => {
      const x = margin + colIndex * colWidth;
      const data = row.rowData[colIndex];
      if (!data) return;
      const baseX = x + 3.5;
      const baseY = cursorY + padding.baseOffset;

      if (colIndex > 0) {
        doc.setDrawColor(...theme.tone.border);
        doc.setLineWidth(0.2);
        doc.line(x, cursorY, x, cursorY + row.rowHeight);
      }

      if (data.labelLines.length > 0) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(theme.typography.caption);
        doc.setTextColor(...theme.tone.textMuted);
        doc.text(data.labelLines, baseX, baseY);
      }

      if (data.valueLines.length > 0) {
        const hasSemanticTone = Boolean(field.tone && field.tone !== "default");
        doc.setFont("helvetica", hasSemanticTone ? "bold" : "normal");
        doc.setFontSize(theme.typography.body);
        doc.setTextColor(...resolveFieldToneColor(ctx, field.tone));
        const valueStart =
          baseY + data.labelLines.length * LABEL_LINE_HEIGHT + padding.gap;
        doc.text(data.valueLines, baseX, valueStart);
      }
    });

    cursorY += row.rowHeight;
    if (rowIndex + 1 < chunk.length) {
      doc.setDrawColor(...theme.tone.border);
      doc.setLineWidth(0.2);
      doc.line(margin, cursorY, margin + contentWidth, cursorY);
    }
  });

  moveY(ctx, totalHeight + theme.spacing.sectionGap);
}

function tryCompactGridToAvoidWidow(
  ctx: PdfContext,
  options: MetadataGridOptions,
  columns: number,
  colWidth: number,
  startIndex: number,
  availableHeight: number,
): RowGroup[] | null {
  const remainingFields = options.fields.slice(startIndex * columns);
  const compactGroups = measureRowGroups(
    ctx,
    remainingFields,
    columns,
    colWidth,
    COMPACT_PADDING,
  );
  const compactHeight =
    TITLE_BAR_HEIGHT + compactGroups.reduce((sum, row) => sum + row.rowHeight, 0);
  return compactHeight <= availableHeight ? compactGroups : null;
}

function getTopBound(ctx: PdfContext): number {
  return ctx.standardLayout
    ? Math.max(PDF_SAFE_TOP, ctx.pageTop ?? ctx.margin)
    : Math.max(PDF_SAFE_TOP, ctx.margin);
}

function shouldKeepShortGridTogether(
  ctx: PdfContext,
  rowGroups: RowGroup[],
  isContinuation: boolean,
  topBound: number,
): boolean {
  return (
    Boolean(ctx.standardLayout) &&
    !isContinuation &&
    rowGroups.length <= 3 &&
    ctx.y > topBound
  );
}

function collectFittingChunk(
  rowGroups: RowGroup[],
  startIndex: number,
  availableHeight: number,
): { chunk: RowGroup[]; nextCursor: number } {
  const chunk: RowGroup[] = [];
  let cursor = startIndex;
  let consumedHeight = 12;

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

function resolveWidowRowAdjustment(
  ctx: PdfContext,
  params: {
    options: MetadataGridOptions;
    columns: number;
    colWidth: number;
    rowGroups: RowGroup[];
    chunk: RowGroup[];
    chunkStart: number;
    nextCursor: number;
    availableHeight: number;
    freshPageAvailableHeight: number;
    topBound: number;
    isContinuation: boolean;
  },
): { action: "compacted" | "retry_new_page" | "render"; nextCursor: number } {
  const {
    options,
    columns,
    colWidth,
    rowGroups,
    chunk,
    chunkStart,
    nextCursor,
    availableHeight,
    freshPageAvailableHeight,
    topBound,
    isContinuation,
  } = params;

  if (!ctx.standardLayout || rowGroups.length - nextCursor !== 1) {
    return { action: "render", nextCursor };
  }

  const hasSplitRows =
    rowGroups.length !== Math.ceil(options.fields.length / columns);
  const compacted = hasSplitRows
    ? null
    : tryCompactGridToAvoidWidow(
        ctx,
        options,
        columns,
        colWidth,
        chunkStart,
        availableHeight,
      );
  if (compacted) {
    const title = isContinuation
      ? `${options.title} (continuação)`
      : options.title;
    renderMetadataChunk(ctx, compacted, title, colWidth, COMPACT_PADDING);
    return { action: "compacted", nextCursor: rowGroups.length };
  }

  if (chunk.length >= 2) {
    chunk.pop();
    return { action: "render", nextCursor: nextCursor - 1 };
  }

  const lastRow = rowGroups[nextCursor];
  const twoRowsHeight =
    TITLE_BAR_HEIGHT + chunk[0]!.rowHeight + (lastRow?.rowHeight ?? 0);
  if (chunk.length === 1 && ctx.y > topBound && twoRowsHeight <= freshPageAvailableHeight) {
    startNewPage(ctx);
    return { action: "retry_new_page", nextCursor: nextCursor - 1 };
  }

  return { action: "render", nextCursor };
}

function ensureRowOrShortGridFits(
  ctx: PdfContext,
  params: {
    options: MetadataGridOptions;
    columns: number;
    colWidth: number;
    rowGroups: RowGroup[];
    cursor: number;
    isContinuation: boolean;
    availableHeight: number;
    freshPageAvailableHeight: number;
    topBound: number;
  },
): { rendered: boolean; availableHeight: number } {
  const {
    options,
    columns,
    colWidth,
    rowGroups,
    cursor,
    isContinuation,
    freshPageAvailableHeight,
    topBound,
  } = params;
  let { availableHeight } = params;

  if (shouldKeepShortGridTogether(ctx, rowGroups, isContinuation, topBound)) {
    const wholeGridHeight =
      TITLE_BAR_HEIGHT + rowGroups.reduce((acc, row) => acc + row.rowHeight, 0);
    if (wholeGridHeight > availableHeight && wholeGridHeight <= freshPageAvailableHeight) {
      const compactedWhole = tryCompactGridToAvoidWidow(
        ctx,
        options,
        columns,
        colWidth,
        0,
        availableHeight,
      );
      if (compactedWhole) {
        renderMetadataChunk(ctx, compactedWhole, options.title, colWidth, COMPACT_PADDING);
        return { rendered: true, availableHeight };
      }
      startNewPage(ctx);
      availableHeight = getRemainingHeight(ctx);
    }
  }

  const nextRow = rowGroups[cursor];
  if (
    nextRow &&
    12 + nextRow.rowHeight > availableHeight &&
    12 + nextRow.rowHeight <= freshPageAvailableHeight &&
    ctx.y > topBound
  ) {
    startNewPage(ctx);
    availableHeight = getRemainingHeight(ctx);
  }
  return { rendered: false, availableHeight };
}

export function drawMetadataGrid(ctx: PdfContext, options: MetadataGridOptions) {
  const columns = options.columns || 2;
  const colWidth = ctx.contentWidth / columns;
  const rowGroups = measureRowGroups(
    ctx,
    options.fields,
    columns,
    colWidth,
    STANDARD_PADDING,
  );

  let cursor = 0;
  let isContinuation = false;
  while (cursor < rowGroups.length) {
    ensureSpace(ctx, 24);
    let availableHeight = getRemainingHeight(ctx);
    const topBound = getTopBound(ctx);
    const freshPageAvailableHeight = ctx.pageHeight - PDF_SAFE_BOTTOM - topBound;

    const fit = ensureRowOrShortGridFits(ctx, {
      options,
      columns,
      colWidth,
      rowGroups,
      cursor,
      isContinuation,
      availableHeight,
      freshPageAvailableHeight,
      topBound,
    });
    if (fit.rendered) return;
    availableHeight = fit.availableHeight;

    const chunkStart = cursor;
    const { chunk, nextCursor } = collectFittingChunk(rowGroups, cursor, availableHeight);
    const adjustment = resolveWidowRowAdjustment(ctx, {
      options,
      columns,
      colWidth,
      rowGroups,
      chunk,
      chunkStart,
      nextCursor,
      availableHeight,
      freshPageAvailableHeight,
      topBound,
      isContinuation,
    });
    cursor = adjustment.nextCursor;
    if (adjustment.action === "compacted") return;
    if (adjustment.action === "retry_new_page") continue;

    renderMetadataChunk(
      ctx,
      chunk,
      isContinuation ? `${options.title} (continuação)` : options.title,
      colWidth,
      STANDARD_PADDING,
    );
    isContinuation = true;
  }
}
