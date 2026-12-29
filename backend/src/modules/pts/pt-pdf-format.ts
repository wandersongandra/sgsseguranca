export type PtPdfRgb = [number, number, number];

export interface PtPdfDocLike {
  internal: {
    pageSize: {
      getWidth(): number;
      getHeight(): number;
    };
  };
  addPage(): unknown;
  setPage(page: number): unknown;
  getNumberOfPages(): number;
  setFillColor(r: number, g: number, b: number): unknown;
  setDrawColor(r: number, g: number, b: number): unknown;
  setTextColor(r: number, g: number, b: number): unknown;
  setLineWidth(width: number): unknown;
  setFont(fontName: string, fontStyle?: string): unknown;
  setFontSize(size: number): unknown;
  rect(x: number, y: number, w: number, h: number, style?: string): unknown;
  line(x1: number, y1: number, x2: number, y2: number): unknown;
  text(
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ): unknown;
  splitTextToSize(
    text: string | string[],
    maxWidth: number,
    options?: unknown,
  ): string[];
  getTextWidth(text: string): number;
  getImageProperties(imageData: string): {
    width: number;
    height: number;
    fileType?: string;
  };
  addImage(
    imageData: string,
    format: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ): unknown;
  setGState?(state: unknown): unknown;
  GState?: new (opts: { opacity: number }) => unknown;
}

export const PT_PDF_CONSTANTS = {
  pageMargin: 15,
  safeTop: 22,
  safeBottom: 24,
  headerBottomY: 26,
  titleBarHeight: 8.8,
  sectionGap: 5,
  blockGap: 4.5,
  radius: 1.4,
  gridLineWidth: 0.18,
  typography: {
    headingLg: 15,
    headingMd: 11.2,
    headingSm: 9.2,
    body: 9.4,
    bodySm: 8.4,
    caption: 7.1,
  },
  tone: {
    pageBg: [255, 255, 255] as PtPdfRgb,
    surface: [255, 255, 255] as PtPdfRgb,
    surfaceMuted: [247, 249, 252] as PtPdfRgb,
    border: [214, 220, 228] as PtPdfRgb,
    borderStrong: [148, 163, 184] as PtPdfRgb,
    gridBorder: [203, 213, 225] as PtPdfRgb,
    textPrimary: [15, 23, 42] as PtPdfRgb,
    textSecondary: [51, 65, 85] as PtPdfRgb,
    textMuted: [100, 116, 139] as PtPdfRgb,
    brand: [31, 78, 121] as PtPdfRgb,
    brandStrong: [16, 32, 51] as PtPdfRgb,
    brandOn: [255, 255, 255] as PtPdfRgb,
    headerMeta: [226, 232, 240] as PtPdfRgb,
    success: [22, 101, 52] as PtPdfRgb,
    warning: [180, 83, 9] as PtPdfRgb,
    danger: [185, 28, 28] as PtPdfRgb,
    info: [31, 78, 121] as PtPdfRgb,
  },
} as const;

const WINANSI_EXTRA_CODEPOINTS = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

const EXPLICIT_GLYPH_MAP: Record<string, string> = Object.fromEntries(
  (
    [
      [0x2265, '>='],
      [0x2264, '<='],
      [0x2192, '->'],
      [0x2190, '<-'],
      [0x2713, 'OK'],
      [0x2714, 'OK'],
      [0x2717, 'X'],
      [0x2718, 'X'],
      [0x2080, '0'],
      [0x2081, '1'],
      [0x2082, '2'],
      [0x2083, '3'],
      [0x2084, '4'],
      [0x2085, '5'],
      [0x2086, '6'],
      [0x2087, '7'],
      [0x2088, '8'],
      [0x2089, '9'],
      [0x2018, "'"],
      [0x2019, "'"],
      [0x201a, "'"],
      [0x201b, "'"],
      [0x201c, '"'],
      [0x201d, '"'],
      [0x201e, '"'],
      [0x201f, '"'],
      [0x2013, '-'],
      [0x2014, '-'],
      [0x2212, '-'],
      [0x2026, '...'],
      [0x2022, '-'],
      [0x00a0, ' '],
    ] as const
  ).map(([cp, replacement]) => [String.fromCodePoint(cp), replacement]),
);

function isNativeWinAnsiCodePoint(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return true;
  if (cp >= 0x20 && cp <= 0x7e) return true;
  if (cp >= 0xa0 && cp <= 0xff) return true;
  return WINANSI_EXTRA_CODEPOINTS.has(cp);
}

/**
 * Converte texto para WinAnsi no momento da escrita no jsPDF sem mutar os
 * dados de origem.
 */
export function normalizePtWinAnsiText(input: string): string {
  const cleaned = input
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\u200B-\u200D\uFEFF\uFE0E\uFE0F]/g, '');

  let out = '';
  for (const ch of cleaned) {
    const mapped = EXPLICIT_GLYPH_MAP[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const cp = ch.codePointAt(0);
    if (cp !== undefined && isNativeWinAnsiCodePoint(cp)) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out;
}

const WINANSI_WRAPPED = Symbol('ptWinAnsiFallbackWrapped');

export function applyPtWinAnsiFallbackToDoc<T extends PtPdfDocLike>(
  doc: T,
): T {
  const target = doc as T & { [WINANSI_WRAPPED]?: boolean };
  if (target[WINANSI_WRAPPED]) {
    return doc;
  }
  target[WINANSI_WRAPPED] = true;

  const originalText = doc.text.bind(doc) as (
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => unknown;
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const normalized = Array.isArray(text)
      ? text.map((line) => normalizePtWinAnsiText(String(line)))
      : normalizePtWinAnsiText(String(text));
    return originalText(normalized, x, y, options, transform);
  }) as T['text'];

  const originalSplit = doc.splitTextToSize.bind(doc) as (
    text: string | string[],
    maxLen: number,
    options?: unknown,
  ) => string[];
  doc.splitTextToSize = ((
    text: string | string[],
    maxLen: number,
    options?: unknown,
  ) => {
    const normalized = Array.isArray(text)
      ? text.map((line) => normalizePtWinAnsiText(String(line)))
      : normalizePtWinAnsiText(String(text));
    return originalSplit(normalized, maxLen, options);
  }) as T['splitTextToSize'];

  return doc;
}

export function sanitizePtPdfText(
  value?: string | number | boolean | null,
): string {
  if (value === undefined || value === null || value === '') return '-';

  const subscriptDigits: Record<string, string> = {
    '₀': '0',
    '₁': '1',
    '₂': '2',
    '₃': '3',
    '₄': '4',
    '₅': '5',
    '₆': '6',
    '₇': '7',
    '₈': '8',
    '₉': '9',
  };

  const normalized = String(value)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (char) => subscriptDigits[char] || char)
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/•/g, '-');

  const collapsed = normalized
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .trim();

  return collapsed || '-';
}

function parsePtPdfDate(value: string | Date): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const raw = String(value).trim();
  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch;
    return new Date(Number(year), Number(month) - 1, Number(day));
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatPtPdfDate(value?: string | Date | null): string {
  if (!value) return '-';
  if (typeof value === 'string') {
    const raw = value.trim();
    const dateOnlyMatch = raw.match(
      /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z)?$/,
    );
    if (dateOnlyMatch) {
      const [, year, month, day] = dateOnlyMatch;
      return `${day}/${month}/${year}`;
    }
  }
  const date = parsePtPdfDate(value);
  if (!date) return typeof value === 'string' ? value : '-';
  return date.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

export function formatPtPdfDateTime(value?: string | Date | null): string {
  if (!value) return '-';
  if (typeof value === 'string') {
    const raw = value.trim();
    const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const [, year, month, day] = dateOnlyMatch;
      return `${day}/${month}/${year} 00:00`;
    }
  }
  const date = parsePtPdfDate(value);
  if (!date) return typeof value === 'string' ? value : '-';
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('day')}/${get('month')}/${get('year')} ${hour}:${get('minute')}`;
}

export function slugifyPtPdfSegment(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
}

export function buildPtPdfFilename(
  title: string,
  date?: string | Date | null,
): string {
  const safeTitle = slugifyPtPdfSegment(title || 'PT').slice(0, 44) || 'PT';
  const safeDate = formatPtPdfDate(date).replace(/\//g, '-');
  return `PT_${safeTitle}_${safeDate}.pdf`;
}

const UUID_VALUE_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_HEX_ID_PATTERN = /^[0-9a-f]{24,32}$/i;
const PREFIX_ID_PATTERN =
  /^(?:emp|company|comp|org|tenant|site|obra|unit|usr|user|resp|id)[-_]?\d+$/i;

export function isPtPdfIdShapedValue(value?: string | null): boolean {
  const normalized = String(value ?? '').trim();
  if (!normalized) return false;
  return (
    UUID_VALUE_PATTERN.test(normalized) ||
    COMPACT_HEX_ID_PATTERN.test(normalized) ||
    PREFIX_ID_PATTERN.test(normalized)
  );
}

export function resolvePtPdfSafeDisplayName(
  value?: string | null,
  fallback = '-',
): string {
  const normalized = String(value ?? '').trim();
  if (!normalized || isPtPdfIdShapedValue(normalized)) return fallback;
  return normalized;
}

export function resolvePtCompanyNameWithoutCnpj(
  razaoSocial?: string | null,
  cnpj?: string | null,
): string {
  const name = String(razaoSocial || '').trim();
  if (!name || isPtPdfIdShapedValue(name)) return '';
  const digits = String(cnpj || '').replace(/\D/g, '');
  const suffix = /\s*[·\-–|,]?\s*CNPJ\s*:?\s*([\d.\-/\s]+)\s*$/i.exec(name);
  if (!suffix) return name;
  const suffixDigits = (suffix[1] ?? '').replace(/\D/g, '');
  if (digits && suffixDigits && suffixDigits !== digits) return name;
  const stripped = name.slice(0, suffix.index).trim();
  const resolved = stripped || name;
  return isPtPdfIdShapedValue(resolved) ? '' : resolved;
}

export function extractPtCompanyCnpj(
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

const RESIDUAL_RISK_LABELS: Record<string, string> = {
  low: 'Baixo',
  baixo: 'Baixo',
  medium: 'Médio',
  medio: 'Médio',
  high: 'Alto',
  alto: 'Alto',
  critical: 'Crítico',
  critico: 'Crítico',
  aceitavel: 'Aceitável',
  atencao: 'Atenção',
  substancial: 'Substancial',
};

export function formatPtResidualRiskLabel(
  value?: string | number | null,
  fallback = '-',
): string {
  if (value === undefined || value === null || value === '') return fallback;
  const raw = String(value).trim();
  if (!raw) return fallback;
  const key = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return RESIDUAL_RISK_LABELS[key] ?? sanitizePtPdfText(raw);
}

const SIGNATURE_TYPE_LABELS: Record<string, string> = {
  hmac: 'Assinatura eletrônica por PIN',
  drawn: 'Assinatura desenhada',
  draw: 'Assinatura desenhada',
  upload: 'Assinatura anexada',
  acknowledgement: 'Aceite eletrônico',
  simple: 'Aceite eletrônico',
  facial: 'Registro facial',
  digital: 'Assinatura eletrônica',
  cpf_pin: 'Assinatura eletrônica',
};

export function resolvePtSignatureTypeLabel(type?: string | null): string {
  const key = String(type || '')
    .trim()
    .toLowerCase();
  return SIGNATURE_TYPE_LABELS[key] ?? 'Assinatura eletrônica';
}

export function resolvePtSignatureSignerName(signature: {
  user?: { nome?: string | null } | null;
}): string {
  return sanitizePtPdfText(signature.user?.nome || 'Signatário');
}

export function resolvePtSignatureSignerRole(signature: {
  user?: { funcao?: string | null } | null;
}): string {
  const role = String(signature.user?.funcao || '').trim();
  return role ? sanitizePtPdfText(role) : '';
}
