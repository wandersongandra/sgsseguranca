import { EntityManager, In, IsNull, Not } from 'typeorm';
import { findRemovedPeople, keepActiveOrSigned } from './document-people';
import { DocumentUser } from './entities/user.entity';

describe('pessoas do documento', () => {
  describe('findRemovedPeople', () => {
    const find = jest.fn();
    const getRepository = jest.fn(() => ({ find }));
    const manager = { getRepository } as unknown as EntityManager;

    beforeEach(() => jest.clearAllMocks());

    it('devolve só quem saiu do cadastro, consultando cada pessoa uma vez', async () => {
      find.mockResolvedValue([{ id: 'saiu' }]);

      await expect(
        findRemovedPeople(manager, ['saiu', 'ativo', 'saiu', null, undefined]),
      ).resolves.toEqual(new Set(['saiu']));

      expect(getRepository).toHaveBeenCalledWith(DocumentUser);
      expect(find).toHaveBeenCalledWith({
        select: { id: true },
        where: { id: In(['saiu', 'ativo']), deletedAt: Not(IsNull()) },
      });
    });

    it('não consulta o banco sem pessoas', async () => {
      await expect(findRemovedPeople(manager, [null, ''])).resolves.toEqual(
        new Set(),
      );
      expect(find).not.toHaveBeenCalled();
    });
  });

  describe('keepActiveOrSigned', () => {
    const left = new Date('2026-12-01T00:00:00Z');
    const ativo = { id: 'ativo', deletedAt: null };
    const saiuAssinou = { id: 'saiu-assinou', deletedAt: left };
    const saiuSemAssinar = { id: 'saiu-sem-assinar', deletedAt: left };

    it('mantém quem assinou e tira quem saiu sem assinar', async () => {
      await expect(
        keepActiveOrSigned([ativo, saiuAssinou, saiuSemAssinar], () =>
          Promise.resolve(new Set(['saiu-assinou'])),
        ),
      ).resolves.toEqual([ativo, saiuAssinou]);
    });

    it('não consulta assinaturas quando todos estão no cadastro', async () => {
      const findSignerIds = jest.fn();

      await expect(keepActiveOrSigned([ativo], findSignerIds)).resolves.toEqual(
        [ativo],
      );
      await expect(
        keepActiveOrSigned(undefined, findSignerIds),
      ).resolves.toEqual([]);
      expect(findSignerIds).not.toHaveBeenCalled();
    });
  });
});
