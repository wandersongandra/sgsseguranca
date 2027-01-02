import { Role } from '../../src/modules/auth/enums/roles.enum';
import { describeFlows, useFlowKit } from './flow-kit';

type Row = { id: string; nome: string; status: boolean };

/**
 * EPIs, máquinas e ferramentas gravavam o corpo da requisição sem validar: o
 * técnico, que não pode excluir, apagava um cadastro editando `deleted_at`, e
 * "criar" com o id de outro registro o sobrescrevia.
 */
describeFlows('Fluxos — entrada dos cadastros', () => {
  const kit = useFlowKit('cadastros-entrada');

  const catalogs: Array<[string, Record<string, unknown>]> = [
    ['/epis', {}],
    ['/machines', {}],
    ['/tools', {}],
    ['/risks', { categoria: 'Físico' }],
    ['/activities', {}],
    ['/sites', {}],
  ];

  const create = async (path: string, extra: Record<string, unknown>) => {
    const created = await kit.actors.admin.post<Row>(path, {
      expect: 201,
      kind: 'issue',
      document: `Cadastro ${path}`,
      body: { nome: `Cadastro sintético ${path}`, ...extra },
    });
    return created.body;
  };

  it.each(catalogs)(
    '%s recusa o que não é do formulário, e o registro fica como estava',
    async (path, extra) => {
      const { id, nome } = await create(path, extra);

      for (const forbidden of [
        { id },
        { deleted_at: '2027-01-01T00:00:00.000Z' },
        { created_at: '2001-01-01T00:00:00.000Z' },
        { company: { id: kit.tenant('tenantB').companyId } },
      ]) {
        await kit.actors.tst.post(path, {
          expect: [400, 403],
          kind: 'read',
          body: { nome: 'Sobrescrito', ...extra, ...forbidden },
        });
        await kit.actors.tst.patch(`${path}/${id}`, {
          expect: [400, 403],
          kind: 'read',
          body: forbidden,
        });
      }

      const after = await kit.actors.admin.get<Row>(`${path}/${id}`, {
        expect: 200,
      });
      expect(after.body).toMatchObject({ id, nome, status: true });
    },
  );

  it.each(catalogs)(
    '%s continua desativado quando alguém corrige o nome',
    async (path, extra) => {
      const { id } = await create(path, extra);
      await kit.actors.admin.patch(`${path}/${id}`, {
        expect: 200,
        kind: 'transition',
        body: { status: false },
      });
      await kit.actors.admin.patch(`${path}/${id}`, {
        expect: 200,
        kind: 'transition',
        body: { nome: 'Nome corrigido' },
      });

      const after = await kit.actors.admin.get<Row>(`${path}/${id}`, {
        expect: 200,
      });
      expect(after.body).toMatchObject({
        nome: 'Nome corrigido',
        status: false,
      });
    },
  );

  it('corrigir o cargo de uma pessoa desativada não devolve o acesso dela', async () => {
    const { id } = kit.user(Role.TRABALHADOR);
    for (const body of [{ status: false }, { funcao: 'Montador' }]) {
      await kit.actors.admin.patch(`/users/${id}`, {
        expect: 200,
        kind: 'transition',
        body,
      });
    }

    const after = await kit.actors.admin.get<{
      funcao: string;
      status: boolean;
    }>(`/users/${id}`, { expect: 200 });
    expect(after.body).toMatchObject({ funcao: 'Montador', status: false });
  });
});
