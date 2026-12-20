import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TrainingsService } from './trainings.service';
import { Training } from './entities/training.entity';
import { UpdateTrainingDto } from './dto/update-training.dto';
import { StaleEntityVersionException } from '../../shared/database/row-version.util';

const COMPANY_ID = 'company-uuid-1';
const SITE_ID = 'site-uuid-1';
const USER_ID = 'user-uuid-1';

const makeTraining = (overrides: Partial<Training> = {}): Training =>
  ({
    id: 'training-uuid-1',
    nome: 'NR-35 Trabalho em Altura',
    nr_codigo: 'NR-35',
    user_id: USER_ID,
    company_id: COMPANY_ID,
    data_conclusao: '2025-01-10' as unknown as Date,
    data_vencimento: '2026-01-10' as unknown as Date,
    carga_horaria: 8,
    ...overrides,
  }) as Training;

const makeService = (opts: { companyWideAccess?: boolean } = {}) => {
  const { companyWideAccess = true } = opts;

  const userRepo = { findOne: jest.fn().mockResolvedValue({ id: USER_ID }) };
  // `Training` resolve para o repositório de treinamentos (leitura com lock de
  // `row_version` e `save` da gravação); as demais entities, para o de usuários.
  // Declarado antes de `manager` e preenchido logo abaixo.
  const trainingsRepositoryRef: { current?: unknown } = {};
  const manager: {
    getRepository: jest.Mock;
    transaction: jest.Mock;
  } = {
    getRepository: jest.fn((entity: unknown) =>
      entity === Training ? trainingsRepositoryRef.current : userRepo,
    ),
    transaction: jest.fn((callback: (m: unknown) => unknown) =>
      callback(manager),
    ),
  };

  const queryBuilderBase = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(null),
    getMany: jest.fn().mockResolvedValue([]),
  };

  const trainingsRepository = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((d: Partial<Training>) => d as Training),
    save: jest.fn((e: Training) => Promise.resolve({ ...e })),
    remove: jest.fn().mockResolvedValue(undefined),
    softDelete: jest.fn().mockResolvedValue(undefined),
    count: jest.fn().mockResolvedValue(0),
    createQueryBuilder: jest.fn().mockReturnValue(queryBuilderBase),
    manager,
  };
  trainingsRepositoryRef.current = trainingsRepository;

  const tenantService = {
    getTenantId: jest.fn(() => COMPANY_ID),
    getContext: jest.fn(() => ({
      companyId: COMPANY_ID,
      siteIds: companyWideAccess ? [] : [SITE_ID],
      siteScope: companyWideAccess ? 'all' : 'site',
      isSuperAdmin: false,
    })),
    isSuperAdmin: jest.fn(() => false),
  };

  const documentStorageService = { getSignedUrl: jest.fn() };
  const documentGovernanceService = {
    removeFinalDocumentReference: jest.fn(),
  };
  const documentRegistryService = {
    findByEntityId: jest.fn().mockResolvedValue(null),
    upsertFromEntityEvent: jest.fn().mockResolvedValue(undefined),
  };
  const signaturesService = {
    findByDocument: jest.fn().mockResolvedValue([]),
  };

  const service = new TrainingsService(
    trainingsRepository as never,
    tenantService as never,
    documentStorageService as never,
    documentGovernanceService as never,
    documentRegistryService as never,
    { issueToken: jest.fn().mockResolvedValue('token-mock') } as never,
    signaturesService as never,
  );

  return {
    service,
    trainingsRepository,
    tenantService,
    userRepo,
    queryBuilderBase,
    documentGovernanceService,
    signaturesService,
  };
};

describe('TrainingsService — validações de cadastro', () => {
  afterEach(() => jest.clearAllMocks());

  describe('create — validação de datas', () => {
    it('lança BadRequestException quando data_vencimento < data_conclusao', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.findOne.mockResolvedValueOnce(makeTraining());

      await expect(
        service.create({
          nome: 'NR-35',
          user_id: USER_ID,
          data_conclusao: '2025-06-01',
          data_vencimento: '2025-05-01',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('lança BadRequestException quando data_vencimento === data_conclusao', async () => {
      const { service } = makeService();

      await expect(
        service.create({
          nome: 'NR-10',
          user_id: USER_ID,
          data_conclusao: '2025-06-01',
          data_vencimento: '2025-06-01',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('aceita quando data_vencimento > data_conclusao', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.save.mockResolvedValueOnce(makeTraining());

      await expect(
        service.create({
          nome: 'NR-35',
          user_id: USER_ID,
          data_conclusao: '2025-01-01',
          data_vencimento: '2026-01-01',
        }),
      ).resolves.toBeDefined();
    });

    it('aceita quando apenas data_conclusao é fornecida (sem data_vencimento)', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.save.mockResolvedValueOnce(makeTraining());

      await expect(
        service.create({
          nome: 'NR-35',
          user_id: USER_ID,
          data_conclusao: '2025-01-01',
        } as never),
      ).resolves.toBeDefined();
    });

    it('aceita quando apenas data_vencimento é fornecida (sem data_conclusao)', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.save.mockResolvedValueOnce(makeTraining());

      await expect(
        service.create({
          nome: 'NR-35',
          user_id: USER_ID,
          data_vencimento: '2026-01-01',
        } as never),
      ).resolves.toBeDefined();
    });

    it('rejeita company_id no payload (isolamento de tenant)', async () => {
      const { service } = makeService();

      await expect(
        service.create({
          nome: 'NR-35',
          user_id: USER_ID,
          company_id: 'tenant-malicioso',
        } as never),
      ).rejects.toThrow(BadRequestException);
    });

    it('persiste com company_id do tenant autenticado, não do payload', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.save.mockResolvedValueOnce(makeTraining());

      await service.create({
        nome: 'NR-35',
        user_id: USER_ID,
      } as never);

      const saved = trainingsRepository.create.mock.calls[0][0];
      expect(saved.company_id).toBe(COMPANY_ID);
    });
  });

  describe('update — validação de datas', () => {
    it('rejeita company_id forjado no payload de atualização', async () => {
      const { service, trainingsRepository } = makeService();
      const dto = Object.assign(new UpdateTrainingDto(), {
        company_id: 'tenant-forjado',
      });

      await expect(service.update('training-uuid-1', dto)).rejects.toThrow(
        'company_id não é permitido no payload',
      );
      expect(trainingsRepository.findOne).not.toHaveBeenCalled();
    });

    it('lança BadRequestException quando nova data_vencimento < data_conclusao existente', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.findOne.mockResolvedValueOnce(
        makeTraining({ data_conclusao: '2025-06-01' as unknown as Date }),
      );

      await expect(
        service.update('training-uuid-1', {
          data_vencimento: '2025-05-01',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('lança BadRequestException quando nova data_conclusao > data_vencimento existente', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.findOne.mockResolvedValueOnce(
        makeTraining({ data_vencimento: '2025-06-01' as unknown as Date }),
      );

      await expect(
        service.update('training-uuid-1', {
          data_conclusao: '2025-07-01',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    describe('conferência de row_version (F20)', () => {
      it('trava a linha (FOR UPDATE) e só então grava', async () => {
        const { service, trainingsRepository } = makeService();
        trainingsRepository.findOne.mockResolvedValue(
          makeTraining({ row_version: 4 }),
        );

        await service.update('training-uuid-1', { nome: 'Novo nome' });

        // 1ª chamada: leitura do serviço; 2ª: leitura com lock do guard.
        expect(trainingsRepository.findOne).toHaveBeenLastCalledWith(
          expect.objectContaining({
            where: { id: 'training-uuid-1' },
            select: { id: true, row_version: true },
            lock: { mode: 'pessimistic_write' },
          }),
        );
        expect(trainingsRepository.save).toHaveBeenCalledTimes(1);
      });

      it('409 e nada gravado quando um attachPdf (ou outra edição) confirmou depois da leitura', async () => {
        const { service, trainingsRepository } = makeService();
        trainingsRepository.findOne
          .mockResolvedValueOnce(makeTraining({ row_version: 4 }))
          // leitura com lock: a linha já está na versão 5
          .mockResolvedValueOnce({ id: 'training-uuid-1', row_version: 5 });

        await expect(
          service.update('training-uuid-1', { nome: 'Novo nome' }),
        ).rejects.toBeInstanceOf(StaleEntityVersionException);

        expect(trainingsRepository.save).not.toHaveBeenCalled();
      });

      it('um payload com row_version não engana a conferência', async () => {
        const { service, trainingsRepository } = makeService();
        trainingsRepository.findOne
          .mockResolvedValueOnce(makeTraining({ row_version: 4 }))
          .mockResolvedValueOnce({ id: 'training-uuid-1', row_version: 5 });

        await expect(
          service.update('training-uuid-1', {
            nome: 'Novo nome',
            row_version: 5,
          } as never),
        ).rejects.toBeInstanceOf(StaleEntityVersionException);
      });
    });

    it('aceita atualização quando datas são válidas', async () => {
      const { service, trainingsRepository } = makeService();
      // A mesma linha atende a leitura inicial e a leitura com lock do guard.
      trainingsRepository.findOne.mockResolvedValue(makeTraining());
      trainingsRepository.save.mockResolvedValueOnce(
        makeTraining({ nome: 'NR-35 Atualizado' }),
      );

      await expect(
        service.update('training-uuid-1', {
          nome: 'NR-35 Atualizado',
          data_vencimento: '2027-01-01',
        }),
      ).resolves.toBeDefined();
    });

    it('aceita atualização sem datas (campos omitidos)', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.findOne.mockResolvedValue(makeTraining());
      trainingsRepository.save.mockResolvedValueOnce(
        makeTraining({ nome: 'NR-35 Atualizado' }),
      );

      await expect(
        service.update('training-uuid-1', {
          nome: 'NR-35 Atualizado',
        }),
      ).resolves.toBeDefined();
    });

    it('lança NotFoundException quando treinamento não existe', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.findOne.mockResolvedValueOnce(null);

      await expect(
        service.update('inexistente', { nome: 'X' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('update — certificado (PDF) final emitido (F19)', () => {
    it('recusa a edição sem travar nem gravar nada', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.findOne.mockResolvedValue(
        makeTraining({ pdf_file_key: 'documents/t-1.pdf', row_version: 4 }),
      );

      await expect(
        service.update('training-uuid-1', { nome: 'Novo nome' }),
      ).rejects.toThrow(
        'Treinamento com certificado (PDF) final emitido não pode ser editado.',
      );

      // Só a leitura inicial: nenhuma leitura com lock e nenhum `save`.
      expect(trainingsRepository.findOne).toHaveBeenCalledTimes(1);
      expect(trainingsRepository.save).not.toHaveBeenCalled();
    });

    it('recusa também a alteração só dos campos de auditoria', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.findOne.mockResolvedValue(
        makeTraining({ pdf_file_key: 'documents/t-1.pdf' }),
      );

      await expect(
        service.update('training-uuid-1', { notas_auditoria: 'Revisado' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(trainingsRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('bloqueio por treinamento vencido já renovado (F19)', () => {
    const expired = (userId: string, id: string) =>
      makeTraining({
        id,
        user_id: userId,
        data_conclusao: '2024-01-10' as unknown as Date,
        data_vencimento: '2025-01-10' as unknown as Date,
        bloqueia_operacao_quando_vencido: true,
      });
    const renewed = (userId: string) =>
      makeTraining({
        id: `renewed-${userId}`,
        user_id: userId,
        data_conclusao: '2025-01-05' as unknown as Date,
        data_vencimento: '2099-01-05' as unknown as Date,
        bloqueia_operacao_quando_vencido: true,
      });

    it('findBlockingUsers não lista quem já renovou o treinamento', async () => {
      const { service, trainingsRepository, queryBuilderBase } = makeService();
      const renewedUser = expired('user-renovou', 't-1');
      const blockedUser = expired('user-vencido', 't-2');
      queryBuilderBase.getMany.mockResolvedValueOnce([
        renewedUser,
        blockedUser,
      ]);
      trainingsRepository.find.mockResolvedValueOnce([
        renewedUser,
        blockedUser,
        renewed('user-renovou'),
      ]);

      const result = await service.findBlockingUsers();

      expect(result).toHaveLength(1);
      expect(result[0]?.blockingTrainings).toEqual([blockedUser]);
      expect(trainingsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ company_id: COMPANY_ID }) as unknown,
        }),
      );
    });

    it('findBlockingUsers não consulta substitutos quando ninguém está vencido', async () => {
      const { service, trainingsRepository } = makeService();

      await expect(service.findBlockingUsers()).resolves.toEqual([]);
      expect(trainingsRepository.find).not.toHaveBeenCalled();
    });

    it('getComplianceByUser considera em dia quem renovou', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.find.mockResolvedValueOnce([
        expired(USER_ID, 't-1'),
        renewed(USER_ID),
      ]);

      await expect(service.getComplianceByUser(USER_ID)).resolves.toMatchObject(
        {
          isCompliant: true,
          totalTrainings: 2,
          expiredCount: 0,
          expiredTrainings: [],
        },
      );
    });
  });

  describe('create — isolamento de usuário por scope', () => {
    it('permite criar treinamento para qualquer usuário quando scope é company-wide', async () => {
      const { service, trainingsRepository } = makeService({
        companyWideAccess: true,
      });
      trainingsRepository.save.mockResolvedValueOnce(makeTraining());

      await expect(
        service.create({ nome: 'NR-35', user_id: USER_ID } as never),
      ).resolves.toBeDefined();
    });

    it('rejeita usuário de outro tenant mesmo com scope company-wide', async () => {
      const foreignUserId = 'user-from-another-company';
      const { service, trainingsRepository, userRepo } = makeService({
        companyWideAccess: true,
      });
      userRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        service.create({
          nome: 'NR-35',
          user_id: foreignUserId,
          data_conclusao: '2025-01-01',
          data_vencimento: '2026-01-01',
        }),
      ).rejects.toThrow(NotFoundException);

      expect(userRepo.findOne).toHaveBeenCalledWith({
        where: { id: foreignUserId, company_id: COMPANY_ID },
        select: { id: true },
      });
      expect(trainingsRepository.save).not.toHaveBeenCalled();
    });

    it('lança NotFoundException quando usuário não pertence à obra atual (site-scoped)', async () => {
      const { service, userRepo } = makeService({ companyWideAccess: false });
      userRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        service.create({
          nome: 'NR-35',
          user_id: 'user-de-outra-obra',
        } as never),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    it('remove treinamento existente sem PDF final via esteira de governance', async () => {
      const { service, trainingsRepository, documentGovernanceService } =
        makeService();
      const training = makeTraining();
      trainingsRepository.findOne.mockResolvedValueOnce(training);
      const softDelete = jest.fn();
      const manager = { getRepository: jest.fn(() => ({ softDelete })) };
      documentGovernanceService.removeFinalDocumentReference.mockImplementationOnce(
        async (input: {
          removeEntityState?: (manager: unknown) => Promise<void>;
        }) => {
          await input.removeEntityState?.(manager);
        },
      );

      await service.remove(training.id);

      expect(
        documentGovernanceService.removeFinalDocumentReference,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: training.company_id,
          module: 'training',
          entityId: training.id,
        }),
      );
      expect(softDelete).toHaveBeenCalledWith(training.id);
    });

    it('bloqueia remocao de treinamento que ja tem certificado PDF emitido', async () => {
      const { service, trainingsRepository, documentGovernanceService } =
        makeService();
      const training = { ...makeTraining(), pdf_file_key: 'documents/t-1.pdf' };
      trainingsRepository.findOne.mockResolvedValueOnce(training);

      await expect(service.remove(training.id)).rejects.toThrow(
        'sem certificado',
      );
      expect(
        documentGovernanceService.removeFinalDocumentReference,
      ).not.toHaveBeenCalled();
    });

    it('lança NotFoundException ao remover treinamento inexistente', async () => {
      const { service, trainingsRepository } = makeService();
      trainingsRepository.findOne.mockResolvedValueOnce(null);

      await expect(service.remove('inexistente')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('bloqueia remoção depois de assinatura registrada', async () => {
      const {
        service,
        trainingsRepository,
        documentGovernanceService,
        signaturesService,
      } = makeService();
      const training = makeTraining({ row_version: 4 });
      trainingsRepository.findOne.mockResolvedValueOnce(training);
      signaturesService.findByDocument.mockResolvedValueOnce([{ id: 'sig-1' }]);

      await expect(service.remove(training.id)).rejects.toThrow(
        'Treinamento assinado não pode ser alterado',
      );
      expect(
        documentGovernanceService.removeFinalDocumentReference,
      ).not.toHaveBeenCalled();
    });

    it('bloqueia remoção se assinatura entrar durante a esteira transacional', async () => {
      const {
        service,
        trainingsRepository,
        documentGovernanceService,
        signaturesService,
      } = makeService();
      const training = makeTraining({ row_version: 4 });
      const softDelete = jest.fn();
      const manager = { getRepository: jest.fn(() => ({ softDelete })) };
      trainingsRepository.findOne.mockResolvedValueOnce(training);
      signaturesService.findByDocument
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'sig-1' }]);
      documentGovernanceService.removeFinalDocumentReference.mockImplementationOnce(
        async (input: {
          removeEntityState?: (manager: unknown) => Promise<void>;
        }) => {
          await input.removeEntityState?.(manager);
        },
      );

      await expect(service.remove(training.id)).rejects.toThrow(
        'Treinamento assinado não pode ser alterado',
      );
      expect(softDelete).not.toHaveBeenCalled();
    });
  });

  it('bloqueia atualização depois de assinatura registrada', async () => {
    const { service, trainingsRepository, signaturesService } = makeService();
    const training = makeTraining({ row_version: 4 });
    trainingsRepository.findOne
      .mockResolvedValueOnce(training)
      .mockResolvedValueOnce({ id: training.id, row_version: 4 });
    signaturesService.findByDocument.mockResolvedValueOnce([{ id: 'sig-1' }]);

    await expect(
      service.update(training.id, { nome: 'Outro treinamento' }),
    ).rejects.toThrow('Treinamento assinado não pode ser alterado');
  });
});
