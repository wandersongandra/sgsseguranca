import * as QRCode from 'qrcode';
import {
  formatPtPdfDateTime,
  PT_PDF_CONSTANTS,
  PtPdfDocLike,
  PtPdfRgb,
  sanitizePtPdfText,
} from './pt-pdf-format';
import {
  getPtRemainingHeight,
  movePtY,
  PtPdfContext,
  startNewPtPage,
} from './pt-pdf-primitives';

export type PtAuthoritySignature = {
  label: string;
  name?: string;
  role?: string;
  date?: string;
  image?: string | null;
  signatureType?: string;
  signatureHash?: string | null;
  proofMode?:
    | 'signature'
    | 'operational_ack'
    | 'recorded'
    | 'lgpd_hidden'
    | 'unsigned';
};

type ClosingPalette = { accent: PtPdfRgb; accentSoft: PtPdfRgb };

type MeasuredSignatureRow = {
  signature: PtAuthoritySignature;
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
const DEFAULT_SUBTITLE = 'Confira este documento pelo QR Code ou pelo link.';
const DRAFT_CARD_TEXT =
  'Rascunho, sem validade como documento oficial. O QR Code de verificação é gerado na emissão oficial.';

function breakWordToFit(
  fits: (value: string) => boolean,
  word: string,
  lines: string[],
): string {
  let chunk = '';
  for (const ch of word) {
    if (chunk && !fits(chunk + ch)) {
      lines.push(chunk);
      chunk = ch;
    } else {
      chunk += ch;
    }
  }
  return chunk;
}

function wrapParagraphToWidth(
  fits: (value: string) => boolean,
  paragraph: string,
  lines: string[],
): void {
  let current = '';
  for (const word of paragraph.split(/(\s+)/)) {
    if (!word) continue;
    if (/^\s+$/.test(word)) {
      if (current) current += ' ';
      continue;
    }
    const candidate = current ? `${current}${word}` : word;
    if (fits(candidate)) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = fits(word) ? word : breakWordToFit(fits, word, lines);
  }
  if (current) lines.push(current);
}

function wrapTextToWidth(
  doc: PtPdfDocLike,
  text: string,
  maxWidth: number,
): string[] {
  const source = String(text ?? '');
  const fits = (value: string) => doc.getTextWidth(value) <= maxWidth;
  const lines: string[] = [];

  for (const paragraph of source.split('\n')) {
    wrapParagraphToWidth(fits, paragraph, lines);
  }
  return lines.length ? lines : [''];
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

function wrapUrlToWidth(
  doc: PtPdfDocLike,
  url: string,
  maxWidth: number,
): string[] {
  const source = String(url ?? '').trim();
  if (!source) return [''];
  const fits = (value: string) => doc.getTextWidth(value) <= maxWidth;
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
  return lines.length ? lines : [''];
}

function normalizeForComparison(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isLgpdErasedName(name?: string | null): boolean {
  const normalized = normalizeForComparison(name);
  return (
    normalized.includes('titular excluido (lgpd)') ||
    normalized.includes('[lgpd')
  );
}

function formatSignatureDate(raw?: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const brMatch = trimmed.match(
    /^(\d{2}\/\d{2}\/\d{4})(?:,?\s+(\d{1,2}:\d{2})(?::\d{2})?)?$/,
  );
  if (brMatch) {
    return brMatch[2] ? `${brMatch[1]} ${brMatch[2]}` : brMatch[1]!;
  }
  return formatPtPdfDateTime(trimmed);
}

function buildSignatureDetailsText(signature: PtAuthoritySignature): string {
  const labelKey = normalizeForComparison(signature.label);
  const rawRole = signature.role ? sanitizePtPdfText(signature.role) : '';
  const roleKey = normalizeForComparison(rawRole);
  const effectiveRole =
    rawRole && rawRole !== '-' && roleKey !== labelKey ? rawRole : '';
  const formattedDate = formatSignatureDate(signature.date);
  return [effectiveRole, formattedDate]
    .filter((value) => value && value !== '-')
    .join(' · ');
}

function measureSignatureRow(
  ctx: PtPdfContext,
  signature: PtAuthoritySignature,
  panelWidth: number,
): MeasuredSignatureRow {
  const { doc } = ctx;
  const textColWidth = Math.max(24, panelWidth - PROOF_WIDTH - 9);
  const labelText = sanitizePtPdfText(signature.label).toUpperCase();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.bodySm);
  const nameLines = doc
    .splitTextToSize(sanitizePtPdfText(signature.name), textColWidth)
    .map(String);
  const safeNameLines = nameLines.length > 0 ? nameLines : ['-'];

  const detailsText = buildSignatureDetailsText(signature);
  let detailLines: string[] = [];
  if (detailsText) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
    detailLines = doc.splitTextToSize(detailsText, textColWidth).map(String);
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

function inferImageFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  const lower = dataUrl.slice(0, 40).toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'JPEG';
  if (lower.includes('webp')) return 'WEBP';
  return 'PNG';
}

function isHmacSignature(signature: PtAuthoritySignature): boolean {
  if (signature.signatureType === 'hmac') return true;
  if (
    signature.image &&
    !signature.image.startsWith('data:image') &&
    /^[a-f0-9]{64}$/i.test(signature.image)
  ) {
    return true;
  }
  return false;
}

function drawProofText(
  doc: PtPdfDocLike,
  text: string,
  x: number,
  y: number,
  color: PtPdfRgb,
  bold: boolean,
): void {
  doc.setFont('helvetica', bold ? 'bold' : 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...color);
  doc.text(text, x, y, { align: 'center' });
}

function drawSignatureImageProof(
  doc: PtPdfDocLike,
  image: string,
  proofX: number,
  proofY: number,
): boolean {
  try {
    let drawW = PROOF_WIDTH;
    let drawH = PROOF_HEIGHT;
    try {
      const props = doc.getImageProperties(image);
      const ratio = Math.min(
        PROOF_WIDTH / Math.max(1, props.width),
        PROOF_HEIGHT / Math.max(1, props.height),
      );
      drawW = props.width * ratio;
      drawH = props.height * ratio;
    } catch {
      // mantem medidas padrao da caixa de prova quando a imagem nao informa dimensoes
    }
    doc.addImage(
      image,
      inferImageFormat(image),
      proofX + (PROOF_WIDTH - drawW) / 2,
      proofY + (PROOF_HEIGHT - drawH) / 2,
      drawW,
      drawH,
    );
    return true;
  } catch {
    return false;
  }
}

function drawHmacProof(
  doc: PtPdfDocLike,
  signature: PtAuthoritySignature,
  proofX: number,
  proofY: number,
  centerX: number,
  palette: ClosingPalette,
): void {
  const rawHash = signature.signatureHash || signature.image || '';
  const preview = rawHash.trim()
    ? rawHash.trim().slice(0, 8).toUpperCase()
    : '--------';
  doc.setDrawColor(...palette.accent);
  doc.setLineWidth(0.2);
  doc.rect(proofX, proofY, PROOF_WIDTH, PROOF_HEIGHT, 'S');
  drawProofText(doc, 'PIN CONFIRMADO', centerX, proofY + 3.9, palette.accent, true);
  doc.setFont('courier', 'normal');
  doc.setFontSize(7);
  doc.text(preview, centerX, proofY + 7.9, { align: 'center' });
}

function drawSignatureProof(
  ctx: PtPdfContext,
  signature: PtAuthoritySignature,
  proofX: number,
  proofY: number,
  palette: ClosingPalette,
): void {
  const { doc } = ctx;
  const centerX = proofX + PROOF_WIDTH / 2;
  const centerY = proofY + PROOF_HEIGHT / 2;

  if (isHmacSignature(signature)) {
    drawHmacProof(doc, signature, proofX, proofY, centerX, palette);
    return;
  }

  if (
    signature.image?.startsWith('data:image') &&
    drawSignatureImageProof(doc, signature.image, proofX, proofY)
  ) {
    return;
  }

  const sigType = String(signature.signatureType || '').trim().toLowerCase();
  if (
    signature.proofMode === 'operational_ack' ||
    sigType === 'acknowledgement' ||
    sigType === 'simple'
  ) {
    drawProofText(doc, 'Aceite eletrônico', centerX, centerY + 1, palette.accent, true);
    return;
  }

  if (signature.proofMode === 'recorded') {
    drawProofText(
      doc,
      'Registrado no SGS',
      centerX,
      centerY + 1,
      PT_PDF_CONSTANTS.tone.textMuted,
      false,
    );
    return;
  }

  if (signature.proofMode === 'lgpd_hidden' || isLgpdErasedName(signature.name)) {
    drawProofText(
      doc,
      'Assinatura registrada',
      centerX,
      centerY + 1,
      PT_PDF_CONSTANTS.tone.textMuted,
      false,
    );
    return;
  }

  doc.setDrawColor(...PT_PDF_CONSTANTS.tone.borderStrong);
  doc.setLineWidth(0.2);
  doc.line(proofX, proofY + 6, proofX + PROOF_WIDTH, proofY + 6);
  drawProofText(
    doc,
    'assinatura',
    centerX,
    proofY + 9,
    PT_PDF_CONSTANTS.tone.textMuted,
    false,
  );
}

function drawSignaturePanel(
  ctx: PtPdfContext,
  x: number,
  y: number,
  width: number,
  height: number,
  rows: MeasuredSignatureRow[],
  palette: ClosingPalette,
  heading = 'RESPONSABILIDADES E ASSINATURAS',
): void {
  const { doc } = ctx;
  doc.setDrawColor(...PT_PDF_CONSTANTS.tone.border);
  doc.setLineWidth(0.2);
  doc.rect(x, y, width, height, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
  doc.text(heading, x + 3, y + 4.8);

  let rowY = y + PANEL_HEADING_OFFSET;
  rows.forEach((row, index) => {
    if (index > 0) {
      doc.setDrawColor(...PT_PDF_CONSTANTS.tone.border);
      doc.setLineWidth(0.16);
      doc.line(x + 3, rowY - 1.2, x + width - 3, rowY - 1.2);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
    doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
    doc.text(row.labelText, x + 3, rowY + 2.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(PT_PDF_CONSTANTS.typography.bodySm);
    doc.setTextColor(...PT_PDF_CONSTANTS.tone.textPrimary);
    row.nameLines.forEach((line, lineIdx) => {
      doc.text(line, x + 3, rowY + 6.8 + lineIdx * 3.4);
    });

    if (row.detailLines.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
      doc.setTextColor(...PT_PDF_CONSTANTS.tone.textSecondary);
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
  doc: PtPdfDocLike,
  code: string,
  maxWidth: number,
): { prefix: string | null; lines: string[]; fontSize: number } {
  const cleanCode = sanitizePtPdfText(code);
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

function measureValidationPanelLayout(
  ctx: PtPdfContext,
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
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const draftLines = doc
      .splitTextToSize(
        DRAFT_CARD_TEXT,
        Math.max(24, width - VALIDATION_CARD_PAD * 2),
      )
      .map(String);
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

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  const subtitleLines = subtitle
    ? doc.splitTextToSize(subtitle, rightColWidth).map(String)
    : [];

  const codeFit = fitCodeOnSingleLine(doc, code, rightColWidth);
  const codeBlockStart = subtitleLines.length
    ? subtitleYOffset + subtitleLines.length * 3.4 + 1.8
    : VALIDATION_QR_Y_OFFSET + 3;
  const codeYOffset = codeFit.prefix ? codeBlockStart + 3.4 : codeBlockStart;
  const rightColBottom =
    codeYOffset + Math.max(0, codeFit.lines.length - 1) * 3.4;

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
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    urlLines = wrapUrlToWidth(doc, url, urlWidth);
    lastBaseline = urlYOffset + Math.max(0, urlLines.length - 1) * 3.0;
    nextYOffset = lastBaseline + 3.2;
  }

  let hashLines: string[] = [];
  if (hash) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7);
    hashLines = wrapTextToWidth(doc, `Hash: ${hash}`, urlWidth);
    lastBaseline = nextYOffset + Math.max(0, hashLines.length - 1) * 3.2;
  }

  return {
    isDraft: false,
    draftLines: [],
    qrXOffset: VALIDATION_QR_X_OFFSET,
    qrYOffset: VALIDATION_QR_Y_OFFSET,
    rightColXOffset,
    subtitleLines,
    subtitleYOffset,
    codePrefix: codeFit.prefix,
    codePrefixYOffset: codeBlockStart,
    codeLines: codeFit.lines,
    codeYOffset,
    codeFontSize: codeFit.fontSize,
    urlXOffset,
    urlLines,
    urlYOffset,
    hashXOffset: urlXOffset,
    hashLines,
    hashYOffset: nextYOffset,
    height: Math.max(38, Math.max(qrBottom, lastBaseline) + 7.5),
  };
}

function drawValidationPanel(
  ctx: PtPdfContext,
  x: number,
  y: number,
  width: number,
  height: number,
  layout: ValidationPanelLayout,
  qrDataUrl: string | null,
): void {
  const { doc } = ctx;
  doc.setDrawColor(...PT_PDF_CONSTANTS.tone.gridBorder);
  doc.setLineWidth(PT_PDF_CONSTANTS.gridLineWidth);
  doc.rect(x, y, width, height, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(PT_PDF_CONSTANTS.typography.caption);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
  doc.text('VERIFICAÇÃO DO DOCUMENTO', x + VALIDATION_CARD_PAD, y + 4.8);

  if (layout.isDraft) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...PT_PDF_CONSTANTS.tone.textSecondary);
    doc.text(layout.draftLines, x + VALIDATION_CARD_PAD, y + 10.5);
    return;
  }

  if (qrDataUrl) {
    const qrX = x + layout.qrXOffset;
    const qrY = y + layout.qrYOffset;
    doc.addImage(
      qrDataUrl,
      'PNG',
      qrX,
      qrY,
      VALIDATION_QR_SIZE,
      VALIDATION_QR_SIZE,
    );
    doc.setDrawColor(...PT_PDF_CONSTANTS.tone.border);
    doc.setLineWidth(0.16);
    doc.rect(
      qrX - 0.6,
      qrY - 0.6,
      VALIDATION_QR_SIZE + 1.2,
      VALIDATION_QR_SIZE + 1.2,
      'S',
    );
  }

  const rightX = x + layout.rightColXOffset;
  if (layout.subtitleLines.length) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(...PT_PDF_CONSTANTS.tone.textSecondary);
    doc.text(layout.subtitleLines, rightX, y + layout.subtitleYOffset);
  }
  if (layout.codePrefix) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
    doc.text(layout.codePrefix, rightX, y + layout.codePrefixYOffset);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(layout.codeFontSize);
  doc.setTextColor(...PT_PDF_CONSTANTS.tone.textPrimary);
  doc.text(layout.codeLines, rightX, y + layout.codeYOffset);

  if (layout.urlLines.length) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(15, 23, 42);
    doc.text(layout.urlLines, x + layout.urlXOffset, y + layout.urlYOffset);
  }
  if (layout.hashLines.length) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...PT_PDF_CONSTANTS.tone.textMuted);
    doc.text(layout.hashLines, x + layout.hashXOffset, y + layout.hashYOffset);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(15, 23, 42);
  doc.text(
    'Status: Documento final válido',
    x + VALIDATION_CARD_PAD,
    y + height - 3.2,
  );
}

function drawClosingSectionHeader(ctx: PtPdfContext, title: string): void {
  const { doc, margin, contentWidth } = ctx;
  doc.setFillColor(...PT_PDF_CONSTANTS.tone.brand);
  doc.setDrawColor(...PT_PDF_CONSTANTS.tone.brand);
  doc.setLineWidth(PT_PDF_CONSTANTS.gridLineWidth);
  doc.rect(margin, ctx.y, contentWidth, HEADER_BAR_HEIGHT, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(title.toUpperCase(), margin + 3.5, ctx.y + 6);
}

function takeFittingSignatureRows(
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

function resolveFirstPageSignatureSplit(
  ctx: PtPdfContext,
  measuredFirst: MeasuredSignatureRow[],
  validationHeight: number,
): {
  firstRows: MeasuredSignatureRow[];
  remainingSignatures: PtAuthoritySignature[];
} {
  const allSignaturesBodyH = Math.max(
    measureSignaturePanelHeight(measuredFirst),
    validationHeight,
  );
  const topBound = Math.max(PT_PDF_CONSTANTS.safeTop, ctx.pageTop);
  const freshPageHeight =
    ctx.pageHeight - PT_PDF_CONSTANTS.safeBottom - topBound;
  const remainingNow = getPtRemainingHeight(ctx);

  if (HEADER_ALLOWANCE + allSignaturesBodyH <= freshPageHeight) {
    if (
      HEADER_ALLOWANCE + allSignaturesBodyH > remainingNow &&
      ctx.y > topBound
    ) {
      startNewPtPage(ctx);
    }
    return { firstRows: measuredFirst, remainingSignatures: [] };
  }

  const firstRowHeight = measuredFirst[0]
    ? measureSignaturePanelHeight([measuredFirst[0]])
    : 0;
  const minFirstBodyH = Math.max(firstRowHeight, validationHeight);
  if (HEADER_ALLOWANCE + minFirstBodyH > remainingNow && ctx.y > topBound) {
    startNewPtPage(ctx);
  }

  const availableBody = Math.max(
    minFirstBodyH,
    getPtRemainingHeight(ctx) - HEADER_ALLOWANCE,
  );
  const { chunk, rest } = takeFittingSignatureRows(measuredFirst, availableBody);
  return {
    firstRows: chunk,
    remainingSignatures: rest.map((row) => row.signature),
  };
}

function drawContinuationSignaturePages(
  ctx: PtPdfContext,
  remainingSignatures: PtAuthoritySignature[],
  title: string,
  palette: ClosingPalette,
): void {
  const { margin, contentWidth } = ctx;
  let pending = remainingSignatures.map((signature) =>
    measureSignatureRow(ctx, signature, contentWidth),
  );

  while (pending.length > 0) {
    startNewPtPage(ctx);
    const availableBody = Math.max(
      28,
      getPtRemainingHeight(ctx) - HEADER_ALLOWANCE,
    );
    const { chunk, rest } = takeFittingSignatureRows(pending, availableBody);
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
      'RESPONSABILIDADES E ASSINATURAS (CONT.)',
    );
    movePtY(ctx, HEADER_ALLOWANCE + panelHeight + PT_PDF_CONSTANTS.sectionGap);
    pending = rest;
  }
}

async function buildValidationQrDataUrl(
  isDraft: boolean,
  url: string,
): Promise<string | null> {
  if (isDraft || !url) {
    return null;
  }
  return QRCode.toDataURL(url, {
    margin: 0,
    width: 256,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
}

export async function drawPtGovernanceClosingBlock(
  ctx: PtPdfContext,
  options: {
    code: string;
    url: string;
    hash?: string;
    title?: string;
    subtitle?: string;
    signatures?: PtAuthoritySignature[];
    draft?: boolean;
  },
): Promise<void> {
  const { margin, contentWidth } = ctx;
  const palette: ClosingPalette = {
    accent: PT_PDF_CONSTANTS.tone.brand,
    accentSoft: PT_PDF_CONSTANTS.tone.surfaceMuted,
  };
  const title = options.title || 'Validação do documento';
  const subtitle = options.subtitle ?? DEFAULT_SUBTITLE;
  const isDraft = options.draft ?? Boolean(ctx.isDraft);
  const signatures = (options.signatures || []).filter(
    (signature) => signature.name || signature.role || signature.image,
  );
  const hasSignatures = signatures.length > 0;
  const qrDataUrl = await buildValidationQrDataUrl(isDraft, options.url);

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

  movePtY(ctx, HEADER_ALLOWANCE + bodyHeight + PT_PDF_CONSTANTS.sectionGap);

  if (remainingSignatures.length > 0) {
    drawContinuationSignaturePages(ctx, remainingSignatures, title, palette);
  }
}
