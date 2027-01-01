import { getDocumentIsoCalendar } from './document-calendar.util';
import { buildChecklistDocumentCode } from '../../modules/checklists/checklist-official-pdf';
import { buildRdoDocumentCode } from '../../modules/rdos/rdo-official-pdf';

describe('getDocumentIsoCalendar', () => {
  it.each([
    ['2026-12-28', { isoYear: 2026, isoWeek: 53 }],
    ['2026-12-29', { isoYear: 2026, isoWeek: 53 }],
    ['2026-12-30', { isoYear: 2026, isoWeek: 53 }],
    ['2026-12-31', { isoYear: 2026, isoWeek: 53 }],
    ['2027-01-01', { isoYear: 2026, isoWeek: 53 }],
    ['2027-01-02', { isoYear: 2026, isoWeek: 53 }],
    ['2027-01-03', { isoYear: 2026, isoWeek: 53 }],
    ['2027-01-04', { isoYear: 2027, isoWeek: 1 }],
    ['2020-12-31', { isoYear: 2020, isoWeek: 53 }],
    ['2021-01-01', { isoYear: 2020, isoWeek: 53 }],
    ['2024-12-30', { isoYear: 2025, isoWeek: 1 }],
  ])('maps date-only %s to its ISO year/week', (date, expected) => {
    expect(getDocumentIsoCalendar(date)).toEqual(expected);
  });

  it.each([
    ['2026-12-27T22:00:00-03:00', { isoYear: 2026, isoWeek: 52 }],
    ['2026-12-28T00:30:00-03:00', { isoYear: 2026, isoWeek: 53 }],
  ])('uses the Brazil calendar day for timestamp %s', (timestamp, expected) => {
    expect(getDocumentIsoCalendar(timestamp)).toEqual(expected);
  });

  it('handles PostgreSQL DATE values represented as UTC-midnight Date objects', () => {
    expect(
      getDocumentIsoCalendar(new Date('2027-01-01T00:00:00.000Z')),
    ).toEqual({ isoYear: 2026, isoWeek: 53 });
  });

  it('rejects invalid calendar dates', () => {
    expect(getDocumentIsoCalendar('2027-02-29')).toBeNull();
  });

  it('keeps checklist and RDO generated codes aligned for boundary dates', () => {
    const boundaryDates = ['2027-01-01', '2021-01-01', '2024-12-30'];
    for (const date of boundaryDates) {
      const calendar = getDocumentIsoCalendar(date);
      expect(calendar).not.toBeNull();
      const suffix = `${calendar?.isoYear}-${String(calendar?.isoWeek).padStart(
        2,
        '0',
      )}-ABCDEF12`;
      expect(buildChecklistDocumentCode({ id: 'abcdef12', data: date })).toBe(
        `CHK-${suffix}`,
      );
      expect(buildRdoDocumentCode('abcdef12', date)).toBe(`RDO-${suffix}`);
    }
  });
});
