import {
  daysUntilCivilDate,
  safeFormatDate,
  safeToLocaleDateString,
  safeToLocaleString,
  toInputDateTimeValue,
  toInputDateValue,
  toIsoStringValue,
} from './safeFormat';

// Em UTC estes testes passariam mesmo com a tela errada.
it('os testes rodam no fuso de Brasília', () => {
  expect(new Date('2027-01-10T08:00').toISOString()).toBe('2027-01-10T11:00:00.000Z');
});

describe('toInputDateValue', () => {
  it.each([
    ['2027-01-10', '2027-01-10'],
    ['2027-01-10T00:00:00Z', '2027-01-10'],
    ['2027-01-10T00:00:00.000Z', '2027-01-10'],
  ])('mantém a data civil %s', (value, expected) => {
    expect(toInputDateValue(value)).toBe(expected);
  });

  it('converte um instante para o dia no Brasil', () => {
    expect(toInputDateValue('2027-01-10T02:30:00.000Z')).toBe('2027-01-09');
  });
});

describe('data sem hora na tela', () => {
  it.each(['2027-01-10', '2027-01-10T00:00:00Z', '2027-01-10T00:00:00.000Z'])(
    'mostra 10/01/2027 para %s',
    (value) => {
      expect(safeToLocaleDateString(value)).toBe('10/01/2027');
      expect(safeFormatDate(value, 'dd/MM/yyyy')).toBe('10/01/2027');
      expect(safeFormatDate(value, "d 'de' MMMM")).toBe('10 de January');
    },
  );

  it('mostra o dia no Brasil para um instante', () => {
    expect(safeToLocaleDateString('2027-01-10T02:30:00.000Z')).toBe('09/01/2027');
  });
});

describe('data com hora na tela', () => {
  // 21h em Brasília é meia-noite UTC: não pode virar data sem hora.
  const start = '2027-01-10T00:00:00.000Z';

  it('mostra a hora de Brasília', () => {
    expect(safeFormatDate(start, 'dd/MM/yyyy HH:mm')).toBe('09/01/2027 21:00');
    expect(safeToLocaleString(start)).toBe('09/01/2027, 21:00:00');
  });

  it('o campo de data e hora mostra a hora do aparelho e devolve o mesmo instante', () => {
    expect(toInputDateTimeValue(start)).toBe('2027-01-09T21:00');
    expect(toIsoStringValue('2027-01-09T21:00')).toBe(start);
    expect(toInputDateTimeValue(undefined, 'vazio')).toBe('vazio');
  });
});

describe('daysUntilCivilDate', () => {
  it.each([
    ['21h30 do dia 9', '2027-01-10T00:30:00.000Z', 1],
    ['8h do dia 10', '2027-01-10T11:00:00.000Z', 0],
    ['22h30 do dia 10', '2027-01-11T01:30:00.000Z', 0],
    ['0h30 do dia 11', '2027-01-11T03:30:00.000Z', -1],
  ])('às %s, faltam dias para 10/01', (_label, now, expected) => {
    expect(daysUntilCivilDate('2027-01-10T00:00:00.000Z', new Date(now))).toBe(expected);
    expect(daysUntilCivilDate('2027-01-10', new Date(now))).toBe(expected);
  });

  it('sem data, não inventa prazo', () => {
    expect(daysUntilCivilDate(null)).toBeNull();
    expect(daysUntilCivilDate('sem data')).toBeNull();
  });
});
