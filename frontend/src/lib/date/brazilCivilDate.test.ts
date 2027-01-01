import {
  addBrazilDateDays,
  getBrazilDateKey,
  getBrazilMonthStart,
} from './brazilCivilDate';

describe('brazilCivilDate', () => {
  it('uses the Brazil civil day at the UTC boundary', () => {
    const instant = new Date('2027-01-02T01:30:00.000Z');

    expect(getBrazilDateKey(instant)).toBe('2027-01-01');
    expect(addBrazilDateDays(instant, 7)).toBe('2027-01-08');
    expect(getBrazilMonthStart(instant)).toBe('2027-01-01');
  });
});
