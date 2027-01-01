type DateCandidate = Date | string | null | undefined;

export type DocumentIsoCalendar = {
  isoYear: number;
  isoWeek: number;
};

const DOCUMENT_TIME_ZONE = 'America/Sao_Paulo';
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: DOCUMENT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function coerceDocumentDate(input: DateCandidate): Date | null {
  if (!input) {
    return null;
  }

  const parsed = input instanceof Date ? input : new Date(input);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getBrazilCalendarDate(input: DateCandidate): Date | null {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;

    // TypeORM maps PostgreSQL DATE values to Date objects at UTC midnight.
    if (
      input.getUTCHours() === 0 &&
      input.getUTCMinutes() === 0 &&
      input.getUTCSeconds() === 0 &&
      input.getUTCMilliseconds() === 0
    ) {
      return new Date(
        Date.UTC(
          input.getUTCFullYear(),
          input.getUTCMonth(),
          input.getUTCDate(),
        ),
      );
    }
  }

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

  const parts = formatter.formatToParts(parsed);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return new Date(
    Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)),
  );
}

/**
 * Date-only strings and PostgreSQL DATE values keep their written calendar
 * day; timestamp instants are mapped to America/Sao_Paulo before ISO math.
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
