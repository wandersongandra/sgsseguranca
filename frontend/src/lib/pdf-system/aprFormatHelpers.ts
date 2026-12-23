import type { Signature } from "@/services/signaturesService";

const UUID_VALUE_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_HEX_ID_PATTERN = /^[0-9a-f]{24,32}$/i;
const PREFIX_ID_PATTERN =
  /^(?:emp|company|comp|org|tenant|site|obra|unit|usr|user|resp|id)[-_]?\d+$/i;

export function isIdShapedValueForPdf(value?: string | null): boolean {
  const normalized = String(value ?? "").trim();
  if (!normalized) return false;
  return (
    UUID_VALUE_PATTERN.test(normalized) ||
    COMPACT_HEX_ID_PATTERN.test(normalized) ||
    PREFIX_ID_PATTERN.test(normalized)
  );
}

export function resolveSafeDisplayNameForPdf(
  value?: string | null,
  fallback = "-",
): string {
  const normalized = String(value ?? "").trim();
  if (!normalized || isIdShapedValueForPdf(normalized)) return fallback;
  return normalized;
}

export function extractCompanyCnpjForPdf(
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

export function resolveCompanyNameForPdf(
  razaoSocial?: string | null,
  cnpj?: string | null,
  fallback = "-",
): string {
  const name = String(razaoSocial || "").trim();
  if (!name || isIdShapedValueForPdf(name)) return fallback;
  const digits = String(cnpj || "").replace(/\D/g, "");
  const suffix = /\s*[·\-–|,]?\s*CNPJ\s*:?\s*([\d.\-/\s]+)\s*$/i.exec(name);
  if (!suffix) return name;
  const suffixDigits = (suffix[1] ?? "").replace(/\D/g, "");
  if (digits && suffixDigits && suffixDigits !== digits) return name;
  const stripped = name.slice(0, suffix.index).trim() || name;
  return isIdShapedValueForPdf(stripped) ? fallback : stripped;
}

export function formatCnpjForPdf(value?: string | null): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "-";
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 14) {
    return digits.replace(
      /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
      "$1.$2.$3/$4-$5",
    );
  }
  return raw;
}

export function formatBrDateForPdf(value?: string | Date | null): string {
  if (!value) return "-";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [year, month, day] = trimmed.split("-");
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
  if (Number.isNaN(parsed.getTime())) return String(value);
  if (
    parsed.getUTCHours() === 0 &&
    parsed.getUTCMinutes() === 0 &&
    parsed.getUTCSeconds() === 0 &&
    parsed.getUTCMilliseconds() === 0
  ) {
    const day = String(parsed.getUTCDate()).padStart(2, "0");
    const month = String(parsed.getUTCMonth() + 1).padStart(2, "0");
    const year = parsed.getUTCFullYear();
    return `${day}/${month}/${year}`;
  }
  return parsed.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function formatBrDateTimeForPdf(value?: string | Date | null): string {
  if (!value) return "-";
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(parsed);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("day")}/${get("month")}/${get("year")} ${hour}:${get("minute")}`;
}

export function sortSignaturesDeterministically<
  T extends Pick<Signature, "id" | "signed_at" | "created_at">,
>(signatures: T[]): T[] {
  return [...signatures].sort((left, right) => {
    const leftSigned = left.signed_at
      ? new Date(left.signed_at).getTime()
      : Number.POSITIVE_INFINITY;
    const rightSigned = right.signed_at
      ? new Date(right.signed_at).getTime()
      : Number.POSITIVE_INFINITY;
    if (leftSigned !== rightSigned) {
      return leftSigned - rightSigned;
    }

    const leftCreated = left.created_at
      ? new Date(left.created_at).getTime()
      : Number.POSITIVE_INFINITY;
    const rightCreated = right.created_at
      ? new Date(right.created_at).getTime()
      : Number.POSITIVE_INFINITY;
    if (leftCreated !== rightCreated) {
      return leftCreated - rightCreated;
    }

    return String(left.id ?? "").localeCompare(String(right.id ?? ""));
  });
}
