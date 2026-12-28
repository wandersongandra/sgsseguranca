import { EntityManager, In, IsNull, Not } from 'typeorm';
import { DocumentRetainedName } from '../../shared/entities/document-retained-name.entity';
import {
  ERASED_PERSON_NAME,
  findRemovedPeople,
  keepActiveOrSigned,
  restoreRetainedNames,
} from './document-people';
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

  describe('restoreRetainedNames', () => {
    const find = jest.fn();
    const getRepository = jest.fn(() => ({ find }));
    const manager = { getRepository } as unknown as EntityManager;
    const person = (id: string, nome = ERASED_PERSON_NAME) =>
      Object.assign(new DocumentUser(), { id, nome });

    beforeEach(() => jest.clearAllMocks());

    it('devolve o nome na pessoa, na lista, na etapa e na assinatura', async () => {
      const apr = {
        id: 'apr-1',
        created_at: new Date('2026-12-01T00:00:00Z'),
        elaborador: person('autor'),
        participants: [person('ativo', 'Ana'), person('assinou')],
        approval_steps: [{ id: 'etapa', approver: person('aprovou') }],
        signatures: [{ id: 'assinatura', user: person('assinou') }],
      };
      find.mockResolvedValue([
        { document_id: 'apr-1', user_id: 'autor', nome: 'Autor' },
        { document_id: 'apr-1', user_id: 'assinou', nome: 'Assinante' },
        { document_id: 'apr-1', user_id: 'aprovou', nome: 'Aprovador' },
      ]);

      await restoreRetainedNames(manager, 'apr', [apr]);

      expect(apr.elaborador.nome).toBe('Autor');
      expect(apr.participants.map((item) => item.nome)).toEqual([
        'Ana',
        'Assinante',
      ]);
      expect(apr.approval_steps[0].approver.nome).toBe('Aprovador');
      expect(apr.signatures[0].user.nome).toBe('Assinante');
      expect(getRepository).toHaveBeenCalledWith(DocumentRetainedName);
      expect(find).toHaveBeenCalledTimes(1);
      expect(find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            module: 'apr',
            document_id: In(['apr-1']),
            user_id: In(['autor', 'assinou', 'aprovou']),
          },
        }),
      );
    });

    it('só usa o nome guardado para aquele documento', async () => {
      const inTerm = { id: 'pt-1', responsavel: person('autor') };
      const expired = { id: 'pt-2', responsavel: person('autor') };
      find.mockResolvedValue([
        { document_id: 'pt-1', user_id: 'autor', nome: 'Autor' },
      ]);

      await restoreRetainedNames(manager, 'pt', [inTerm, expired]);

      expect(inTerm.responsavel.nome).toBe('Autor');
      expect(expired.responsavel.nome).toBe(ERASED_PERSON_NAME);
    });

    it('não consulta o banco quando ninguém pediu exclusão', async () => {
      await restoreRetainedNames(manager, 'arr', [
        { id: 'arr-1', responsavel: person('ativo', 'Ana') } as { id: string },
      ]);
      await restoreRetainedNames(manager, 'arr', []);

      expect(find).not.toHaveBeenCalled();
    });

    it('restaura nomes quando a leitura aceita múltiplos módulos de retenção', async () => {
      const normalExam = { id: 'exam-1', user: person('u-1') };
      const radiationExam = { id: 'exam-2', user: person('u-2') };
      find.mockResolvedValue([
        { document_id: 'exam-1', user_id: 'u-1', nome: 'Trab Normal' },
        { document_id: 'exam-2', user_id: 'u-2', nome: 'Trab Radiação' },
      ]);

      await restoreRetainedNames(
        manager,
        ['medical_exam', 'medical_exam_radiation', 'medical_exam_carcinogen'],
        [normalExam, radiationExam],
      );

      expect(normalExam.user.nome).toBe('Trab Normal');
      expect(radiationExam.user.nome).toBe('Trab Radiação');
      expect(find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            module: In([
              'medical_exam',
              'medical_exam_radiation',
              'medical_exam_carcinogen',
            ]),
            document_id: In(['exam-1', 'exam-2']),
            user_id: In(['u-1', 'u-2']),
          },
        }),
      );
    });
  });
});
