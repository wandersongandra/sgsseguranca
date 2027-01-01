import { getMetadataArgsStorage } from 'typeorm';

type Fields = Record<string, unknown>;

/**
 * O que a trilha guarda da mudança de um documento: os campos que mudaram e, dos
 * itens e pessoas ligados a ele, só o id. Com o documento inteiro, o nome e o
 * e-mail de cada pessoa continuariam na trilha depois de apagados a pedido dela.
 */
export function documentChanges(
  entity: new () => object,
  before: unknown,
  after: unknown,
): { before: Fields | null; after: Fields | null } {
  const { relations, joinColumns } = getMetadataArgsStorage();
  const ofEntity = ({ target }: { target: unknown }) => target === entity;
  const linked = new Set(
    relations.filter(ofEntity).map(({ propertyName }) => propertyName),
  );
  const withIdColumn = new Set(
    joinColumns.filter(ofEntity).map(({ propertyName }) => propertyName),
  );
  const fieldsOf = (value: unknown): Fields =>
    Object.fromEntries(
      Object.entries((value ?? {}) as Fields)
        .filter(([name]) => !withIdColumn.has(name))
        .map(([name, field]) => [
          name,
          linked.has(name) && Array.isArray(field)
            ? field.map((item: { id?: string }) => item.id).sort()
            : field,
        ]),
    );

  const old = fieldsOf(before);
  const next = fieldsOf(after);
  const changed = Object.keys({ ...old, ...next }).filter(
    (name) =>
      JSON.stringify(old[name] ?? null) !== JSON.stringify(next[name] ?? null),
  );
  const pick = (fields: Fields) =>
    Object.fromEntries(changed.map((name) => [name, fields[name] ?? null]));
  return {
    before: before ? pick(old) : null,
    after: after ? pick(next) : null,
  };
}
