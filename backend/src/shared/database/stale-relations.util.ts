import { getMetadataArgsStorage } from 'typeorm';

/**
 * Nomes das relações carregadas que apontam para um id diferente do da coluna,
 * como `pt.responsavel` depois de `pt.responsavel_id = novo`. A relação lida
 * como vazia (`null`) também conta: o `save` grava a coluna, mas devolve a
 * entidade com ela vazia, e um segundo `save` apagaria o valor.
 */
export function findStaleRelations(entity: object): string[] {
  const values = entity as Record<string, unknown>;
  return getMetadataArgsStorage()
    .joinColumns.filter(
      ({ target }) => typeof target === 'function' && entity instanceof target,
    )
    .filter(({ propertyName, name, referencedColumnName }) => {
      const related = values[propertyName] as
        Record<string, unknown> | null | undefined;
      const relatedId =
        related === null ? null : related?.[referencedColumnName ?? 'id'];
      const column = name ? values[name] : undefined;
      return (
        relatedId !== undefined && column !== undefined && relatedId !== column
      );
    })
    .map(({ propertyName }) => propertyName);
}

/**
 * Tira da entidade as relações que a mudança deixou para trás. Com a relação
 * antiga carregada, o TypeORM grava o id dela e ignora a coluna: a edição
 * responde 200 com o valor novo, e o banco continua com o antigo.
 *
 * Chame depois de aplicar as mudanças e antes do `save`.
 */
export function dropStaleRelations<T extends object>(entity: T): T {
  for (const relation of findStaleRelations(entity)) {
    delete (entity as Record<string, unknown>)[relation];
  }
  return entity;
}
