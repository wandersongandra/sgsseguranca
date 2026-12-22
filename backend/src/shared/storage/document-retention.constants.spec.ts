import { resolveDefaultRetentionDaysForModule } from './document-retention.constants';

const FIVE_YEARS = 5 * 365;

describe('document retention defaults', () => {
  it.each(['apr', 'arr', 'pt'])(
    'keeps the %s for at least 5 years (NR-35, 35.3.1 "j")',
    (moduleName) => {
      expect(
        resolveDefaultRetentionDaysForModule(moduleName),
      ).toBeGreaterThanOrEqual(FIVE_YEARS);
    },
  );

  it.each(['dds', 'did'])('keeps the %s for 2 years', (moduleName) => {
    expect(resolveDefaultRetentionDaysForModule(moduleName)).toBe(2 * 365);
  });

  it('keeps a document without its own rule for 5 years', () => {
    expect(resolveDefaultRetentionDaysForModule('checklist')).toBe(FIVE_YEARS);
  });
});
