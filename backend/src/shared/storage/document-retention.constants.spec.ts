import {
  addRetentionPeriod,
  resolveDefaultRetentionDaysForModule,
} from './document-retention.constants';

describe('document retention defaults', () => {
  it.each([
    ['epi', 20],
    ['training', 20],
    ['apr', 5],
    ['arr', 5],
    ['pt', 5],
    ['checklist', 5],
    ['dds', 2],
    ['did', 2],
  ])('keeps the %s for %i calendar years', (moduleName, years) => {
    const documentDate = new Date(2026, 2, 10, 8, 30);

    expect(
      addRetentionPeriod(
        documentDate,
        resolveDefaultRetentionDaysForModule(moduleName),
      ),
    ).toEqual(new Date(2026 + years, 2, 10, 8, 30));
  });

  it('moves to the next day when the deadline year has no February 29', () => {
    expect(addRetentionPeriod(new Date(2028, 1, 29), 1825)).toEqual(
      new Date(2033, 2, 1),
    );
  });

  it('counts running days when the company period is not in full years', () => {
    expect(addRetentionPeriod(new Date(2026, 0, 1), 400)).toEqual(
      new Date(2027, 1, 5),
    );
  });
});
