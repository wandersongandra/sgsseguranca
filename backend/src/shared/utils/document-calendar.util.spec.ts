import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAuditDocumentCode } from '../../modules/audits/audit-document-code';
import { buildChecklistDocumentCode } from '../../modules/checklists/checklist-official-pdf';
import { buildRegistryDocumentCode } from '../../modules/document-registry/document-registry.service';
import { buildNonConformityDocumentCode } from '../../modules/nonconformities/utils/nonconformity-document-calendar.util';
import { buildRdoDocumentCode } from '../../modules/rdos/rdo-official-pdf';
import {
  formatBrazilDate,
  formatBrazilDateTime,
  getBrazilCivilDateKey,
  getBrazilCivilDateStartAsUtc,
  getBrazilClock,
  getBrazilDateKey,
  getBrazilDateKeyIn,
  getBrazilDayEnd,
  getBrazilDayStart,
  getDocumentIsoCalendar,
  isBrazilCivilDateExpired,
  postgresDateColumnToCivilDateString,
  resolveBrazilCivilDateEndOfDay,
} from './document-calendar.util';

const WEEKLY_CODE_ID = 'abcdef12-2222-3333-4444-555555555555';
const PROCESS_TIME_ZONES = [
  'UTC',
  'America/Sao_Paulo',
  'Europe/Berlin',
  'Asia/Tokyo',
];

const CIVIL_DAY_SOURCE_PATHS = [
  join(__dirname, '../../modules/aprs/aprs.service.ts'),
  join(__dirname, '../../modules/medical-exams/medical-exams.service.ts'),
];

const TODAY_KEY_SOURCE_PATHS = [
  join(__dirname, '../../modules/ai/ai.service.ts'),
  join(__dirname, '../../modules/ai/sst-agent/sst-rate-limit.service.ts'),
  join(__dirname, '../../modules/checklists/checklists.service.ts'),
];

describe('textos de data no horário do Brasil', () => {
  it.each([
    ['2027-01-10', '10/01/2027'],
    ['2027-01-10T00:00:00.000Z', '10/01/2027'],
    [new Date('2027-01-10T00:00:00.000Z'), '10/01/2027'],
    // 22h30 do dia 9 em Brasília.
    [new Date('2027-01-10T01:30:00.000Z'), '09/01/2027'],
    [null, ''],
    ['sem data', ''],
  ])('formatBrazilDate(%s) → %s', (value, expected) => {
    expect(formatBrazilDate(value)).toBe(expected);
  });

  it('formatBrazilDateTime mostra a hora de Brasília, também às 21h', () => {
    expect(formatBrazilDateTime('2027-01-10T11:00:00.000Z')).toBe(
      '10/01/2027, 08:00:00',
    );
    expect(formatBrazilDateTime(new Date('2027-01-10T00:00:00.000Z'))).toBe(
      '09/01/2027, 21:00:00',
    );
    expect(formatBrazilDateTime(null)).toBe('');
  });
});

describe('Brazil civil day helpers', () => {
  it('uses the Brazilian date independently of the process timezone', () => {
    const instant = new Date('2027-01-02T01:30:00.000Z');
    const originalTimeZone = process.env.TZ;

    try {
      for (const timeZone of PROCESS_TIME_ZONES) {
        process.env.TZ = timeZone;
        expect(getBrazilDateKey(instant)).toBe('2027-01-01');
        expect(getBrazilDayStart(instant).toISOString()).toBe(
          '2027-01-01T03:00:00.000Z',
        );
        expect(getBrazilDayEnd(instant).toISOString()).toBe(
          '2027-01-02T02:59:59.999Z',
        );
      }
    } finally {
      if (originalTimeZone === undefined) delete process.env.TZ;
      else process.env.TZ = originalTimeZone;
    }
  });

  it.each([
    ['2027-01-10', '2027-01-10'],
    ['2027-01-10T00:00:00Z', '2027-01-10'],
    ['2027-01-10T00:00:00.000Z', '2027-01-10'],
    [new Date('2027-01-10T00:00:00.000Z'), '2027-01-10'],
  ])('preserves civil due date %s', (value, expected) => {
    expect(getBrazilCivilDateKey(value)).toBe(expected);
    expect(resolveBrazilCivilDateEndOfDay(value)?.toISOString()).toBe(
      '2027-01-11T02:59:59.999Z',
    );
  });

  it('keeps a training/ASO/CA valid through the due date in Brazil', () => {
    const dueDate = '2027-01-10T00:00:00.000Z';
    const instants = [
      ['2027-01-10T00:30:00.000Z', false], // 21:30 on 09/01 in Brazil
      ['2027-01-10T11:00:00.000Z', false], // 08:00 on 10/01 in Brazil
      ['2027-01-11T01:30:00.000Z', false], // 22:30 on 10/01 in Brazil
      ['2027-01-11T03:30:00.000Z', true], // 00:30 on 11/01 in Brazil
    ] as const;

    for (const [instant, expired] of instants) {
      expect(isBrazilCivilDateExpired(dueDate, new Date(instant))).toBe(
        expired,
      );
    }
    expect(
      getBrazilCivilDateStartAsUtc(new Date('2027-01-10T05:00:00Z')),
    ).toEqual(new Date('2027-01-10T00:00:00.000Z'));
  });
});

describe('civil-day source contract', () => {
  it('does not reintroduce UTC CURRENT_DATE or ISO slicing for today', () => {
    const civilDaySource = CIVIL_DAY_SOURCE_PATHS.map((path) =>
      readFileSync(path, 'utf8'),
    ).join('\n');
    const todayKeySource = TODAY_KEY_SOURCE_PATHS.map((path) =>
      readFileSync(path, 'utf8'),
    ).join('\n');

    expect(civilDaySource).not.toMatch(/\bCURRENT_DATE\b/i);
    expect(todayKeySource).not.toMatch(
      /toISOString\(\)\.(?:slice\(0,\s*10\)|split\(['"]T['"]\)\[0\])/,
    );
  });
});

describe('relógio de Brasília', () => {
  it.each([
    ['23h de sábado', '2027-01-10T02:00:00.000Z', 23, 6, '2027-01-12'],
    ['0h de domingo', '2027-01-10T03:00:00.000Z', 0, 0, '2027-01-13'],
  ])('%s', (_label, instant, hour, weekday, inThreeDays) => {
    const date = new Date(instant);

    expect(getBrazilClock(date)).toEqual({ hour, weekday });
    expect(getBrazilDateKeyIn(3, date)).toBe(inThreeDays);
  });
});

describe('texto de data sem fuso', () => {
  const sourceRoot = join(__dirname, '../..');

  it('nenhum arquivo do servidor imprime data ou hora no fuso do processo', () => {
    const files = (
      readdirSync(sourceRoot, { recursive: true }) as string[]
    ).filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'));
    const withoutTimeZone = files.filter((file) =>
      /(?:toLocaleDateString|toLocaleTimeString|new Date\([^()]*\)\.toLocaleString)\(\s*(?:'pt-BR'\s*)?\)/.test(
        readFileSync(join(sourceRoot, file), 'utf8'),
      ),
    );

    // Use formatBrazilDate ou formatBrazilDateTime.
    expect(withoutTimeZone).toEqual([]);
  });
});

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
  ])(
    'keeps date-only %s civil and returns its ISO year/week',
    (date, expected) => {
      expect(getDocumentIsoCalendar(date)).toEqual(expected);
    },
  );

  it.each([
    ['2026-12-27T22:00:00-03:00', { isoYear: 2026, isoWeek: 52 }],
    ['2026-12-28T00:30:00-03:00', { isoYear: 2026, isoWeek: 53 }],
  ])('maps timestamp %s to the Brazil business date', (timestamp, expected) => {
    expect(getDocumentIsoCalendar(timestamp)).toEqual(expected);
  });

  it('treats Date values as instants and converts PostgreSQL DATE values explicitly', () => {
    const databaseDate = new Date('2027-01-04T00:00:00.000Z');
    const civilDate = postgresDateColumnToCivilDateString(databaseDate);

    expect(civilDate).toBe('2027-01-04');
    expect(getDocumentIsoCalendar(databaseDate)).toEqual({
      isoYear: 2026,
      isoWeek: 53,
    });
    expect(getDocumentIsoCalendar(civilDate)).toEqual({
      isoYear: 2027,
      isoWeek: 1,
    });
  });

  it('validates PostgreSQL DATE strings without treating timestamps as civil dates', () => {
    expect(postgresDateColumnToCivilDateString('2027-01-04')).toBe(
      '2027-01-04',
    );
    expect(postgresDateColumnToCivilDateString('2027-02-29')).toBeNull();
    expect(
      postgresDateColumnToCivilDateString('2027-01-04T00:00:00.000Z'),
    ).toBeNull();
  });

  it('rejects invalid calendar dates', () => {
    expect(getDocumentIsoCalendar('2027-02-29')).toBeNull();
  });

  it('keeps every weekly code builder aligned under process time zones', () => {
    const originalTimeZone = process.env.TZ;
    const boundaryDates = [
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
      '2020-12-31',
      '2021-01-01',
      '2024-12-30',
    ];

    try {
      for (const timeZone of PROCESS_TIME_ZONES) {
        process.env.TZ = timeZone;
        expect(
          getDocumentIsoCalendar(new Date('2027-01-04T00:00:00.000Z')),
        ).toEqual({ isoYear: 2026, isoWeek: 53 });
        expect(
          getDocumentIsoCalendar(
            postgresDateColumnToCivilDateString(
              new Date('2027-01-04T00:00:00.000Z'),
            ),
          ),
        ).toEqual({ isoYear: 2027, isoWeek: 1 });
        expect(getDocumentIsoCalendar('2026-12-27T22:00:00-03:00')).toEqual({
          isoYear: 2026,
          isoWeek: 52,
        });
        expect(getDocumentIsoCalendar('2026-12-28T00:30:00-03:00')).toEqual({
          isoYear: 2026,
          isoWeek: 53,
        });

        for (const date of boundaryDates) {
          const calendar = getDocumentIsoCalendar(date);
          if (!calendar) throw new Error(`Invalid test date: ${date}`);
          const week = String(calendar.isoWeek).padStart(2, '0');
          const suffix = `${calendar.isoYear}-${week}-ABCDEF12`;
          const civil = {
            year: Number(date.slice(0, 4)),
            month: Number(date.slice(5, 7)),
            day: Number(date.slice(8, 10)),
          };

          const registryCode = buildRegistryDocumentCode(
            'audit',
            WEEKLY_CODE_ID,
            date,
          );
          expect(registryCode).toBe(`AUD-${suffix}`);
          expect(buildAuditDocumentCode(WEEKLY_CODE_ID, date)).toBe(
            registryCode,
          );
          expect(buildNonConformityDocumentCode(WEEKLY_CODE_ID, civil)).toBe(
            buildRegistryDocumentCode('nonconformity', WEEKLY_CODE_ID, date),
          );
          const checklistReference = WEEKLY_CODE_ID.replace(/[^a-zA-Z0-9]/g, '')
            .slice(-8)
            .toUpperCase();
          const checklistCode = `CHK-${calendar.isoYear}-${week}-${checklistReference}`;
          expect(
            buildChecklistDocumentCode({ id: WEEKLY_CODE_ID, data: date }),
          ).toBe(checklistCode);
          expect(
            buildChecklistDocumentCode({
              id: WEEKLY_CODE_ID,
              data: new Date(`${date}T00:00:00.000Z`),
            }),
          ).toBe(checklistCode);
          expect(buildRdoDocumentCode(WEEKLY_CODE_ID, date)).toBe(
            buildRegistryDocumentCode('rdo', WEEKLY_CODE_ID, date),
          );

          const instantCalendar = getDocumentIsoCalendar(
            new Date(`${date}T00:00:00.000Z`),
          );
          if (!instantCalendar) {
            throw new Error(`Invalid test instant: ${date}`);
          }
          const instantCode = `AUD-${instantCalendar.isoYear}-${String(
            instantCalendar.isoWeek,
          ).padStart(2, '0')}-ABCDEF12`;
          const instant = new Date(`${date}T00:00:00.000Z`);
          expect(buildAuditDocumentCode(WEEKLY_CODE_ID, instant)).toBe(
            instantCode,
          );
          expect(
            buildRegistryDocumentCode('audit', WEEKLY_CODE_ID, instant),
          ).toBe(instantCode);
          expect(buildRdoDocumentCode(WEEKLY_CODE_ID, instant)).toBe(
            instantCode.replace('AUD-', 'RDO-'),
          );
        }
      }
    } finally {
      if (originalTimeZone === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = originalTimeZone;
      }
    }
  });
});
