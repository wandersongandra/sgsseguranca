const BRAZIL_TIME_ZONE = 'America/Sao_Paulo';

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BRAZIL_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function getParts(date: Date): { year: string; month: string; day: string } {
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

/** Returns the civil date used by SGS documents, independent of device TZ. */
export function getBrazilDateKey(date: Date = new Date()): string {
  const { year, month, day } = getParts(date);
  return `${year}-${month}-${day}`;
}

export function addBrazilDateDays(date: Date = new Date(), days: number): string {
  const dateKey = getBrazilDateKey(date);
  const year = Number(dateKey.slice(0, 4));
  const month = Number(dateKey.slice(5, 7));
  const day = Number(dateKey.slice(8, 10));
  const civilDate = new Date(Date.UTC(year, month - 1, day));
  civilDate.setUTCDate(civilDate.getUTCDate() + days);
  return [
    civilDate.getUTCFullYear(),
    String(civilDate.getUTCMonth() + 1).padStart(2, '0'),
    String(civilDate.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

export function getBrazilMonthStart(date: Date = new Date()): string {
  return `${getBrazilDateKey(date).slice(0, 7)}-01`;
}
