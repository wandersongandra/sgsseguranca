/**
 * O valor de um campo depois da edição: o que foi enviado, inclusive o vazio,
 * ou o atual quando o campo não veio. Com `??`, apagar traria o atual de volta.
 */
export const editedValue = <T>(sent: T | undefined, current: T): T =>
  sent === undefined ? current : sent;

/**
 * As mudanças com o vazio como `null`. O TypeORM ignora `undefined`, e o valor
 * apagado continuaria no documento. Com `sent`, o campo que não veio fica fora.
 */
export function clearedAsNull<T extends object>(
  changes: T,
  sent?: object,
): Partial<T> {
  const entries = Object.entries(changes).filter(
    ([field]) =>
      !sent || (sent as Record<string, unknown>)[field] !== undefined,
  );
  return Object.fromEntries(
    entries.map(([field, value]) => [field, (value as unknown) ?? null]),
  ) as Partial<T>;
}
