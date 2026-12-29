import type { PdfDoc } from "./types";

// Windows-1252 (WinAnsi) codepoints in the 0x80..0x9F range
const WINANSI_EXTRA_CODEPOINTS = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

const EXPLICIT_GLYPH_MAP: Record<string, string> = Object.fromEntries(
  (
    [
      [0x2265, ">="],
      [0x2264, "<="],
      [0x2192, "->"],
      [0x2190, "<-"],
      [0x2713, "OK"],
      [0x2714, "OK"],
      [0x2717, "X"],
      [0x2718, "X"],
      [0x2080, "0"],
      [0x2081, "1"],
      [0x2082, "2"],
      [0x2083, "3"],
      [0x2084, "4"],
      [0x2085, "5"],
      [0x2086, "6"],
      [0x2087, "7"],
      [0x2088, "8"],
      [0x2089, "9"],
      [0x2018, "'"],
      [0x2019, "'"],
      [0x201a, "'"],
      [0x201b, "'"],
      [0x201c, '"'],
      [0x201d, '"'],
      [0x201e, '"'],
      [0x201f, '"'],
      [0x2013, "-"],
      [0x2014, "-"],
      [0x2212, "-"],
      [0x2026, "..."],
      [0x2022, "-"],
      [0x00a0, " "],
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
 * Converte texto para o conjunto WinAnsi (Helvetica/jsPDF) exclusivamente em
 * tempo de renderização, conforme Seção 6 de docs/pdf-design-standard.md:
 * - Aplica o mapa explícito de símbolos técnicos/operacionais;
 * - Preserva caracteres nativos WinAnsi (incluindo acentuação pt-BR);
 * - Substitui qualquer caractere visível fora de WinAnsi (incl. emojis) por "?",
 *   sem jamais descartar caracteres silenciosamente;
 * - Nunca muta o valor de origem.
 */
export function normalizeWinAnsiText(input: string): string {
  const cleaned = input
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[\u200B-\u200D\uFEFF\uFE0E\uFE0F]/g, "");

  let out = "";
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
      out += "?";
    }
  }
  return out;
}

const WINANSI_WRAPPED = Symbol("winAnsiFallbackWrapped");

/**
 * Envolve doc.text e doc.splitTextToSize em tempo de desenho para garantir que
 * nenhuma string fora de WinAnsi seja corrompida ou descartada pelo jsPDF.
 */
export function applyWinAnsiFallbackToDoc(doc: PdfDoc): PdfDoc {
  const target = doc as PdfDoc & { [WINANSI_WRAPPED]?: boolean };
  if (target[WINANSI_WRAPPED]) {
    return doc;
  }
  target[WINANSI_WRAPPED] = true;

  const originalText = doc.text.bind(doc);
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const normalized = Array.isArray(text)
      ? text.map((line) => normalizeWinAnsiText(String(line)))
      : normalizeWinAnsiText(String(text));
    return (originalText as (...args: unknown[]) => PdfDoc)(
      normalized,
      x,
      y,
      options,
      transform,
    );
  }) as PdfDoc["text"];

  const originalSplit = doc.splitTextToSize.bind(doc);
  doc.splitTextToSize = ((
    text: string | string[],
    maxLen: number,
    options?: unknown,
  ) => {
    // O jsPDF-AutoTable pode passar um array de linhas; normaliza cada linha e
    // preserva o tipo de entrada aceito pelo método original.
    const normalized = Array.isArray(text)
      ? text.map((line) => normalizeWinAnsiText(String(line)))
      : normalizeWinAnsiText(String(text));
    return (originalSplit as (...args: unknown[]) => string[])(
      normalized,
      maxLen,
      options,
    );
  }) as PdfDoc["splitTextToSize"];

  return doc;
}

function parseDocumentDate(value: string): Date | null {
  const dateOnlyMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch;
    return new Date(Number(year), Number(month) - 1, Number(day));
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

export function sanitize(value?: string | number | boolean | null): string {
  if (value === undefined || value === null || value === "") return "-";

  const subscriptDigits: Record<string, string> = {
    "₀": "0",
    "₁": "1",
    "₂": "2",
    "₃": "3",
    "₄": "4",
    "₅": "5",
    "₆": "6",
    "₇": "7",
    "₈": "8",
    "₉": "9",
  };

  const normalized = String(value)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (char) => subscriptDigits[char] || char)
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/…/g, "...")
    .replace(/•/g, "-");

  const collapsed = normalized
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trimEnd())
    .join("\n")
    .trim();

  return collapsed || "-";
}

export function formatDate(value?: string | null): string {
  if (!value) return "-";
  const raw = String(value).trim();
  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z)?$/);
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch;
    return `${day}/${month}/${year}`;
  }
  const date = parseDocumentDate(raw);
  if (!date) return String(value);
  return date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function formatDateTime(value?: string | null): string {
  if (!value) return "-";
  const raw = String(value).trim();
  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch;
    return `${day}/${month}/${year} 00:00`;
  }
  const date = parseDocumentDate(raw);
  if (!date) return String(value);
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("day")}/${get("month")}/${get("year")} ${hour}:${get("minute")}`;
}

export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toUpperCase();
}

export function buildDocumentCode(
  prefix: string,
  reference?: string | number | null,
  dateValue?: string | Date | null,
): string {
  const candidateDate = dateValue ? new Date(dateValue) : new Date();
  const year = Number.isNaN(candidateDate.getTime())
    ? new Date().getFullYear()
    : candidateDate.getFullYear();
  const ref = sanitize(reference).replace(/[^a-zA-Z0-9]/g, "").slice(-8).toUpperCase();
  return `${prefix}-${year}-${ref || `${Date.now()}`.slice(-6)}`;
}

export function buildValidationUrl(
  code: string,
  token?: string | null,
): string {
  if (typeof window !== "undefined") {
    const url = new URL(
      `/validar/${encodeURIComponent(code)}`,
      window.location.origin,
    );
    if (token?.trim()) {
      url.searchParams.set("token", token.trim());
    }
    return url.toString();
  }

  const envUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim();

  if (!envUrl) {
    throw new Error(
      "NEXT_PUBLIC_APP_URL é obrigatória fora do navegador para gerar URLs absolutas de validação.",
    );
  }

  let origin: string;
  try {
    origin = new URL(envUrl).origin;
  } catch {
    throw new Error(
      "NEXT_PUBLIC_APP_URL deve ser uma URL absoluta válida para gerar URLs de validação.",
    );
  }

  const validationUrl = new URL(
    `/validar/${encodeURIComponent(code)}`,
    origin,
  );
  if (token?.trim()) {
    validationUrl.searchParams.set("token", token.trim());
  }
  return validationUrl.toString();
}

export function buildPdfFilename(prefix: string, title: string, date?: string | null): string {
  const safeTitle = slugify(title || prefix).slice(0, 44) || prefix;
  const safeDate = formatDate(date).replace(/\//g, "-");
  return `${prefix}_${safeTitle}_${safeDate}.pdf`;
}

const UUID_VALUE_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_HEX_ID_PATTERN = /^[0-9a-f]{24,32}$/i;
const PREFIX_ID_PATTERN =
  /^(?:emp|company|comp|org|tenant|site|obra|unit|usr|user|resp|id)[-_]?\d+$/i;

export function isIdShapedValue(value?: string | null): boolean {
  const normalized = String(value ?? "").trim();
  if (!normalized) return false;
  return (
    UUID_VALUE_PATTERN.test(normalized) ||
    COMPACT_HEX_ID_PATTERN.test(normalized) ||
    PREFIX_ID_PATTERN.test(normalized)
  );
}

export function resolveSafeDisplayName(
  value?: string | null,
  fallback = "-",
): string {
  const normalized = String(value ?? "").trim();
  if (!normalized || isIdShapedValue(normalized)) return fallback;
  return normalized;
}

export function resolveCompanyNameWithoutCnpj(
  razaoSocial?: string | null,
  cnpj?: string | null,
): string {
  const name = String(razaoSocial || "").trim();
  if (!name || isIdShapedValue(name)) return "";
  const digits = String(cnpj || "").replace(/\D/g, "");
  const suffix = /\s*[·\-–|,]?\s*CNPJ\s*:?\s*([\d.\-/\s]+)\s*$/i.exec(name);
  if (!suffix) return name;
  const suffixDigits = (suffix[1] ?? "").replace(/\D/g, "");
  if (digits && suffixDigits && suffixDigits !== digits) return name;
  const stripped = name.slice(0, suffix.index).trim();
  const resolved = stripped || name;
  return isIdShapedValue(resolved) ? "" : resolved;
}

export function extractCompanyCnpj(
  razaoSocial?: string | null,
  cnpj?: string | null,
): string | undefined {
  const direct = String(cnpj || "").trim();
  if (direct) return direct;
  const name = String(razaoSocial || "").trim();
  if (!name) return undefined;
  const suffix = /\s*[·\-–|,]?\s*CNPJ\s*:?\s*([\d.\-/\s]+)\s*$/i.exec(name);
  const extracted = suffix?.[1]?.trim();
  return extracted || undefined;
}

function normalizeLookupKey(value?: string | null): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function lookupLabel(
  table: Record<string, string>,
  value: string | number | null | undefined,
  fallback = "-",
): string {
  if (value === undefined || value === null || value === "") return fallback;
  const raw = String(value).trim();
  if (!raw) return fallback;
  return table[normalizeLookupKey(raw)] ?? sanitize(raw);
}

const RESIDUAL_RISK_LABELS: Record<string, string> = {
  low: "Baixo",
  baixo: "Baixo",
  medium: "Médio",
  medio: "Médio",
  high: "Alto",
  alto: "Alto",
  critical: "Crítico",
  critico: "Crítico",
  aceitavel: "Aceitável",
  atencao: "Atenção",
  substancial: "Substancial",
};

const APR_ACTIVITY_TYPE_LABELS: Record<string, string> = {
  trabalho_altura: "Trabalho em Altura",
  eletrica: "Serviços Elétricos",
  espaco_confinado: "Espaço Confinado",
  icamento: "Içamento de Cargas",
  manutencao_mecanica: "Manutenção Mecânica",
  caldeiraria: "Caldeiraria e Soldagem",
  mineracao: "Mineração",
  outros: "Outros / Atividade Genérica",
};

const CONTROL_HIERARCHY_LABELS: Record<string, string> = {
  eliminacao: "Eliminação",
  substituicao: "Substituição",
  epc: "Controle de engenharia (EPC)",
  administrativo: "Controle administrativo",
  epi: "EPI",
  combinado: "Combinado",
};

const CAT_TIPO_LABELS: Record<string, string> = {
  tipico: "Acidente típico",
  trajeto: "Acidente de trajeto",
  doenca_ocupacional: "Doença ocupacional",
  outros: "Outros",
};

const CAT_ATTACHMENT_CATEGORY_LABELS: Record<string, string> = {
  abertura: "Abertura",
  investigacao: "Investigação",
  fechamento: "Fechamento",
  geral: "Geral",
};

const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Administrador",
};

export function formatResidualRiskLabel(
  value?: string | number | null,
  fallback = "-",
): string {
  return lookupLabel(RESIDUAL_RISK_LABELS, value, fallback);
}

export function formatAprActivityTypeLabel(value?: string | null): string {
  return lookupLabel(APR_ACTIVITY_TYPE_LABELS, value);
}

export function formatControlHierarchyLabel(value?: string | null): string {
  return lookupLabel(CONTROL_HIERARCHY_LABELS, value);
}

export function formatCatTipoLabel(value?: string | null): string {
  return lookupLabel(CAT_TIPO_LABELS, value);
}

export function formatCatAttachmentCategoryLabel(value?: string | null): string {
  return lookupLabel(CAT_ATTACHMENT_CATEGORY_LABELS, value);
}

export function formatRoleLabel(value?: string | null): string {
  return lookupLabel(ROLE_LABELS, value);
}
