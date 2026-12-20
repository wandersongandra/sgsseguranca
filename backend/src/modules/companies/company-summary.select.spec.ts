import {
  COMPANY_SUMMARY_SELECT,
  companySummaryColumns,
} from './company-summary.select';

describe('company summary select', () => {
  it('only exposes id, name and CNPJ', () => {
    expect(COMPANY_SUMMARY_SELECT).toEqual({
      id: true,
      razao_social: true,
      cnpj: true,
    });
    expect(companySummaryColumns('company')).toEqual([
      'company.id',
      'company.razao_social',
      'company.cnpj',
    ]);
  });
});
