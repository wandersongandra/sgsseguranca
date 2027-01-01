import { format, type FormatOptions } from "date-fns";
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

export function safeFormatDate(
  value: DateLike,
  pattern: string,
  options?: FormatOptions,
  fallback = "-",
): string {
  const parsed = parseSafeDate(value);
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

  // API date columns are date-only strings. Preserve that civil date instead
  // of parsing it as UTC and shifting it through the device time zone.
  if (typeof value === "string") {
    const dateOnlyMatch = /^(\d{4}-\d{2}-\d{2})$/.exec(value);
    if (dateOnlyMatch?.[1]) {
      return dateOnlyMatch[1];
    }
  }

  return getBrazilDateKey(parsed);
}

export function toInputDateTimeValue(value: DateLike, fallback = ""): string {
  const parsed = parseSafeDate(value);
  return parsed ? parsed.toISOString().slice(0, 16) : fallback;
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
  const parsed = parseSafeDate(value);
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
