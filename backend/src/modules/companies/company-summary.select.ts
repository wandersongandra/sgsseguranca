import type { FindOptionsSelect } from 'typeorm';
import type { Company } from './entities/company.entity';

/**
 * Company columns that a document or listing may carry. Never join the full
 * company row into a response: it holds the logo payload, the account,
 * trial and suspension state, alert recipients and PT approval rules.
 */
export const COMPANY_SUMMARY_SELECT: FindOptionsSelect<Company> = {
  id: true,
  razao_social: true,
  cnpj: true,
};

/** The same columns for a query builder join under `alias`. */
export function companySummaryColumns(alias: string): string[] {
  return [`${alias}.id`, `${alias}.razao_social`, `${alias}.cnpj`];
}
