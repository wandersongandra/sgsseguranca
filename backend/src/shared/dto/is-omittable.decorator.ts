import { ValidateIf } from 'class-validator';

/**
 * O campo pode não vir, e então vale o padrão do banco; vazio é recusado. Com
 * `@IsOptional()`, o `null` passaria e a coluna, que não o aceita, responderia
 * com erro de banco.
 */
export const IsOmittable = () =>
  ValidateIf((_, value: unknown) => value !== undefined);
