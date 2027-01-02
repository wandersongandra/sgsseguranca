import { EntityManager } from 'typeorm';
import { findStaleRelations } from '../../src/shared/database/stale-relations.util';

/**
 * Com a relação antiga carregada, o TypeORM ignora a coluna trocada e a edição
 * some sem erro. Em qualquer E2E, gravar nesse estado derruba a requisição.
 */
export function failOnStaleRelations(): void {
  const manager = EntityManager.prototype as unknown as {
    save: (...args: unknown[]) => unknown;
  };
  const save = manager.save;
  manager.save = function (this: EntityManager, ...args: unknown[]) {
    const entities = args.find((argument) => typeof argument === 'object');
    for (const entity of [entities].flat() as Array<object | null>) {
      const stale = entity ? findStaleRelations(entity) : [];
      if (stale.length > 0) {
        throw new Error(
          `${entity?.constructor.name}.${stale.join(', ')}: chame dropStaleRelations antes do save`,
        );
      }
    }
    return save.apply(this, args);
  };
}
