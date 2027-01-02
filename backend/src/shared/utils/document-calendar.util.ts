export type DocumentDateInput = Date | string;

type DateCandidate = DocumentDateInput | null | undefined;

export type DocumentIsoCalendar = {
  isoYear: number;
  isoWeek: number;
};

export const BRAZIL_TIME_ZONE = 'America/Sao_Paulo';
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const UTC_MIDNIGHT_CIVIL_DATE_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.000)?Z$/;
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BRAZIL_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function isValidDateKey(value: string): boolean {
  const match = DATE_ONLY_PATTERN.exec(value);
  if (!match) return false;
  const candidate = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  return (
    candidate.getUTCFullYear() === Number(match[1]) &&
    candidate.getUTCMonth() === Number(match[2]) - 1 &&
    candidate.getUTCDate() === Number(match[3])
  );
}

function getBrazilDateParts(date: Date): {
  year: string;
  month: string;
  day: string;
} {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid date');
  }

  const values = Object.fromEntries(
    formatter.formatToParts(date).map(({ type, value }) => [type, value]),
  );

  return {
    year: String(values.year),
    month: String(values.month),
    day: String(values.day),
  };
}

/** Returns the civil date in Brazil for an instant. */
export function getBrazilDateKey(date: Date = new Date()): string {
  const { year, month, day } = getBrazilDateParts(date);
  return `${year}-${month}-${day}`;
}

/** O Brasil não tem horário de verão desde 2019: a diferença é fixa. */
const BRAZIL_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Mês, no Brasil, de uma coluna com hora gravada em UTC. */
export const brazilMonthSql = (column: string): string =>
  `DATE_TRUNC('month', ${column} - INTERVAL '3 hours')`;

/** Hora (0 a 23) e dia da semana (0 = domingo) no relógio de Brasília. */
export function getBrazilClock(date: Date): { hour: number; weekday: number } {
  const shifted = new Date(date.getTime() - BRAZIL_UTC_OFFSET_MS);
  return { hour: shifted.getUTCHours(), weekday: shifted.getUTCDay() };
}

/** Returns 00:00:00.000 in the current Brazilian civil day. */
export function getBrazilDayStart(date: Date = new Date()): Date {
  return new Date(`${getBrazilDateKey(date)}T00:00:00-03:00`);
}

/** Returns the current Brazilian civil date represented as a UTC-midnight DATE value. */
export function getBrazilCivilDateStartAsUtc(date: Date = new Date()): Date {
  return new Date(`${getBrazilDateKey(date)}T00:00:00.000Z`);
}

/** `AAAA-MM-DD` daqui a `days` dias, contando de hoje no Brasil. */
export function getBrazilDateKeyIn(
  days: number,
  from: Date = new Date(),
): string {
  const day = getBrazilCivilDateStartAsUtc(from);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/** Resolves a DATE-like value without shifting civil dates across midnight. */
export function getBrazilCivilDateKey(
  value: Date | string | null | undefined,
): string | null {
  if (!value) return null;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (isValidDateKey(trimmed)) return trimmed;
    const utcMidnight = UTC_MIDNIGHT_CIVIL_DATE_PATTERN.exec(trimmed);
    if (utcMidnight && isValidDateKey(utcMidnight[1])) {
      return utcMidnight[1];
    }
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : getBrazilDateKey(parsed);
  }

  if (Number.isNaN(value.getTime())) return null;
  const iso = value.toISOString();
  return iso.endsWith('T00:00:00.000Z')
    ? iso.slice(0, 10)
    : getBrazilDateKey(value);
}

/** `dd/mm/aaaa`. Data sem hora não se desloca; instante vira o dia no Brasil. */
export function formatBrazilDate(
  value: Date | string | null | undefined,
): string {
  const key = getBrazilCivilDateKey(value);
  return key ? key.split('-').reverse().join('/') : '';
}

/**
 * `dd/mm/aaaa, hh:mm:ss` no horário do Brasil, para campo com hora. O servidor
 * roda em UTC, e sem o fuso a PT das 8h sairia como 11h.
 */
export function formatBrazilDateTime(
  value: Date | string | null | undefined,
): string {
  const date = coerceDocumentDate(value);
  return date
    ? date.toLocaleString('pt-BR', { timeZone: BRAZIL_TIME_ZONE })
    : '';
}

/** Returns 23:59:59.999 in the current Brazilian civil day. */
export function getBrazilDayEnd(date: Date = new Date()): Date {
  return new Date(`${getBrazilDateKey(date)}T23:59:59.999-03:00`);
}

/**
 * Resolves a due date to the last instant of that civil day in Brazil.
 *
 * PostgreSQL DATE values and API civil dates frequently arrive as
 * `YYYY-MM-DD` or as a UTC-midnight timestamp. Those values must keep their
 * first ten characters; interpreting UTC midnight as an instant would move
 * the due date to 21:00 of the previous day in Brazil.
 */
export function resolveBrazilCivilDateEndOfDay(
  value: Date | string | null | undefined,
): Date | null {
  if (!value) return null;

  const dayKey = getBrazilCivilDateKey(value);

  if (!dayKey) return null;
  const end = new Date(`${dayKey}T23:59:59.999-03:00`);
  return Number.isNaN(end.getTime()) ? null : end;
}

export function isBrazilCivilDateExpired(
  value: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  const endOfDay = resolveBrazilCivilDateEndOfDay(value);
  return endOfDay !== null && endOfDay.getTime() < now.getTime();
}

export function coerceDocumentDate(input: DateCandidate): Date | null {
  if (!input) {
    return null;
  }

  const parsed = input instanceof Date ? input : new Date(input);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Converts a Date received from a known PostgreSQL DATE column to its civil
 * value. Ordinary Date values remain instants and are interpreted in
 * America/Sao_Paulo by the calendar helper.
 */
export function postgresDateColumnToCivilDateString(
  value: Date | string | null | undefined,
): string | null {
  if (typeof value === 'string') {
    const match = DATE_ONLY_PATTERN.exec(value.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const candidate = new Date(Date.UTC(year, month - 1, day));
    return candidate.getUTCFullYear() === year &&
      candidate.getUTCMonth() === month - 1 &&
      candidate.getUTCDate() === day
      ? `${match[1]}-${match[2]}-${match[3]}`
      : null;
  }

  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    return null;
  }

  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  const day = String(value.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getBrazilCalendarDate(input: DateCandidate): Date | null {
  if (typeof input === 'string') {
    const dateOnly = DATE_ONLY_PATTERN.exec(input.trim());
    if (dateOnly) {
      const [, yearText, monthText, dayText] = dateOnly;
      const year = Number(yearText);
      const month = Number(monthText);
      const day = Number(dayText);
      const calendarDate = new Date(Date.UTC(year, month - 1, day));
      if (
        calendarDate.getUTCFullYear() !== year ||
        calendarDate.getUTCMonth() !== month - 1 ||
        calendarDate.getUTCDate() !== day
      ) {
        return null;
      }
      return calendarDate;
    }
  }

  const parsed = coerceDocumentDate(input);
  if (!parsed) return null;

  const { year, month, day } = getBrazilDateParts(parsed);
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
}

/**
 * A YYYY-MM-DD string is a civil date. A Date object or any timestamp string
 * is an instant mapped to America/Sao_Paulo before ISO week calculation.
 */
export function getDocumentIsoCalendar(
  input: DateCandidate,
): DocumentIsoCalendar | null {
  const calendarDate = getBrazilCalendarDate(input);
  if (!calendarDate) return null;

  const isoThursday = new Date(calendarDate);
  isoThursday.setUTCDate(
    isoThursday.getUTCDate() + 4 - (isoThursday.getUTCDay() || 7),
  );
  const isoYear = isoThursday.getUTCFullYear();
  const firstIsoThursday = new Date(Date.UTC(isoYear, 0, 4));
  firstIsoThursday.setUTCDate(
    firstIsoThursday.getUTCDate() + 4 - (firstIsoThursday.getUTCDay() || 7),
  );
  const isoWeek =
    1 +
    Math.round(
      (isoThursday.getTime() - firstIsoThursday.getTime()) / 604800000,
    );

  return { isoYear, isoWeek };
}

export function matchesDocumentWeekFilters(
  input: DateCandidate,
  filters: { year?: number; week?: number },
): boolean {
  const calendar = getDocumentIsoCalendar(input);
  if (!calendar) return false;
  if (filters.year && calendar.isoYear !== filters.year) return false;
  if (filters.week && calendar.isoWeek !== filters.week) return false;
  return true;
}
