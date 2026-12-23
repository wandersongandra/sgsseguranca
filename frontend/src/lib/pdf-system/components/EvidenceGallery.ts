import type { PdfContext } from "../core/types";
import { ensureSpace, moveY } from "../core/grid";
import { sanitize } from "../core/format";
import { drawPilotSectionBand } from "./SemanticTable";

export type EvidenceGalleryItem = {
  title?: string;
  description?: string;
  meta?: string;
  source?: string;
};

type EvidenceGalleryOptions = {
  title: string;
  items: EvidenceGalleryItem[];
  resolveImageDataUrl?: (
    item: EvidenceGalleryItem,
    index: number,
  ) => Promise<string | null>;
  strict?: boolean;
};

type ImageState = "loaded" | "missing" | "error";

type MeasuredEvidenceCard = {
  index: number;
  dataUrl: string | null;
  imageState: ImageState;
  hasImage: boolean;
  imageWrapW: number;
  titleLines: string[];
  descLines: string[];
  metaLines: string[];
  descYOffset: number;
  metaYOffset: number;
  cardH: number;
};

const CARD_PADDING = 5;
const LABEL_Y_OFFSET = 8;
const TITLE_Y_OFFSET = 13.4;
const TITLE_LINE_STEP = 4.2;
const DESC_LINE_STEP = 3.6;
const META_LINE_STEP = 3.1;

function normalizeInlineImageDataUrl(value?: string | null): string | null {
  const source = String(value || "").trim();
  if (!source.startsWith("data:image/")) {
    return null;
  }
  return source.replace(/\s+/g, "");
}

function inferImageFormat(
  dataUrl: string,
): "PNG" | "JPEG" | "WEBP" | "GIF" | "BMP" | "UNKNOWN" {
  const mimeMatch = dataUrl.match(/^data:image\/([a-z0-9.+-]+);base64,/i);
  const mime = mimeMatch?.[1]?.toLowerCase();
  if (!mime) return "UNKNOWN";
  if (mime.includes("png")) return "PNG";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "JPEG";
  if (mime.includes("webp")) return "WEBP";
  if (mime.includes("gif")) return "GIF";
  if (mime.includes("bmp")) return "BMP";
  return "UNKNOWN";
}

async function resolveEvidenceImage(
  item: EvidenceGalleryItem,
  index: number,
  resolveImageDataUrl?: (
    item: EvidenceGalleryItem,
    index: number,
  ) => Promise<string | null>,
  strict = false,
): Promise<{ dataUrl: string | null; imageState: ImageState }> {
  let dataUrl: string | null = null;
  let imageState: ImageState = "missing";

  if (resolveImageDataUrl) {
    try {
      dataUrl = normalizeInlineImageDataUrl(
        await resolveImageDataUrl(item, index),
      );
      imageState = dataUrl ? "loaded" : "missing";
    } catch {
      if (strict) {
        throw new Error(
          `Evidência fotográfica ${index + 1} indisponível para emissão oficial.`,
        );
      }
      imageState = "error";
    }
  } else {
    dataUrl = normalizeInlineImageDataUrl(item.source);
    if (dataUrl) {
      imageState = "loaded";
    }
  }

  if (!dataUrl && item.source?.startsWith("data:")) {
    dataUrl = normalizeInlineImageDataUrl(item.source);
    imageState = "loaded";
  }

  return { dataUrl, imageState };
}

function measureEvidenceCard(
  ctx: PdfContext,
  item: EvidenceGalleryItem,
  index: number,
  resolved: { dataUrl: string | null; imageState: ImageState },
  cardW: number,
): MeasuredEvidenceCard {
  const { doc, theme } = ctx;
  const scale = cardW / ctx.contentWidth;
  const hasImage = resolved.imageState === "loaded" && Boolean(resolved.dataUrl);
  const imageWrapW = hasImage
    ? Math.max(24, Math.round(74 * scale))
    : Math.max(18, Math.round(48 * scale));
  const imageWrapH = hasImage
    ? Math.max(20, Math.round(52 * scale))
    : Math.max(14, Math.round(30 * scale));
  const detailsW = Math.max(20, cardW - imageWrapW - CARD_PADDING * 3);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.headingSm);
  const titleLines = (
    doc.splitTextToSize(
      sanitize(item.title || "Registro fotográfico"),
      detailsW,
    ) as unknown[]
  ).map(String);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(theme.typography.bodySm);
  const descLines = (
    doc.splitTextToSize(sanitize(item.description), detailsW) as unknown[]
  ).map(String);

  const hasMeta = Boolean(item.meta && String(item.meta).trim());
  let metaLines: string[] = [];
  if (hasMeta) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(theme.typography.caption);
    metaLines = (
      doc.splitTextToSize(sanitize(item.meta), detailsW) as unknown[]
    ).map(String);
  }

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

function drawCardPlaceholder(
  ctx: PdfContext,
  imageState: ImageState,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
) {
  const { doc, theme } = ctx;
  const centerX = boxX + boxW / 2;
  const centerY = boxY + boxH / 2;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.caption);
  doc.setTextColor(...theme.tone.textMuted);
  doc.text(
    imageState === "error" ? "FOTO INDISPONÍVEL" : "SEM FOTO",
    centerX,
    centerY - 2.5,
    { align: "center" },
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(theme.typography.bodySm);
  if (imageState === "error") {
    doc.setTextColor(...theme.tone.danger);
  } else {
    doc.setTextColor(...theme.tone.textSecondary);
  }
  doc.text(
    imageState === "error"
      ? "Registro visual não pôde ser carregado."
      : "Evidência textual preservada no documento.",
    centerX,
    centerY + 3,
    { align: "center", maxWidth: Math.max(12, boxW - 6) },
  );
}

function drawMeasuredCard(
  ctx: PdfContext,
  card: MeasuredEvidenceCard,
  cardX: number,
  cardY: number,
  cardW: number,
  cardH: number,
  strict: boolean,
) {
  const { doc, theme } = ctx;
  const boxX = cardX + CARD_PADDING;
  const boxY = cardY + CARD_PADDING;
  const boxW = card.imageWrapW;
  const boxH = Math.max(12, cardH - CARD_PADDING * 2);

  doc.setFillColor(...theme.tone.surface);
  doc.setDrawColor(...theme.tone.border);
  doc.setLineWidth(0.22);
  doc.rect(cardX, cardY, cardW, cardH, "FD");

  doc.setFillColor(...theme.tone.surfaceMuted);
  doc.rect(boxX, boxY, boxW, boxH, "F");
  doc.setDrawColor(...theme.tone.borderStrong);
  doc.setLineWidth(0.18);
  doc.rect(boxX, boxY, boxW, boxH, "S");

  const textX = boxX + boxW + CARD_PADDING;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.caption);
  doc.setTextColor(...theme.tone.textMuted);
  doc.text(`EVIDÊNCIA ${card.index + 1}`, textX, cardY + LABEL_Y_OFFSET);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.headingSm);
  doc.setTextColor(...theme.tone.textPrimary);
  doc.text(card.titleLines, textX, cardY + TITLE_Y_OFFSET);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(theme.typography.bodySm);
  doc.setTextColor(...theme.tone.textSecondary);
  doc.text(card.descLines, textX, cardY + card.descYOffset);

  if (card.metaLines.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(theme.typography.caption);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text(card.metaLines, textX, cardY + card.metaYOffset);
  }

  let imageState = card.imageState;
  if (card.hasImage && card.dataUrl) {
    try {
      const format = inferImageFormat(card.dataUrl);
      const maxImgW = Math.max(4, boxW - 4);
      const maxImgH = Math.max(4, boxH - 4);
      let w = maxImgW;
      let h = maxImgH;
      try {
        const props = doc.getImageProperties(card.dataUrl as unknown as string);
        const ratio = Math.min(
          maxImgW / Math.max(1, props.width),
          maxImgH / Math.max(1, props.height),
        );
        w = props.width * ratio;
        h = props.height * ratio;
      } catch {
        // Mantém encaixe seguro quando o parser não extrai dimensões.
      }
      const x = boxX + (boxW - w) / 2;
      const y = boxY + (boxH - h) / 2;
      doc.addImage(
        card.dataUrl,
        format === "UNKNOWN" ? "PNG" : format,
        x,
        y,
        w,
        h,
      );
    } catch {
      imageState = "error";
    }
  }

  if (!card.hasImage || imageState === "error") {
    if (strict && !card.hasImage) {
      throw new Error(
        `Evidência fotográfica ${card.index + 1} indisponível para emissão oficial.`,
      );
    }
    drawCardPlaceholder(ctx, imageState, boxX, boxY, boxW, boxH);
  }
}

export async function drawEvidenceGallery(
  ctx: PdfContext,
  options: EvidenceGalleryOptions,
) {
  if (!options.items.length) return;
  const { margin, contentWidth, theme } = ctx;
  const strict = options.strict ?? false;
  const useDoubleColumn = options.items.length >= 2;
  const gap = 5;
  const cardW = useDoubleColumn ? (contentWidth - gap) / 2 : contentWidth;

  // 1. Resolver todas as imagens e medir todos os cards ANTES de desenhar.
  const measuredCards: MeasuredEvidenceCard[] = [];
  for (const [index, item] of options.items.entries()) {
    const resolved = await resolveEvidenceImage(
      item,
      index,
      options.resolveImageDataUrl,
      strict,
    );
    measuredCards.push(measureEvidenceCard(ctx, item, index, resolved, cardW));
  }

  // 2. Agrupar em linhas e igualar a altura dos dois cards de cada linha.
  const rows: Array<{
    left: MeasuredEvidenceCard;
    right?: MeasuredEvidenceCard;
    rowHeight: number;
  }> = [];
  const step = useDoubleColumn ? 2 : 1;
  for (let i = 0; i < measuredCards.length; i += step) {
    const left = measuredCards[i]!;
    const right = useDoubleColumn ? measuredCards[i + 1] : undefined;
    rows.push({
      left,
      right,
      rowHeight: Math.max(left.cardH, right?.cardH ?? 0),
    });
  }

  // 3. O título da seção permanece sempre junto da primeira linha de cards.
  const firstRow = rows[0]!;
  ensureSpace(ctx, 11.5 + firstRow.rowHeight + 2);
  drawPilotSectionBand(ctx, options.title, ctx.y);
  moveY(ctx, 11.5);

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex]!;
    if (rowIndex > 0) {
      ensureSpace(ctx, row.rowHeight + 2);
    }
    const rowY = ctx.y;
    drawMeasuredCard(ctx, row.left, margin, rowY, cardW, row.rowHeight, strict);
    if (row.right) {
      drawMeasuredCard(
        ctx,
        row.right,
        margin + cardW + gap,
        rowY,
        cardW,
        row.rowHeight,
        strict,
      );
    }
    moveY(ctx, row.rowHeight + theme.spacing.sectionGap);
  }
}
