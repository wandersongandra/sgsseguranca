import { format, type FormatOptions } from 'date-fns';
import { getBrazilDateKey } from './brazilCivilDate';

export type DateLike = string | number | Date | null | undefined;

export function parseSafeDate(value: DateLike): Date | null {
  if (value === null || value === undefined || value === '') {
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
  fallback = '-',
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

export function toInputDateValue(value: DateLike, fallback = ''): string {
  const parsed = parseSafeDate(value);
  if (!parsed) {
    return fallback;
  }

  // Date columns are civil dates. The API has emitted all of these forms over
  // time; none of them represents an instant that should be shifted by TZ.
  if (typeof value === 'string') {
    const civilDateMatch = /^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.000)?Z)?$/.exec(value);
    if (civilDateMatch?.[1]) {
      return civilDateMatch[1];
    }
  }

  return getBrazilDateKey(parsed);
}

export function toInputDateTimeValue(value: DateLike, fallback = ''): string {
  const parsed = parseSafeDate(value);
  return parsed ? parsed.toISOString().slice(0, 16) : fallback;
}

export function toIsoStringValue(value: DateLike): string | null {
  const parsed = parseSafeDate(value);
  return parsed ? parsed.toISOString() : null;
}

export function safeToLocaleDateString(
  value: DateLike,
  locales: Intl.LocalesArgument = 'pt-BR',
  options?: Intl.DateTimeFormatOptions,
  fallback = '-',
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
  locales: Intl.LocalesArgument = 'pt-BR',
  options?: Intl.DateTimeFormatOptions,
  fallback = '-',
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
