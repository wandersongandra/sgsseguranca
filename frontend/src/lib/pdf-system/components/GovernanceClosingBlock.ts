import QRCode from "qrcode";
import type { PdfContext } from "../core/types";
import { ensureSpace, getRemainingHeight, moveY } from "../core/grid";
import { formatDate, sanitize } from "../core/format";

export type AuthoritySignature = {
  label: string;
  name?: string;
  role?: string;
  date?: string;
  image?: string | null;
  signatureType?: string;
};

type PdfRgb = [number, number, number];

type GovernanceClosingBlockOptions = {
  code: string;
  url: string;
  hash?: string;
  title?: string;
  subtitle?: string;
  signatures?: AuthoritySignature[];
  accentColor?: PdfRgb;
  accentSoftColor?: PdfRgb;
  draft?: boolean;
};

type ClosingPalette = {
  accent: PdfRgb;
  accentSoft: PdfRgb;
};

const SIGNATURE_ROW_HEIGHT = 14.5;
const VALIDATION_QR_SIZE = 23;
const VALIDATION_QR_X_OFFSET = 4.5;
const VALIDATION_QR_Y_OFFSET = 8;
const VALIDATION_TEXT_X_OFFSET =
  VALIDATION_QR_X_OFFSET + VALIDATION_QR_SIZE + 4;
const VALIDATION_TEXT_RIGHT_PADDING = 4;

type ValidationPanelLayout = {
  textXOffset: number;
  textWidth: number;
  subtitleLines: string[];
  subtitleYOffset: number;
  codeLines: string[];
  codeYOffset: number;
  urlLines: string[];
  urlYOffset: number;
  hashLines: string[];
  hashYOffset: number;
  height: number;
};

function wrapLongToken(value: string, chunk = 34): string {
  const source = String(value || "").trim();
  if (!source) return "";
  return source
    .split(/(\s+)/)
    .map((part) => {
      if (!part || /^\s+$/.test(part) || part.length <= chunk) return part;
      const slices: string[] = [];
      for (let i = 0; i < part.length; i += chunk) {
        slices.push(part.slice(i, i + chunk));
      }
      return slices.join(" ");
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Quebra texto em linhas cuja largura medida (doc.getTextWidth) nunca excede
 * maxWidth. Palavras longas (códigos, URLs) são quebradas caractere a caractere.
 */
export function wrapTextToWidth(
  doc: PdfContext["doc"],
  text: string,
  maxWidth: number,
): string[] {
  const source = String(text ?? "");
  const fits = (value: string) => doc.getTextWidth(value) <= maxWidth;
  const lines: string[] = [];
  for (const paragraph of source.split("\n")) {
    let current = "";
    const pushCurrent = () => {
      if (current) lines.push(current);
      current = "";
    };
    for (const word of paragraph.split(/(\s+)/)) {
      if (!word) continue;
      if (/^\s+$/.test(word)) {
        if (current) current += " ";
        continue;
      }
      const candidate = current ? `${current}${word}` : word;
      if (fits(candidate)) {
        current = candidate;
        continue;
      }
      pushCurrent();
      if (fits(word)) {
        current = word;
        continue;
      }
      let chunk = "";
      for (const ch of word) {
        if (chunk && !fits(chunk + ch)) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      current = chunk;
    }
    pushCurrent();
  }
  return lines.length ? lines : [""];
}


/**
 * Quebra uma URL em linhas cuja largura (doc.getTextWidth) nunca excede maxWidth,
 * quebrando exclusivamente nos separadores "/", "?" ou "&" para manter o código
 * de validação intacto em uma única linha.
 */
function splitUrlIntoSegments(source: string): string[] {
  const segments: string[] = [];
  let token = "";
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] ?? "";
    if (ch === "?" || ch === "&") {
      if (token) segments.push(token);
      token = ch;
      continue;
    }
    token += ch;
    if (ch === "/" && source[i + 1] !== "/") {
      segments.push(token);
      token = "";
    }
  }
  if (token) segments.push(token);
  return segments;
}

export function wrapUrlToWidth(
  doc: PdfContext["doc"],
  url: string,
  maxWidth: number,
): string[] {
  const source = String(url ?? "").trim();
  if (!source) return [""];
  const fits = (value: string) => doc.getTextWidth(value) <= maxWidth;
  if (fits(source)) return [source];

  const lines: string[] = [];
  let current = "";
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
      current = fallback[fallback.length - 1] ?? "";
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function estimateSignaturePanelHeight(signatures: AuthoritySignature[]) {
  if (!signatures.length) return 0;
  return 8 + signatures.length * SIGNATURE_ROW_HEIGHT + 2;
}

function measureValidationPanelLayout(
  ctx: PdfContext,
  width: number,
  subtitle: string,
  code: string,
  hash?: string,
  url?: string,
): ValidationPanelLayout {
  const { doc, theme } = ctx;
  const textXOffset = VALIDATION_TEXT_X_OFFSET;
  const textWidth = width - textXOffset - VALIDATION_TEXT_RIGHT_PADDING;

  let subtitleLines: string[] = [];
  const subtitleYOffset = VALIDATION_QR_Y_OFFSET + 2.6;
  if (subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(theme.typography.bodySm);
    subtitleLines = doc.splitTextToSize(subtitle, textWidth) as string[];
  }

  const codeYOffset = subtitleLines.length
    ? VALIDATION_QR_Y_OFFSET + 3 + subtitleLines.length * 3.5 + 3
    : VALIDATION_QR_Y_OFFSET + 2.6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.bodySm);
  const codeLines = wrapTextToWidth(
    doc,
    `Código: ${sanitize(code)}`,
    textWidth,
  );
  let lastBaseline = codeYOffset + Math.max(0, codeLines.length - 1) * 3.5;

  const urlYOffset = codeYOffset + codeLines.length * 3.5 + 1.5;
  let urlLines: string[] = [];
  let nextYOffset = urlYOffset;
  if (url) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    urlLines = wrapUrlToWidth(doc, url, textWidth);
    lastBaseline = urlYOffset + Math.max(0, urlLines.length - 1) * 3.1;
    nextYOffset = urlYOffset + urlLines.length * 3.1 + 1.2;
  }

  const hashYOffset = nextYOffset;
  let hashLines: string[] = [];
  if (hash) {
    doc.setFont("courier", "normal");
    doc.setFontSize(5.8);
    hashLines = doc.splitTextToSize(
      `Hash: ${wrapLongToken(hash, 28)}`,
      textWidth,
    ) as string[];
    lastBaseline = hashYOffset + Math.max(0, hashLines.length - 1) * 3;
  }

  return {
    textXOffset,
    textWidth,
    subtitleLines,
    subtitleYOffset,
    codeLines,
    codeYOffset,
    urlLines,
    urlYOffset,
    hashLines,
    hashYOffset,
    height: Math.max(40, lastBaseline + 8),
  };
}

function getMaxSignatureRows(availableBodyHeight: number) {
  return Math.max(
    1,
    Math.floor((Math.max(availableBodyHeight, 32) - 10) / SIGNATURE_ROW_HEIGHT),
  );
}

function drawSignaturePanel(
  ctx: PdfContext,
  x: number,
  y: number,
  width: number,
  height: number,
  signatures: AuthoritySignature[],
  palette: ClosingPalette,
  heading = "RESPONSABILIDADES E ASSINATURAS",
) {
  const { doc, theme } = ctx;

  doc.setDrawColor(...theme.tone.border);
  doc.setLineWidth(0.2);
  doc.rect(x, y, width, height, "S");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.caption);
  doc.setTextColor(...theme.tone.textMuted);
  doc.text(heading, x + 3, y + 4.8);

  signatures.forEach((signature, index) => {
    const rowY = y + 7 + index * SIGNATURE_ROW_HEIGHT;
    const separatorY = rowY + SIGNATURE_ROW_HEIGHT - 1.2;

    if (index > 0) {
      doc.setDrawColor(...theme.tone.border);
      doc.setLineWidth(0.16);
      doc.line(x + 3, rowY - 1.5, x + width - 3, rowY - 1.5);
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.caption);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text(sanitize(signature.label).toUpperCase(), x + 3, rowY + 2.8);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.bodySm);
    doc.setTextColor(...theme.tone.textPrimary);
    doc.text(sanitize(signature.name), x + 3, rowY + 6.8, {
      maxWidth: width - 28,
    });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(theme.typography.caption);
    doc.setTextColor(...theme.tone.textSecondary);
    const rawDate = String(signature.date ?? "").trim();
    const formattedSigDate = /^\d{2}\/\d{2}\/\d{4}(?:,?\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.test(
      rawDate,
    )
      ? rawDate
      : formatDate(signature.date);
    const details = [sanitize(signature.role), formattedSigDate]
      .filter((value) => value && value !== "-")
      .join(" · ");
    if (details) {
      doc.text(details, x + 3, rowY + 10.3, { maxWidth: width - 28 });
    }

    const isHmac =
      signature.signatureType === "hmac" ||
      (signature.image != null &&
        !signature.image.startsWith("data:image") &&
        /^[a-f0-9]{64}$/i.test(signature.image));

    const proofX = x + width - 22;
    const proofW = 18;

    if (isHmac) {
      const hmacPreview = signature.image
        ? signature.image.slice(0, 8).toUpperCase()
        : "--------";
      doc.setDrawColor(...palette.accent);
      doc.setLineWidth(0.2);
      doc.rect(proofX, rowY + 2.1, proofW, 8.2, "S");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(5.2);
      doc.setTextColor(...palette.accent);
      doc.text("ASSINATURA HMAC", proofX + proofW / 2, rowY + 5.1, {
        align: "center",
      });
      doc.setFont("courier", "normal");
      doc.setFontSize(4.7);
      doc.text(hmacPreview, proofX + proofW / 2, rowY + 8.5, {
        align: "center",
      });
    } else if (signature.image && signature.image.startsWith("data:image")) {
      try {
        doc.addImage(
          signature.image,
          "PNG",
          proofX,
          rowY + 1.4,
          proofW,
          9.5,
        );
      } catch {
        doc.setDrawColor(...theme.tone.borderStrong);
        doc.line(proofX, rowY + 9.6, proofX + proofW, rowY + 9.6);
      }
    } else {
      doc.setDrawColor(...theme.tone.borderStrong);
      doc.setLineWidth(0.2);
      doc.line(proofX, rowY + 9.6, proofX + proofW, rowY + 9.6);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(4.8);
      doc.setTextColor(...theme.tone.textMuted);
      doc.text("assinatura", proofX + proofW / 2, rowY + 12, {
        align: "center",
      });
    }

    if (index === signatures.length - 1) {
      doc.setDrawColor(...theme.tone.border);
      doc.setLineWidth(0.14);
      doc.line(x + 3, separatorY, x + width - 3, separatorY);
    }
  });
}

function drawValidationPanel(
  ctx: PdfContext,
  x: number,
  y: number,
  width: number,
  height: number,
  validationLayout: ValidationPanelLayout,
  qrDataUrl: string,
  draft: boolean,
) {
  const { doc, theme } = ctx;

  drawValidationFrame(ctx, x, y, width, height);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.caption);
  doc.setTextColor(...theme.tone.textMuted);
  doc.text("VERIFICAÇÃO DO DOCUMENTO", x + VALIDATION_QR_X_OFFSET, y + 4.8);

  const qrSize = VALIDATION_QR_SIZE;
  const qrX = x + VALIDATION_QR_X_OFFSET;
  const qrY = y + VALIDATION_QR_Y_OFFSET;
  doc.addImage(qrDataUrl, "PNG", qrX, qrY, qrSize, qrSize);
  doc.setDrawColor(...theme.tone.border);
  doc.setLineWidth(0.16);
  doc.rect(qrX - 0.8, qrY - 0.8, qrSize + 1.6, qrSize + 1.6, "S");

  drawValidationTextLines(ctx, x, y, validationLayout);

  drawValidationStatus(ctx, x, y, height, draft);
}

function drawValidationFrame(
  ctx: PdfContext,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const { doc } = ctx;

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.18);
  doc.rect(x, y, width, height, "S");
}

function drawValidationTextLines(
  ctx: PdfContext,
  x: number,
  y: number,
  layout: ValidationPanelLayout,
) {
  const { doc, theme } = ctx;
  const textX = x + layout.textXOffset;

  if (layout.subtitleLines.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(theme.typography.bodySm);
    doc.setTextColor(...theme.tone.textSecondary);
    doc.text(layout.subtitleLines, textX, y + layout.subtitleYOffset);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.bodySm);
  doc.setTextColor(...theme.tone.textPrimary);
  doc.text(layout.codeLines, textX, y + layout.codeYOffset);

  if (layout.urlLines.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    // URL em tinta escura (#0F172A), 6.5 pt, quebrada dentro da caixa (legível em P&B).
    doc.setTextColor(15, 23, 42);
    doc.text(layout.urlLines, textX, y + layout.urlYOffset);
  }

  if (layout.hashLines.length) {
    doc.setFont("courier", "normal");
    doc.setFontSize(5.8);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text(layout.hashLines, textX, y + layout.hashYOffset);
  }
}

function drawValidationStatus(
  ctx: PdfContext,
  x: number,
  y: number,
  height: number,
  draft: boolean,
) {
  const { doc } = ctx;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(15, 23, 42);
  doc.text(
    draft ? "Status: Rascunho — prévia não oficial" : "Status: Documento final válido",
    x + 4.5,
    y + height - 3.2,
  );
}

function drawClosingSectionHeader(ctx: PdfContext, title: string) {
  const { doc, margin, contentWidth } = ctx;

  // Variante B ("SGS forte"): barra industrialBlue (#1F4E79) com texto branco (#FFFFFF)
  doc.setFillColor(31, 78, 121);
  doc.setDrawColor(31, 78, 121);
  doc.setLineWidth(0.18);
  doc.rect(margin, ctx.y, contentWidth, 8.8, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(title.toUpperCase(), margin + 3.5, ctx.y + 6);
}

function drawSignatureContinuationHeader(
  ctx: PdfContext,
  title: string,
  palette: ClosingPalette,
) {
  const { doc, margin, contentWidth, theme } = ctx;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.headingSm);
  doc.setTextColor(...theme.tone.textPrimary);
  doc.text(
    `${title} - assinaturas complementares`,
    margin,
    ctx.y + 5.8,
  );
  doc.setDrawColor(...palette.accent);
  doc.setLineWidth(0.45);
  doc.line(margin, ctx.y + 8.5, margin + 30, ctx.y + 8.5);
  doc.setDrawColor(...theme.tone.border);
  doc.setLineWidth(0.18);
  doc.line(margin + 32, ctx.y + 8.5, margin + contentWidth, ctx.y + 8.5);
}

export async function drawGovernanceClosingBlock(
  ctx: PdfContext,
  options: GovernanceClosingBlockOptions,
) {
  const { doc, margin, contentWidth, theme } = ctx;
  const palette: ClosingPalette = {
    accent: options.accentColor ?? theme.tone.brand,
    accentSoft: options.accentSoftColor ?? theme.tone.surfaceMuted,
  };
  const title = options.title || "Validação do documento";
  const subtitle =
    options.subtitle ??
    "Use o QR Code ou o código do documento para conferência no portal SGS.";
  const signatures = (options.signatures || []).filter(
    (signature) => signature.name || signature.role || signature.image,
  );

  const qrDataUrl = await QRCode.toDataURL(options.url, {
    margin: 0,
    width: 256,
    color: { dark: "#0f172a", light: "#ffffff" },
  });

  const layout = computeClosingLayout(ctx, signatures, subtitle, options);
  const {
    hasSignatures,
    gap,
    validationW,
    signatureW,
    firstSignatures,
    bodyHeight,
    totalHeight,
  } = layout;
  const { remainingSignatures } = layout;

  drawClosingSectionHeader(ctx, title);

  const innerY = ctx.y + 11.5;
  if (hasSignatures) {
    drawSignaturePanel(
      ctx,
      margin,
      innerY,
      signatureW,
      bodyHeight,
      firstSignatures,
      palette,
    );
  }

  const validationX = hasSignatures
    ? margin + signatureW + gap
    : margin;
  drawValidationPanel(
    ctx,
    validationX,
    innerY,
    validationW,
    bodyHeight,
    layout.validationLayout,
    qrDataUrl,
    options.draft ?? Boolean(ctx.isDraft),
  );

  moveY(ctx, totalHeight + theme.spacing.sectionGap);

  drawRemainingSignaturePages(ctx, remainingSignatures, title, palette);
}

type ClosingLayout = {
  hasSignatures: boolean;
  gap: number;
  validationW: number;
  signatureW: number;
  firstSignatures: AuthoritySignature[];
  remainingSignatures: AuthoritySignature[];
  validationLayout: ValidationPanelLayout;
  bodyHeight: number;
  totalHeight: number;
};

function computeClosingLayout(
  ctx: PdfContext,
  signatures: AuthoritySignature[],
  subtitle: string,
  options: GovernanceClosingBlockOptions,
): ClosingLayout {
  const { contentWidth } = ctx;
  const hasSignatures = signatures.length > 0;
  const gap = 5;
  const validationW = hasSignatures
    ? Math.max(62, Math.round(contentWidth * 0.37))
    : contentWidth;
  const signatureW = hasSignatures
    ? contentWidth - validationW - gap - 6
    : 0;

  const validationLayout = measureValidationPanelLayout(
    ctx,
    validationW,
    subtitle,
    options.code,
    options.hash,
    options.url,
  );
  const validationH = validationLayout.height;

  let availableFirstBodyHeight = Math.max(32, getRemainingHeight(ctx) - 18);
  let firstSignatureCount = hasSignatures
    ? Math.min(signatures.length, getMaxSignatureRows(availableFirstBodyHeight))
    : 0;
  let firstSignatures = signatures.slice(0, firstSignatureCount);
  let remainingSignatures = signatures.slice(firstSignatureCount);
  const headerAllowance = 11.5;
  const spaceBuffer = 1;
  let bodyHeight = Math.max(
    estimateSignaturePanelHeight(firstSignatures),
    validationH,
    36,
  );
  let totalHeight = bodyHeight + headerAllowance;

  const yBeforeSpace = ctx.y;
  ensureSpace(ctx, totalHeight + spaceBuffer);

  if (ctx.y < yBeforeSpace && hasSignatures) {
    availableFirstBodyHeight = Math.max(32, getRemainingHeight(ctx) - 18);
    firstSignatureCount = Math.min(
      signatures.length,
      getMaxSignatureRows(availableFirstBodyHeight),
    );
    firstSignatures = signatures.slice(0, firstSignatureCount);
    remainingSignatures = signatures.slice(firstSignatureCount);
    bodyHeight = Math.max(
      estimateSignaturePanelHeight(firstSignatures),
      validationH,
      36,
    );
    totalHeight = bodyHeight + headerAllowance;
  }

  return {
    hasSignatures,
    gap,
    validationW,
    signatureW,
    firstSignatures,
    remainingSignatures,
    validationLayout,
    bodyHeight,
    totalHeight,
  };
}

function drawRemainingSignaturePages(
  ctx: PdfContext,
  remainingSignatures: AuthoritySignature[],
  title: string,
  palette: ClosingPalette,
) {
  const { margin, contentWidth, theme } = ctx;

  let cursor = 0;
  while (cursor < remainingSignatures.length) {
    ensureSpace(ctx, 36);
    const availableBodyHeight = Math.max(32, getRemainingHeight(ctx) - 14);
    const chunkSize = getMaxSignatureRows(availableBodyHeight);
    const chunk = remainingSignatures.slice(cursor, cursor + chunkSize);
    const continuationBodyHeight = Math.max(
      estimateSignaturePanelHeight(chunk),
      34,
    );
    const continuationTotalHeight = continuationBodyHeight + 15;

    ensureSpace(ctx, continuationTotalHeight + 4);

    drawSignatureContinuationHeader(ctx, title, palette);

    drawSignaturePanel(
      ctx,
      margin,
      ctx.y + 11.5,
      contentWidth,
      continuationBodyHeight,
      chunk,
      palette,
      "RESPONSABILIDADES E ASSINATURAS (CONT.)",
    );

    moveY(ctx, continuationTotalHeight + theme.spacing.sectionGap);
    cursor += chunk.length;
  }
}
