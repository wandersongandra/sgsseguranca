import { differenceInCalendarDays, format, type FormatOptions } from "date-fns";
import { getBrazilDateKey } from "./brazilCivilDate";

export type DateLike = string | number | Date | null | undefined;

export function parseSafeDate(value: DateLike): Date | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed;
}

const CIVIL_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z)?$/;

/**
 * Data sem hora (vencimento, data do documento) chega como `YYYY-MM-DD` ou como
 * meia-noite UTC, que no Brasil ainda é 21h do dia anterior: a tela mostraria um
 * dia a menos. Aqui ela vira a meia-noite do mesmo dia no aparelho.
 *
 * Não use em campo com hora, como o início da PT: 21h em Brasília também é
 * meia-noite UTC.
 */
export function parseCivilDate(value: DateLike): Date | null {
  const civil = typeof value === "string" ? CIVIL_DATE.exec(value.trim()) : null;
  return civil
    ? new Date(Number(civil[1]), Number(civil[2]) - 1, Number(civil[3]))
    : parseSafeDate(value);
}

/** Dias de calendário até a data: 0 é hoje, e negativo é vencida. */
export function daysUntilCivilDate(
  value: DateLike,
  now: Date = new Date(),
): number | null {
  const date = parseCivilDate(value);
  return date ? differenceInCalendarDays(date, now) : null;
}

/** O formato do date-fns mostra hora? Ignora o texto entre apóstrofos. */
const hasTimeToken = (pattern: string) =>
  /[HhKkms]/.test(pattern.replace(/'[^']*'/g, ""));

export function safeFormatDate(
  value: DateLike,
  pattern: string,
  options?: FormatOptions,
  fallback = "-",
): string {
  const parsed = hasTimeToken(pattern)
    ? parseSafeDate(value)
    : parseCivilDate(value);
  if (!parsed) {
    return fallback;
  }

  try {
    return format(parsed, pattern, options);
  } catch {
    return fallback;
  }
}

export function toInputDateValue(value: DateLike, fallback = ""): string {
  const parsed = parseSafeDate(value);
  if (!parsed) {
    return fallback;
  }

  // Date columns are civil dates. The API has emitted all of these forms over
  // time; none of them represents an instant that should be shifted by TZ.
  if (typeof value === "string" && CIVIL_DATE.test(value)) {
    return value.slice(0, 10);
  }

  return getBrazilDateKey(parsed);
}

/**
 * Valor de um `<input type="datetime-local">`, que mostra e devolve a hora do
 * aparelho, sem fuso. Ao enviar, converta de volta com `toIsoStringValue`.
 */
export function toInputDateTimeValue(value: DateLike, fallback = ""): string {
  return safeFormatDate(value, "yyyy-MM-dd'T'HH:mm", undefined, fallback);
}

export function toIsoStringValue(value: DateLike): string | null {
  const parsed = parseSafeDate(value);
  return parsed ? parsed.toISOString() : null;
}

export function safeToLocaleDateString(
  value: DateLike,
  locales: Intl.LocalesArgument = "pt-BR",
  options?: Intl.DateTimeFormatOptions,
  fallback = "-",
): string {
  const parsed = parseCivilDate(value);
  if (!parsed) {
    return fallback;
  }

  try {
    return parsed.toLocaleDateString(locales, options);
  } catch {
    return fallback;
  }
}

export function safeToLocaleString(
  value: DateLike,
  locales: Intl.LocalesArgument = "pt-BR",
  options?: Intl.DateTimeFormatOptions,
  fallback = "-",
): string {
  const parsed = parseSafeDate(value);
  if (!parsed) {
    return fallback;
  }

  try {
    return parsed.toLocaleString(locales, options);
  } catch {
    return fallback;
  }
}
