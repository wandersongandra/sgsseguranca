import QRCode from "qrcode";
import type { PdfContext } from "../core/types";
import { ensureSpace, getRemainingHeight, moveY } from "../core/grid";
import { formatDate, sanitize } from "../core/format";
import type { AuthoritySignature } from "./AuthoritySignatureBlock";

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

function estimateValidationPanelHeight(
  ctx: PdfContext,
  width: number,
  subtitle: string,
  code: string,
  hash?: string,
  url?: string,
) {
  const textWidth = Math.max(35, width - 32);
  const subtitleLines = subtitle
    ? (ctx.doc.splitTextToSize(subtitle, textWidth) as string[])
    : [];
  if (ctx.standardLayout) {
    ctx.doc.setFont("helvetica", "bold");
    ctx.doc.setFontSize(ctx.theme.typography.bodySm);
  }
  const codeLines = ctx.standardLayout
    ? wrapTextToWidth(ctx.doc, `Código: ${sanitize(code)}`, textWidth)
    : (ctx.doc.splitTextToSize(
        `Código: ${wrapLongToken(sanitize(code), 24)}`,
        textWidth,
      ) as string[]);
  const urlLines =
    ctx.standardLayout && url
      ? (() => {
          ctx.doc.setFont("helvetica", "normal");
          ctx.doc.setFontSize(6.5);
          return wrapUrlToWidth(ctx.doc, url, textWidth);
        })()
      : [];
  const hashLines = hash
    ? (ctx.doc.splitTextToSize(
        `Hash: ${wrapLongToken(hash, 28)}`,
        textWidth,
      ) as string[])
    : [];

  return Math.max(
    ctx.standardLayout ? 40 : 36,
    13 +
      subtitleLines.length * 3.4 +
      codeLines.length * 3.4 +
      urlLines.length * 3.1 +
      hashLines.length * 3 +
      (ctx.standardLayout ? 11 : 9),
  );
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
  subtitle: string,
  code: string,
  hash: string | undefined,
  qrDataUrl: string,
  draft: boolean,
  palette: ClosingPalette,
  url?: string,
) {
  const { doc, theme } = ctx;

  drawValidationFrame(ctx, x, y, width, height, palette);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.caption);
  doc.setTextColor(...theme.tone.textMuted);
  doc.text("VERIFICAÇÃO DO DOCUMENTO", x + 4.5, y + 4.8);

  const qrSize = 23;
  const qrX = x + 4.5;
  const qrY = y + 8;
  doc.addImage(qrDataUrl, "PNG", qrX, qrY, qrSize, qrSize);
  doc.setDrawColor(...theme.tone.border);
  doc.setLineWidth(0.16);
  doc.rect(qrX - 0.8, qrY - 0.8, qrSize + 1.6, qrSize + 1.6, "S");

  const textX = qrX + qrSize + 4;
  const textWidth = width - (textX - x) - 4;
  const subtitleLines = subtitle
    ? (doc.splitTextToSize(subtitle, textWidth) as string[])
    : [];
  // Piloto: quebra o código pela largura real disponível (getTextWidth), sem
  // ultrapassar a borda da caixa de verificação. Mede com a mesma fonte/corpo do desenho.
  if (ctx.standardLayout) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.bodySm);
  }
  const codeLines = ctx.standardLayout
    ? wrapTextToWidth(doc, `Código: ${sanitize(code)}`, textWidth)
    : (doc.splitTextToSize(
        `Código: ${wrapLongToken(sanitize(code), 24)}`,
        textWidth,
      ) as string[]);
  const hashLines = hash
    ? (doc.splitTextToSize(
        `Hash: ${wrapLongToken(hash, 28)}`,
        textWidth,
      ) as string[])
    : [];

  drawValidationTextLines(ctx, {
    textX,
    textWidth,
    qrY,
    subtitleLines,
    codeLines,
    hashLines,
    url,
  });

  drawValidationStatus(ctx, x, y, width, height, draft);
}

function drawValidationFrame(
  ctx: PdfContext,
  x: number,
  y: number,
  width: number,
  height: number,
  palette: ClosingPalette,
) {
  const { doc, theme } = ctx;

  if (ctx.standardLayout) {
    doc.setDrawColor(203, 213, 225);
  } else {
    doc.setDrawColor(...theme.tone.border);
  }
  doc.setLineWidth(ctx.standardLayout ? 0.18 : 0.2);
  doc.rect(x, y, width, height, "S");

  if (!ctx.standardLayout) {
    doc.setFillColor(...palette.accent);
    doc.rect(x, y, 1.8, height, "F");
  }
}

function drawValidationTextLines(
  ctx: PdfContext,
  params: {
    textX: number;
    textWidth: number;
    qrY: number;
    subtitleLines: string[];
    codeLines: string[];
    hashLines: string[];
    url?: string;
  },
) {
  const { doc, theme } = ctx;
  const { textX, textWidth, qrY, subtitleLines, codeLines, hashLines, url } =
    params;

  if (subtitleLines.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(theme.typography.bodySm);
    doc.setTextColor(...theme.tone.textSecondary);
    doc.text(subtitleLines, textX, qrY + 2.6);
  }

  const codeY = subtitleLines.length
    ? qrY + 3 + subtitleLines.length * 3.5 + 3
    : qrY + 2.6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.bodySm);
  doc.setTextColor(...theme.tone.textPrimary);
  doc.text(codeLines, textX, codeY);

  // Fora do piloto mantém o deslocamento original de main (+2).
  let nextY = codeY + codeLines.length * 3.5 + (ctx.standardLayout ? 1.5 : 2);
  if (ctx.standardLayout && url) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    // URL em tinta escura (#0F172A), 6.5 pt, quebrada dentro da caixa (legível em P&B).
    doc.setTextColor(15, 23, 42);
    const urlLines = wrapUrlToWidth(doc, url, textWidth);
    doc.text(urlLines, textX, nextY);
    nextY += urlLines.length * 3.1 + 1.2;
  }

  if (hashLines.length) {
    doc.setFont("courier", "normal");
    doc.setFontSize(5.8);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text(hashLines, textX, nextY);
  }
}

function drawValidationStatus(
  ctx: PdfContext,
  x: number,
  y: number,
  width: number,
  height: number,
  draft: boolean,
) {
  const { doc, theme } = ctx;

  if (ctx.standardLayout) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(15, 23, 42);
    doc.text(
      draft ? "Status: Rascunho — prévia não oficial" : "Status: Documento final válido",
      x + 4.5,
      y + height - 3.2,
    );
  } else {
    const badgeLabel = draft ? "RASCUNHO" : "DOCUMENTO VÁLIDO";
    const badgeColor: PdfRgb = draft ? [180, 83, 9] : [22, 101, 52];
    const badgeW = draft ? 21 : 31;

    doc.setFillColor(...badgeColor);
    doc.rect(x + width - badgeW - 4, y + height - 8.2, badgeW, 5.2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.caption);
    doc.setTextColor(255, 255, 255);
    doc.text(badgeLabel, x + width - badgeW / 2 - 4, y + height - 4.6, {
      align: "center",
    });
  }
}

function drawClosingSectionHeader(
  ctx: PdfContext,
  title: string,
  palette: ClosingPalette,
) {
  const { doc, margin, contentWidth, theme } = ctx;

  if (ctx.standardLayout) {
    // Variante B ("SGS forte"): barra industrialBlue (#1F4E79) com texto branco (#FFFFFF)
    doc.setFillColor(31, 78, 121);
    doc.setDrawColor(31, 78, 121);
    doc.setLineWidth(0.18);
    doc.rect(margin, ctx.y, contentWidth, 8.8, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(title.toUpperCase(), margin + 3.5, ctx.y + 6);
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.headingSm);
    doc.setTextColor(...theme.tone.textPrimary);
    doc.text(title, margin, ctx.y + 5.8);

    doc.setDrawColor(...palette.accent);
    doc.setLineWidth(0.45);
    doc.line(margin, ctx.y + 8.5, margin + 30, ctx.y + 8.5);
    doc.setDrawColor(...theme.tone.border);
    doc.setLineWidth(0.18);
    doc.line(margin + 32, ctx.y + 8.5, margin + contentWidth, ctx.y + 8.5);
  }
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

  drawClosingSectionHeader(ctx, title, palette);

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
    hasSignatures ? validationW : contentWidth,
    bodyHeight,
    subtitle,
    options.code,
    options.hash,
    qrDataUrl,
    options.draft ?? Boolean(ctx.isDraft),
    palette,
    options.url,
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
    : contentWidth - 6;
  const signatureW = hasSignatures
    ? contentWidth - validationW - gap - 6
    : 0;

  const validationH = estimateValidationPanelHeight(
    ctx,
    validationW,
    subtitle,
    options.code,
    options.hash,
    options.url,
  );

  let availableFirstBodyHeight = Math.max(32, getRemainingHeight(ctx) - 18);
  let firstSignatureCount = hasSignatures
    ? Math.min(signatures.length, getMaxSignatureRows(availableFirstBodyHeight))
    : 0;
  let firstSignatures = signatures.slice(0, firstSignatureCount);
  let remainingSignatures = signatures.slice(firstSignatureCount);
  const headerAllowance = ctx.standardLayout ? 11.5 : 15;
  const spaceBuffer = ctx.standardLayout ? 1 : 4;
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
