import { toInputDateValue } from './safeFormat';

describe('toInputDateValue', () => {
  it.each([
    ['2027-01-10', '2027-01-10'],
    ['2027-01-10T00:00:00Z', '2027-01-10'],
    ['2027-01-10T00:00:00.000Z', '2027-01-10'],
  ])('preserves API civil date %s as %s', (value, expected) => {
    expect(toInputDateValue(value)).toBe(expected);
  });

  it('converts a real instant to the Brazil civil date', () => {
    expect(toInputDateValue('2027-01-10T02:30:00.000Z')).toBe('2027-01-09');
  });
});
