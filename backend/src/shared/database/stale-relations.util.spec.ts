import { Pt } from '../../modules/pts/entities/pt.entity';
import { dropStaleRelations, findStaleRelations } from './stale-relations.util';

const loadedPt = () =>
  Object.assign(new Pt(), {
    responsavel_id: 'ana',
    responsavel: { id: 'ana', nome: 'Ana' },
    apr_id: 'apr-1',
    apr: { id: 'apr-1' },
    auditado_por_id: null,
    auditado_por: null,
  }) as unknown as Pt & Record<string, unknown>;

describe('relação carregada que a edição deixou para trás', () => {
  it('sem mudança de id, nada sai da entidade', () => {
    const pt = loadedPt();

    expect(findStaleRelations(pt)).toEqual([]);
    expect(dropStaleRelations(pt)).toEqual(loadedPt());
  });

  it('tira só a relação cujo id mudou, para a coluna valer no save', () => {
    const pt = loadedPt();
    pt.responsavel_id = 'bia';

    expect(findStaleRelations(pt)).toEqual(['responsavel']);
    dropStaleRelations(pt);

    expect('responsavel' in pt).toBe(false);
    expect(pt.responsavel_id).toBe('bia');
    expect(pt.apr).toEqual({ id: 'apr-1' });
  });

  it('tira a relação vazia quando a referência é preenchida', () => {
    const pt = loadedPt();
    pt.auditado_por_id = 'bia';

    expect(findStaleRelations(pt)).toEqual(['auditado_por']);
    dropStaleRelations(pt);

    expect('auditado_por' in pt).toBe(false);
    expect(pt.auditado_por_id).toBe('bia');
  });

  it('não confunde relação que não foi lida com relação vazia', () => {
    const pt = Object.assign(new Pt(), { responsavel_id: 'ana' });

    expect(findStaleRelations(pt)).toEqual([]);
  });

  it('tira a relação quando a referência é apagada', () => {
    const pt = loadedPt();
    Object.assign(pt, { apr_id: null });

    dropStaleRelations(pt);

    expect('apr' in pt).toBe(false);
    expect(pt.apr_id).toBeNull();
  });
});
