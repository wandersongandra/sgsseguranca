import QRCode from "qrcode";
import type { PdfContext } from "../core/types";
import {
  getRemainingHeight,
  moveY,
  PDF_SAFE_BOTTOM,
  PDF_SAFE_TOP,
  startNewPage,
} from "../core/grid";
import { formatDateTime, sanitize } from "../core/format";

export type SignatureProofMode =
  | "signature"
  | "operational_ack"
  | "recorded"
  | "lgpd_hidden"
  | "unsigned";

export type AuthoritySignature = {
  label: string;
  name?: string;
  role?: string;
  date?: string;
  image?: string | null;
  signatureType?: string;
  signatureHash?: string | null;
  proofMode?: SignatureProofMode;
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

type MeasuredSignatureRow = {
  signature: AuthoritySignature;
  labelText: string;
  nameLines: string[];
  detailLines: string[];
  detailsYOffset: number;
  height: number;
};

type ValidationPanelLayout = {
  isDraft: boolean;
  draftLines: string[];
  qrXOffset: number;
  qrYOffset: number;
  rightColXOffset: number;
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

const PROOF_WIDTH = 26;
const PROOF_HEIGHT = 9.4;
const VALIDATION_QR_SIZE = 23;
const VALIDATION_QR_X_OFFSET = 3.5;
const VALIDATION_QR_Y_OFFSET = 7.5;
const VALIDATION_RIGHT_COL_X_OFFSET =
  VALIDATION_QR_X_OFFSET + VALIDATION_QR_SIZE + 3;
const VALIDATION_CARD_PAD = 3.5;
const HEADER_BAR_HEIGHT = 8.8;
const HEADER_ALLOWANCE = 10.5;
const PANEL_HEADING_OFFSET = 7;
const PANEL_BOTTOM_PADDING = 2;
const DEFAULT_SUBTITLE = "Confira este documento pelo QR Code ou pelo link.";
const DRAFT_CARD_TEXT =
  "Rascunho, sem validade como documento oficial. O QR Code de verificação é gerado na emissão oficial.";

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

function normalizeForComparison(value?: string | null): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function isLgpdErasedName(name?: string | null): boolean {
  const normalized = normalizeForComparison(name);
  return (
    normalized.includes("titular excluido (lgpd)") ||
    normalized.includes("[lgpd")
  );
}

function formatSignatureDate(raw?: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const brMatch = trimmed.match(
    /^(\d{2}\/\d{2}\/\d{4})(?:,?\s+(\d{1,2}:\d{2})(?::\d{2})?)?$/,
  );
  if (brMatch) {
    return brMatch[2] ? `${brMatch[1]} ${brMatch[2]}` : brMatch[1]!;
  }
  return formatDateTime(trimmed);
}

function buildSignatureDetailsText(signature: AuthoritySignature): string {
  const labelKey = normalizeForComparison(signature.label);
  const rawRole = signature.role ? sanitize(signature.role) : "";
  const roleKey = normalizeForComparison(rawRole);
  const effectiveRole =
    rawRole && rawRole !== "-" && roleKey !== labelKey ? rawRole : "";
  const formattedDate = formatSignatureDate(signature.date);
  return [effectiveRole, formattedDate]
    .filter((value) => value && value !== "-")
    .join(" · ");
}

function measureSignatureRow(
  ctx: PdfContext,
  signature: AuthoritySignature,
  panelWidth: number,
): MeasuredSignatureRow {
  const { doc, theme } = ctx;
  const textColWidth = Math.max(24, panelWidth - PROOF_WIDTH - 9);
  const labelText = sanitize(signature.label).toUpperCase();

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.bodySm);
  const nameLines = (
    doc.splitTextToSize(sanitize(signature.name), textColWidth) as unknown[]
  ).map(String);
  const safeNameLines = nameLines.length > 0 ? nameLines : ["-"];

  const detailsText = buildSignatureDetailsText(signature);
  let detailLines: string[] = [];
  if (detailsText) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(theme.typography.caption);
    detailLines = (
      doc.splitTextToSize(detailsText, textColWidth) as unknown[]
    ).map(String);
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

function measureSignaturePanelHeight(rows: MeasuredSignatureRow[]): number {
  if (!rows.length) return 0;
  return (
    PANEL_HEADING_OFFSET +
    rows.reduce((sum, row) => sum + row.height, 0) +
    PANEL_BOTTOM_PADDING
  );
}

function inferImageFormat(dataUrl: string): "PNG" | "JPEG" | "WEBP" {
  const lower = dataUrl.slice(0, 40).toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return "JPEG";
  if (lower.includes("webp")) return "WEBP";
  return "PNG";
}

function isHmacSignature(signature: AuthoritySignature): boolean {
  if (signature.signatureType === "hmac") return true;
  if (
    signature.image &&
    !signature.image.startsWith("data:image") &&
    /^[a-f0-9]{64}$/i.test(signature.image)
  ) {
    return true;
  }
  return false;
}

function drawSignatureProof(
  ctx: PdfContext,
  signature: AuthoritySignature,
  proofX: number,
  proofY: number,
  palette: ClosingPalette,
) {
  const { doc, theme } = ctx;
  const centerX = proofX + PROOF_WIDTH / 2;
  const centerY = proofY + PROOF_HEIGHT / 2;

  if (isHmacSignature(signature)) {
    const rawHash = signature.signatureHash || signature.image || "";
    const preview = rawHash.trim() ? rawHash.trim().slice(0, 8).toUpperCase() : "--------";
    doc.setDrawColor(...palette.accent);
    doc.setLineWidth(0.2);
    doc.rect(proofX, proofY, PROOF_WIDTH, PROOF_HEIGHT, "S");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...palette.accent);
    doc.text("PIN CONFIRMADO", centerX, proofY + 3.9, { align: "center" });
    doc.setFont("courier", "normal");
    doc.setFontSize(7);
    doc.text(preview, centerX, proofY + 7.9, { align: "center" });
    return;
  }

  if (signature.image && signature.image.startsWith("data:image")) {
    try {
      let drawW = PROOF_WIDTH;
      let drawH = PROOF_HEIGHT;
      try {
        const props = doc.getImageProperties(signature.image as unknown as string);
        const ratio = Math.min(
          PROOF_WIDTH / Math.max(1, props.width),
          PROOF_HEIGHT / Math.max(1, props.height),
        );
        drawW = props.width * ratio;
        drawH = props.height * ratio;
      } catch {
        // Mantém encaixe seguro se o parser não extrair dimensões.
      }
      const imgX = proofX + (PROOF_WIDTH - drawW) / 2;
      const imgY = proofY + (PROOF_HEIGHT - drawH) / 2;
      doc.addImage(
        signature.image,
        inferImageFormat(signature.image),
        imgX,
        imgY,
        drawW,
        drawH,
      );
      return;
    } catch {
      // Cai para texto/linha abaixo se imagem estiver corrompida.
    }
  }

  const sigType = String(signature.signatureType || "").trim().toLowerCase();
  if (
    signature.proofMode === "operational_ack" ||
    sigType === "acknowledgement" ||
    sigType === "simple"
  ) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...palette.accent);
    doc.text("Aceite eletrônico", centerX, centerY + 1, { align: "center" });
    return;
  }

  if (signature.proofMode === "recorded") {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text("Registrado no SGS", centerX, centerY + 1, { align: "center" });
    return;
  }

  if (signature.proofMode === "lgpd_hidden" || isLgpdErasedName(signature.name)) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text("Assinatura registrada", centerX, centerY + 1, {
      align: "center",
    });
    return;
  }

  doc.setDrawColor(...theme.tone.borderStrong);
  doc.setLineWidth(0.2);
  doc.line(proofX, proofY + 6, proofX + PROOF_WIDTH, proofY + 6);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(...theme.tone.textMuted);
  doc.text("assinatura", centerX, proofY + 9, { align: "center" });
}

function drawSignaturePanel(
  ctx: PdfContext,
  x: number,
  y: number,
  width: number,
  height: number,
  rows: MeasuredSignatureRow[],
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

  let rowY = y + PANEL_HEADING_OFFSET;
  rows.forEach((row, index) => {
    if (index > 0) {
      doc.setDrawColor(...theme.tone.border);
      doc.setLineWidth(0.16);
      doc.line(x + 3, rowY - 1.2, x + width - 3, rowY - 1.2);
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.caption);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text(row.labelText, x + 3, rowY + 2.8);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.bodySm);
    doc.setTextColor(...theme.tone.textPrimary);
    row.nameLines.forEach((line, lineIdx) => {
      doc.text(line, x + 3, rowY + 6.8 + lineIdx * 3.4);
    });

    if (row.detailLines.length > 0) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(theme.typography.caption);
      doc.setTextColor(...theme.tone.textSecondary);
      row.detailLines.forEach((line, lineIdx) => {
        doc.text(line, x + 3, rowY + row.detailsYOffset + lineIdx * 3.5);
      });
    }

    const proofX = x + width - 3 - PROOF_WIDTH;
    const proofY = rowY + Math.max(1.2, (row.height - PROOF_HEIGHT) / 2);
    drawSignatureProof(ctx, row.signature, proofX, proofY, palette);

    rowY += row.height;
  });
}

function fitCodeOnSingleLine(
  doc: PdfContext["doc"],
  code: string,
  maxWidth: number,
): { prefix: string | null; lines: string[]; fontSize: number } {
  const cleanCode = sanitize(code);
  const fullText = `Código: ${cleanCode}`;
  const sizes = [8.4, 8, 7.6, 7.2, 7];

  doc.setFont("helvetica", "bold");
  for (const size of sizes) {
    doc.setFontSize(size);
    if (doc.getTextWidth(fullText) <= maxWidth) {
      return { prefix: null, lines: [fullText], fontSize: size };
    }
  }

  for (const size of sizes) {
    doc.setFontSize(size);
    if (doc.getTextWidth(cleanCode) <= maxWidth) {
      return { prefix: "Código:", lines: [cleanCode], fontSize: size };
    }
  }

  doc.setFontSize(7);
  return {
    prefix: "Código:",
    lines: wrapTextToWidth(doc, cleanCode, maxWidth),
    fontSize: 7,
  };
}

function measureValidationPanelLayout(
  ctx: PdfContext,
  width: number,
  subtitle: string,
  code: string,
  hasSignatures: boolean,
  isDraft: boolean,
  hash?: string,
  url?: string,
): ValidationPanelLayout {
  const { doc } = ctx;

  if (isDraft) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const draftLines = (
      doc.splitTextToSize(
        DRAFT_CARD_TEXT,
        Math.max(24, width - VALIDATION_CARD_PAD * 2),
      ) as unknown[]
    ).map(String);
    const lastBaseline = 10.5 + Math.max(0, draftLines.length - 1) * 3.8;
    return {
      isDraft: true,
      draftLines,
      qrXOffset: VALIDATION_QR_X_OFFSET,
      qrYOffset: VALIDATION_QR_Y_OFFSET,
      rightColXOffset: VALIDATION_RIGHT_COL_X_OFFSET,
      subtitleLines: [],
      subtitleYOffset: 0,
      codePrefix: null,
      codePrefixYOffset: 0,
      codeLines: [],
      codeYOffset: 0,
      codeFontSize: 8,
      urlXOffset: VALIDATION_CARD_PAD,
      urlLines: [],
      urlYOffset: 0,
      hashXOffset: VALIDATION_CARD_PAD,
      hashLines: [],
      hashYOffset: 0,
      height: Math.max(24, lastBaseline + 5.5),
    };
  }

  const rightColXOffset = VALIDATION_RIGHT_COL_X_OFFSET;
  const rightColWidth = Math.max(
    28,
    width - rightColXOffset - VALIDATION_CARD_PAD,
  );
  const qrBottom = VALIDATION_QR_Y_OFFSET + VALIDATION_QR_SIZE;

  const subtitleYOffset = VALIDATION_QR_Y_OFFSET + 2.6;
  let subtitleLines: string[] = [];
  if (subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.6);
    subtitleLines = (
      doc.splitTextToSize(subtitle, rightColWidth) as unknown[]
    ).map(String);
  }

  const codeFit = fitCodeOnSingleLine(doc, code, rightColWidth);
  const codeBlockStart = subtitleLines.length
    ? subtitleYOffset + subtitleLines.length * 3.4 + 1.8
    : VALIDATION_QR_Y_OFFSET + 3;
  const codePrefixYOffset = codeBlockStart;
  const codeYOffset = codeFit.prefix ? codeBlockStart + 3.4 : codeBlockStart;
  const rightColBottom =
    codeYOffset + Math.max(0, codeFit.lines.length - 1) * 3.4;

  // Sem painel de assinaturas (cartão largura total): link vai ao lado do QR.
  // Com painel de assinaturas (cartão 41%): link vai abaixo do QR na largura total do cartão.
  const linkBelowQr = hasSignatures;
  const urlXOffset = linkBelowQr ? VALIDATION_CARD_PAD : rightColXOffset;
  const urlWidth = linkBelowQr
    ? Math.max(30, width - VALIDATION_CARD_PAD * 2)
    : rightColWidth;
  const urlYOffset = linkBelowQr
    ? Math.max(qrBottom + 4.2, rightColBottom + 3.4)
    : rightColBottom + 3.8;

  let urlLines: string[] = [];
  let lastBaseline = rightColBottom;
  let nextYOffset = urlYOffset;
  if (url) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    urlLines = wrapUrlToWidth(doc, url, urlWidth);
    lastBaseline = urlYOffset + Math.max(0, urlLines.length - 1) * 3.0;
    nextYOffset = lastBaseline + 3.2;
  }

  const hashXOffset = urlXOffset;
  const hashYOffset = nextYOffset;
  let hashLines: string[] = [];
  if (hash) {
    doc.setFont("courier", "normal");
    doc.setFontSize(7);
    hashLines = wrapTextToWidth(doc, `Hash: ${hash}`, urlWidth);
    lastBaseline = hashYOffset + Math.max(0, hashLines.length - 1) * 3.2;
  }

  const contentBottom = Math.max(qrBottom, lastBaseline);
  const height = Math.max(38, contentBottom + 7.5);

  return {
    isDraft: false,
    draftLines: [],
    qrXOffset: VALIDATION_QR_X_OFFSET,
    qrYOffset: VALIDATION_QR_Y_OFFSET,
    rightColXOffset,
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

function drawValidationPanel(
  ctx: PdfContext,
  x: number,
  y: number,
  width: number,
  height: number,
  layout: ValidationPanelLayout,
  qrDataUrl: string | null,
) {
  const { doc, theme } = ctx;

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.18);
  doc.rect(x, y, width, height, "S");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.caption);
  doc.setTextColor(...theme.tone.textMuted);
  doc.text("VERIFICAÇÃO DO DOCUMENTO", x + VALIDATION_CARD_PAD, y + 4.8);

  if (layout.isDraft) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...theme.tone.textSecondary);
    doc.text(layout.draftLines, x + VALIDATION_CARD_PAD, y + 10.5);
    return;
  }

  if (qrDataUrl) {
    const qrX = x + layout.qrXOffset;
    const qrY = y + layout.qrYOffset;
    doc.addImage(
      qrDataUrl,
      "PNG",
      qrX,
      qrY,
      VALIDATION_QR_SIZE,
      VALIDATION_QR_SIZE,
    );
    doc.setDrawColor(...theme.tone.border);
    doc.setLineWidth(0.16);
    doc.rect(
      qrX - 0.6,
      qrY - 0.6,
      VALIDATION_QR_SIZE + 1.2,
      VALIDATION_QR_SIZE + 1.2,
      "S",
    );
  }

  const rightX = x + layout.rightColXOffset;
  if (layout.subtitleLines.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.6);
    doc.setTextColor(...theme.tone.textSecondary);
    doc.text(layout.subtitleLines, rightX, y + layout.subtitleYOffset);
  }

  if (layout.codePrefix) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text(layout.codePrefix, rightX, y + layout.codePrefixYOffset);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(layout.codeFontSize);
  doc.setTextColor(...theme.tone.textPrimary);
  doc.text(layout.codeLines, rightX, y + layout.codeYOffset);

  if (layout.urlLines.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(15, 23, 42);
    doc.text(layout.urlLines, x + layout.urlXOffset, y + layout.urlYOffset);
  }

  if (layout.hashLines.length) {
    doc.setFont("courier", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text(layout.hashLines, x + layout.hashXOffset, y + layout.hashYOffset);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "Status: Documento final válido",
    x + VALIDATION_CARD_PAD,
    y + height - 3.2,
  );
}

function drawClosingSectionHeader(ctx: PdfContext, title: string) {
  const { doc, margin, contentWidth } = ctx;

  doc.setFillColor(31, 78, 121);
  doc.setDrawColor(31, 78, 121);
  doc.setLineWidth(0.18);
  doc.rect(margin, ctx.y, contentWidth, HEADER_BAR_HEIGHT, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(title.toUpperCase(), margin + 3.5, ctx.y + 6);
}

function takeFittingRows(
  rows: MeasuredSignatureRow[],
  maxBodyHeight: number,
): { chunk: MeasuredSignatureRow[]; rest: MeasuredSignatureRow[] } {
  const chunk: MeasuredSignatureRow[] = [];
  let used = PANEL_HEADING_OFFSET + PANEL_BOTTOM_PADDING;
  for (const row of rows) {
    if (chunk.length > 0 && used + row.height > maxBodyHeight) {
      break;
    }
    chunk.push(row);
    used += row.height;
  }
  return { chunk, rest: rows.slice(chunk.length) };
}

function drawContinuationSignaturePages(
  ctx: PdfContext,
  remainingSignatures: AuthoritySignature[],
  title: string,
  palette: ClosingPalette,
) {
  const { margin, contentWidth, theme } = ctx;
  const continuationRows = remainingSignatures.map((signature) =>
    measureSignatureRow(ctx, signature, contentWidth),
  );
  let pending = continuationRows;

  while (pending.length > 0) {
    startNewPage(ctx);
    const availableBody = Math.max(
      28,
      getRemainingHeight(ctx) - HEADER_ALLOWANCE,
    );
    const { chunk, rest } = takeFittingRows(pending, availableBody);
    const panelHeight = Math.max(24, measureSignaturePanelHeight(chunk));

    drawClosingSectionHeader(ctx, `${title} (continuação)`);
    drawSignaturePanel(
      ctx,
      margin,
      ctx.y + HEADER_ALLOWANCE,
      contentWidth,
      panelHeight,
      chunk,
      palette,
      "RESPONSABILIDADES E ASSINATURAS (CONT.)",
    );
    moveY(ctx, HEADER_ALLOWANCE + panelHeight + theme.spacing.sectionGap);
    pending = rest;
  }
}

function resolveFirstPageSignatureSplit(
  ctx: PdfContext,
  measuredFirst: MeasuredSignatureRow[],
  validationHeight: number,
): {
  firstRows: MeasuredSignatureRow[];
  remainingSignatures: AuthoritySignature[];
} {
  const allSignaturesBodyH = Math.max(
    measureSignaturePanelHeight(measuredFirst),
    validationHeight,
  );
  const topBound = Math.max(PDF_SAFE_TOP, ctx.pageTop ?? ctx.margin);
  const freshPageHeight = ctx.pageHeight - PDF_SAFE_BOTTOM - topBound;
  const remainingNow = getRemainingHeight(ctx);

  if (HEADER_ALLOWANCE + allSignaturesBodyH <= freshPageHeight) {
    if (
      HEADER_ALLOWANCE + allSignaturesBodyH > remainingNow &&
      ctx.y > topBound
    ) {
      startNewPage(ctx);
    }
    return { firstRows: measuredFirst, remainingSignatures: [] };
  }

  const firstRowHeight = measuredFirst[0]
    ? measureSignaturePanelHeight([measuredFirst[0]])
    : 0;
  const minFirstBodyH = Math.max(firstRowHeight, validationHeight);
  if (HEADER_ALLOWANCE + minFirstBodyH > remainingNow && ctx.y > topBound) {
    startNewPage(ctx);
  }
  const availableBody = Math.max(
    minFirstBodyH,
    getRemainingHeight(ctx) - HEADER_ALLOWANCE,
  );
  const { chunk, rest } = takeFittingRows(measuredFirst, availableBody);
  return {
    firstRows: chunk,
    remainingSignatures: rest.map((row) => row.signature),
  };
}

export async function drawGovernanceClosingBlock(
  ctx: PdfContext,
  options: GovernanceClosingBlockOptions,
) {
  const { margin, contentWidth, theme } = ctx;
  const palette: ClosingPalette = {
    accent: options.accentColor ?? theme.tone.brand,
    accentSoft: options.accentSoftColor ?? theme.tone.surfaceMuted,
  };
  const title = options.title || "Validação do documento";
  const subtitle = options.subtitle ?? DEFAULT_SUBTITLE;
  const isDraft = options.draft ?? Boolean(ctx.isDraft);
  const signatures = (options.signatures || []).filter(
    (signature) => signature.name || signature.role || signature.image,
  );
  const hasSignatures = signatures.length > 0;

  const qrDataUrl =
    !isDraft && options.url
      ? await QRCode.toDataURL(options.url, {
          margin: 0,
          width: 256,
          color: { dark: "#0f172a", light: "#ffffff" },
        })
      : null;

  const gap = 5;
  const validationW = hasSignatures
    ? Math.round(contentWidth * 0.41 * 10) / 10
    : contentWidth;
  const signatureW = hasSignatures ? contentWidth - validationW - gap : 0;

  const validationLayout = measureValidationPanelLayout(
    ctx,
    validationW,
    subtitle,
    options.code,
    hasSignatures,
    isDraft,
    isDraft ? undefined : options.hash,
    isDraft ? undefined : options.url,
  );

  const measuredFirst = hasSignatures
    ? signatures.map((sig) => measureSignatureRow(ctx, sig, signatureW))
    : [];
  const { firstRows, remainingSignatures } = resolveFirstPageSignatureSplit(
    ctx,
    measuredFirst,
    validationLayout.height,
  );

  const bodyHeight = Math.max(
    measureSignaturePanelHeight(firstRows),
    validationLayout.height,
  );

  drawClosingSectionHeader(ctx, title);

  const innerY = ctx.y + HEADER_ALLOWANCE;
  if (hasSignatures) {
    drawSignaturePanel(
      ctx,
      margin,
      innerY,
      signatureW,
      bodyHeight,
      firstRows,
      palette,
    );
  }

  const validationX = hasSignatures ? margin + signatureW + gap : margin;
  drawValidationPanel(
    ctx,
    validationX,
    innerY,
    validationW,
    bodyHeight,
    validationLayout,
    qrDataUrl,
  );

  moveY(ctx, HEADER_ALLOWANCE + bodyHeight + theme.spacing.sectionGap);

  if (remainingSignatures.length > 0) {
    drawContinuationSignaturePages(ctx, remainingSignatures, title, palette);
  }
}
