import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { TrainingsService } from './trainings.service';
import { Training } from './entities/training.entity';
import { Signature } from '../signatures/entities/signature.entity';
import { UpdateTrainingDto } from './dto/update-training.dto';
import { StaleEntityVersionException } from '../../shared/database/row-version.util';

const COMPANY_ID = 'company-uuid-1';
const SITE_ID = 'site-uuid-1';
const USER_ID = 'user-uuid-1';
const TECH_LEAD_ID = 'tech-lead-uuid-1';
const CAPTURER_ID = 'tst-capturer-uuid-1';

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
    row_version: 1,
    ...overrides,
  }) as Training;

const makeService = (opts: { companyWideAccess?: boolean } = {}) => {
  const { companyWideAccess = true } = opts;

  const userRepo = { findOne: jest.fn().mockResolvedValue({ id: USER_ID }) };
  const signatureRepo = {
    find: jest.fn().mockResolvedValue([]),
  };
  // `Training` resolve para o repositório de treinamentos (leitura com lock de
  // `row_version` e `save` da gravação); `Signature` para assinaturas; as demais
  // entities, para o de usuários. Declarado antes de `manager` e preenchido logo abaixo.
  const trainingsRepositoryRef: { current?: unknown } = {};
  const manager: {
    getRepository: jest.Mock;
    transaction: jest.Mock;
  } = {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === Training) return trainingsRepositoryRef.current;
      if (entity === Signature) return signatureRepo;
      return userRepo;
    }),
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
    findByDocument: jest.fn().mockResolvedValue(null),
    findByEntityId: jest.fn().mockResolvedValue(null),
    upsertFromEntityEvent: jest.fn().mockResolvedValue(undefined),
  };
  const signaturesService = {
    findByDocument: jest.fn().mockResolvedValue([]),
    findSignerIds: jest.fn().mockResolvedValue(new Set<string>()),
    createWithManager: jest.fn((input: { user_id: string; type: string }) =>
      Promise.resolve({
        id: `sig-${input.user_id}`,
        user_id: input.user_id,
        type: input.type,
        signature_data_key: null,
      }),
    ),
    removeByDocumentSystem: jest.fn().mockResolvedValue({
      removedCount: 1,
      evidenceFiles: [],
    }),
    cleanupRemovedSignatureEvidence: jest.fn().mockResolvedValue(undefined),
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
    signatureRepo,
    manager,
    queryBuilderBase,
    documentGovernanceService,
    documentRegistryService,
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
      trainingsRepository.findOne.mockResolvedValueOnce(makeTraining());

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
      trainingsRepository.findOne.mockResolvedValueOnce(makeTraining());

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
      trainingsRepository.findOne.mockResolvedValueOnce(makeTraining());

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
      trainingsRepository.findOne.mockResolvedValueOnce(makeTraining());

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

        // 1ª chamada: leitura do serviço; 2ª: leitura com lock do guard; 3ª: recarga pós-save.
        expect(trainingsRepository.findOne).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            where: { id: 'training-uuid-1' },
            select: { id: true, row_version: true },
            lock: { mode: 'pessimistic_write' },
          }),
        );
        expect(trainingsRepository.save).toHaveBeenCalledTimes(1);
        expect(
          trainingsRepository.findOne.mock.invocationCallOrder[1],
        ).toBeLessThan(trainingsRepository.save.mock.invocationCallOrder[0]);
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

    it('getComplianceByUser não diz "em dia" para quem não existe ou é de outra obra', async () => {
      const { service, userRepo } = makeService({ companyWideAccess: false });
      userRepo.findOne.mockResolvedValueOnce(null);

      await expect(service.getComplianceByUser(USER_ID)).rejects.toThrow(
        NotFoundException,
      );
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

  describe('vencimento em 10 de janeiro, no horário do Brasil', () => {
    const due = (overrides: Partial<Training> = {}) =>
      makeTraining({
        user_id: USER_ID,
        data_conclusao: new Date('2026-01-10T00:00:00.000Z'),
        data_vencimento: new Date('2027-01-10T00:00:00.000Z'),
        bloqueia_operacao_quando_vencido: true,
        ...overrides,
      });

    afterEach(() => {
      jest.useRealTimers();
    });

    it.each([
      ['21h30 do dia 9', '2027-01-10T00:30:00.000Z', true],
      ['8h do dia 10', '2027-01-10T11:00:00.000Z', true],
      ['22h30 do dia 10', '2027-01-11T01:30:00.000Z', true],
      ['0h30 do dia 11', '2027-01-11T03:30:00.000Z', false],
      ['8h do dia 11', '2027-01-11T11:00:00.000Z', false],
    ])('às %s, em dia: %s → %s', async (_label, instant, isCompliant) => {
      jest.useFakeTimers({ now: new Date(instant) });
      const { service, trainingsRepository } = makeService();
      trainingsRepository.find.mockResolvedValueOnce([due()]);

      await expect(service.getComplianceByUser(USER_ID)).resolves.toMatchObject(
        { isCompliant, expiredCount: isCompliant ? 0 : 1 },
      );
    });

    it('renovação que venceu ontem e não bloqueia deixa de encobrir o vencido', async () => {
      const older = due({
        id: 'older',
        data_vencimento: new Date('2027-01-05T00:00:00.000Z'),
      });
      const renewal = due({
        id: 'renewal',
        bloqueia_operacao_quando_vencido: false,
      });
      const blockedAt = async (instant: string) => {
        jest.useFakeTimers({ now: new Date(instant) });
        const { service, trainingsRepository, queryBuilderBase } =
          makeService();
        queryBuilderBase.getMany.mockResolvedValueOnce([older]);
        trainingsRepository.find.mockResolvedValueOnce([older, renewal]);
        return (await service.findBlockingUsers()).length;
      };

      await expect(blockedAt('2027-01-11T01:30:00.000Z')).resolves.toBe(0);
      await expect(blockedAt('2027-01-11T11:00:00.000Z')).resolves.toBe(1);
    });
  });

  describe('create — isolamento de usuário por scope', () => {
    it('permite criar treinamento para qualquer usuário quando scope é company-wide', async () => {
      const { service, trainingsRepository } = makeService({
        companyWideAccess: true,
      });
      trainingsRepository.save.mockResolvedValueOnce(makeTraining());
      trainingsRepository.findOne.mockResolvedValueOnce(makeTraining());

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
    expect(signaturesService.findByDocument).toHaveBeenCalledWith(
      training.id,
      'TRAINING',
    );
  });

  describe('assinaturas dedicadas (PUT /trainings/:id/signatures) e reset de assinatura', () => {
    it('grava assinaturas do trabalhador e do responsável técnico via createWithManager com a pessoa como signatária', async () => {
      const { service, trainingsRepository, signaturesService, manager } =
        makeService();
      const training = makeTraining({
        responsavel_tecnico_id: TECH_LEAD_ID,
      });
      trainingsRepository.findOne.mockResolvedValue(training);

      const result = await service.replaceSignatures(
        training.id,
        {
          signatures: [
            {
              user_id: USER_ID,
              signature_data: 'data:image/png;base64,WORKER',
              type: 'drawn',
            },
            {
              user_id: TECH_LEAD_ID,
              signature_data: '1234',
              type: 'hmac',
              pin: '1234',
            },
          ],
        },
        CAPTURER_ID,
      );

      expect(result).toMatchObject({
        entityId: training.id,
        replaced: 2,
      });
      expect(signaturesService.createWithManager).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          document_id: training.id,
          document_type: 'TRAINING',
          user_id: USER_ID,
          signer_user_id: USER_ID,
          type: 'drawn',
          signature_data: 'data:image/png;base64,WORKER',
        }),
        CAPTURER_ID,
        manager,
        USER_ID,
      );
      expect(signaturesService.createWithManager).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          document_id: training.id,
          document_type: 'TRAINING',
          user_id: TECH_LEAD_ID,
          signer_user_id: TECH_LEAD_ID,
          type: 'hmac',
          signature_data: 'HMAC_PENDING',
          pin: '1234',
        }),
        CAPTURER_ID,
        manager,
        TECH_LEAD_ID,
      );
    });

    it('recusa signatário que não é nem o trabalhador nem o responsável técnico', async () => {
      const { service, trainingsRepository, signaturesService } = makeService();
      trainingsRepository.findOne.mockResolvedValue(
        makeTraining({ responsavel_tecnico_id: TECH_LEAD_ID }),
      );

      await expect(
        service.replaceSignatures(
          'training-uuid-1',
          {
            signatures: [
              {
                user_id: 'terceiro-uuid',
                signature_data: 'data:image/png;base64,AAAA',
                type: 'drawn',
              },
            ],
          },
          CAPTURER_ID,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(signaturesService.createWithManager).not.toHaveBeenCalled();
    });

    it('permite adicionar a assinatura do responsável técnico sem sobrescrever a do trabalhador já gravada, mas recusa reescrever quem já assinou', async () => {
      const { service, trainingsRepository, signatureRepo, signaturesService } =
        makeService();
      trainingsRepository.findOne.mockResolvedValue(
        makeTraining({ responsavel_tecnico_id: TECH_LEAD_ID }),
      );
      signatureRepo.find.mockResolvedValue([
        { id: 'sig-worker', user_id: USER_ID, signature_data_key: null },
      ]);

      await expect(
        service.replaceSignatures(
          'training-uuid-1',
          {
            signatures: [
              {
                user_id: USER_ID,
                signature_data: 'data:image/png;base64,NEW',
                type: 'drawn',
              },
            ],
          },
          CAPTURER_ID,
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      const added = await service.replaceSignatures(
        'training-uuid-1',
        {
          signatures: [
            {
              user_id: TECH_LEAD_ID,
              signature_data: 'data:image/png;base64,TECH',
              type: 'drawn',
            },
          ],
        },
        CAPTURER_ID,
      );
      expect(added.replaced).toBe(1);
      expect(signaturesService.createWithManager).toHaveBeenCalledTimes(1);
    });

    it('recusa assinar treinamento com PDF final emitido', async () => {
      const { service, trainingsRepository, signaturesService } = makeService();
      trainingsRepository.findOne.mockResolvedValue(
        makeTraining({ pdf_file_key: 'documents/company-1/t-1.pdf' }),
      );

      await expect(
        service.replaceSignatures(
          'training-uuid-1',
          {
            signatures: [
              {
                user_id: USER_ID,
                signature_data: 'data:image/png;base64,AAAA',
                type: 'drawn',
              },
            ],
          },
          CAPTURER_ID,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(signaturesService.createWithManager).not.toHaveBeenCalled();
    });

    it('permite alterar os quatro campos de auditoria em treinamento assinado sem resetar assinaturas', async () => {
      const { service, trainingsRepository, signaturesService } = makeService();
      const training = makeTraining({ row_version: 4 });
      trainingsRepository.findOne
        .mockResolvedValueOnce(training)
        .mockResolvedValueOnce({ id: training.id, row_version: 4 })
        .mockResolvedValueOnce(training);
      signaturesService.findByDocument.mockResolvedValue([
        { id: 'sig-1', user_id: USER_ID },
      ]);

      await expect(
        service.update(training.id, {
          auditado_por_id: 'auditor-uuid-1',
          data_auditoria: '2026-12-20',
          resultado_auditoria: 'Conforme',
          notas_auditoria: 'Auditoria concluída.',
        }),
      ).resolves.toBeDefined();

      expect(signaturesService.removeByDocumentSystem).not.toHaveBeenCalled();
      expect(trainingsRepository.save).toHaveBeenCalledTimes(1);
    });

    it('exige confirm_signature_reset: true ao alterar campo assinado e faz soft-delete na mesma transação quando confirmado', async () => {
      const { service, trainingsRepository, signaturesService, manager } =
        makeService();
      const training = makeTraining({ row_version: 4 });
      trainingsRepository.findOne
        .mockResolvedValueOnce(training)
        .mockResolvedValueOnce(training)
        .mockResolvedValueOnce({ id: training.id, row_version: 4 })
        .mockResolvedValueOnce(
          makeTraining({ row_version: 5, local_realizacao: 'Novo local' }),
        );
      signaturesService.findByDocument.mockResolvedValue([
        { id: 'sig-1', user_id: USER_ID },
      ]);
      const evidence = [
        { id: 'sig-1', signature_data_key: 'documents/c1/sig-1.dat' },
      ];
      signaturesService.removeByDocumentSystem.mockResolvedValueOnce({
        removedCount: 1,
        evidenceFiles: evidence,
      });

      let rejectedError: unknown;
      try {
        await service.update(training.id, { local_realizacao: 'Novo local' });
      } catch (err) {
        rejectedError = err;
      }
      expect(rejectedError).toBeInstanceOf(BadRequestException);
      const response = (rejectedError as BadRequestException).getResponse() as {
        signatureResetReasons?: unknown;
        details?: { signatureResetReasons?: string[] };
      };
      expect(response.signatureResetReasons).toBeUndefined();
      expect(response.details).toEqual({
        signatureResetReasons: ['local_realizacao_changed'],
      });
      expect(signaturesService.removeByDocumentSystem).not.toHaveBeenCalled();

      await service.update(training.id, {
        local_realizacao: 'Novo local',
        confirm_signature_reset: true,
      });

      expect(signaturesService.removeByDocumentSystem).toHaveBeenCalledWith(
        manager,
        training.id,
        'TRAINING',
        expect.objectContaining({ companyId: COMPANY_ID }),
      );
      expect(
        signaturesService.cleanupRemovedSignatureEvidence,
      ).toHaveBeenCalledWith(evidence, training.id);
    });

    it.each(['responsavel_tecnico_id', 'auditado_por_id'])(
      'recusa %s de outra empresa ao criar e ao editar treinamento',
      async (field) => {
        const { service, userRepo, trainingsRepository } = makeService();
        userRepo.findOne
          .mockResolvedValueOnce({ id: USER_ID })
          .mockResolvedValue(null);

        await expect(
          service.create({
            nome: 'NR-35',
            user_id: USER_ID,
            data_conclusao: '2026-01-01',
            data_vencimento: '2027-01-01',
            [field]: 'de-outra-empresa',
          }),
        ).rejects.toThrow(NotFoundException);

        trainingsRepository.findOne.mockResolvedValueOnce(makeTraining());
        await expect(
          service.update('training-uuid-1', { [field]: 'de-outra-empresa' }),
        ).rejects.toThrow(NotFoundException);
        expect(trainingsRepository.save).not.toHaveBeenCalled();
      },
    );

    it('edita o treinamento cujo auditor já saiu da empresa', async () => {
      const { service, userRepo, trainingsRepository } = makeService();
      const training = makeTraining({ auditado_por_id: 'auditor-que-saiu' });
      trainingsRepository.findOne.mockResolvedValue(training);
      userRepo.findOne.mockResolvedValue(null);

      await service.update(training.id, {
        nome: 'NR-35 revisado',
        auditado_por_id: 'auditor-que-saiu',
      });

      expect(trainingsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ nome: 'NR-35 revisado' }),
      );
    });

    it('retorna certificate_readiness em findOne usando a função única de NR-1', async () => {
      const { service, trainingsRepository, signaturesService } = makeService();
      trainingsRepository.findOne.mockResolvedValueOnce(
        makeTraining({
          user: { id: USER_ID, nome: 'Trabalhador Sintético' } as never,
          conteudo_programatico: 'Conteúdo NR-35',
          local_realizacao: 'Sala 1',
          instrutores: [{ nome: 'Instrutor', qualificacao: 'Eng. SST' }],
          responsavel_tecnico_id: TECH_LEAD_ID,
          responsavel_tecnico: { id: TECH_LEAD_ID, nome: 'RT' } as never,
        }),
      );
      signaturesService.findSignerIds.mockResolvedValueOnce(
        new Set([USER_ID, TECH_LEAD_ID]),
      );

      const found = await service.findOne('training-uuid-1');

      expect(found.certificate_readiness).toEqual({
        eligibleForCertificate: true,
        missingFields: [],
        documentTitle: 'CERTIFICADO DE TREINAMENTO',
        notice: null,
      });
    });

    it('recarrega o treinamento com user em create() para não acusar falta de Nome do trabalhador', async () => {
      const { service, trainingsRepository } = makeService();
      const savedWithoutUser = makeTraining({ user: undefined });
      const reloadedWithUser = makeTraining({
        user: { id: USER_ID, nome: 'Trabalhador Sintético' } as never,
      });
      trainingsRepository.save.mockResolvedValueOnce(savedWithoutUser);
      trainingsRepository.findOne.mockResolvedValueOnce(reloadedWithUser);

      const created = await service.create({
        nome: 'NR-35 Trabalho em Altura',
        user_id: USER_ID,
        data_conclusao: '2026-01-01',
        data_vencimento: '2027-01-01',
      });

      expect(created.user?.nome).toBe('Trabalhador Sintético');
      expect(created.certificate_readiness?.missingFields).not.toContain(
        'Nome do trabalhador',
      );
    });

    it('recarrega o treinamento em update() ao trocar user_id e remove responsavel_tecnico com delete ao trocar RT de A para B', async () => {
      const { service, trainingsRepository } = makeService();
      const otherWorkerId = 'user-uuid-2';
      const techLeadBId = 'tech-lead-uuid-2';
      const initialTraining = Object.assign(
        new Training(),
        makeTraining({
          row_version: 4,
          user: { id: USER_ID, nome: 'Trabalhador A' } as never,
          responsavel_tecnico_id: TECH_LEAD_ID,
          responsavel_tecnico: { id: TECH_LEAD_ID, nome: 'RT A' } as never,
        }),
      );
      const reloadedAfterSave = makeTraining({
        row_version: 5,
        user_id: otherWorkerId,
        user: { id: otherWorkerId, nome: 'Trabalhador B' } as never,
        responsavel_tecnico_id: techLeadBId,
        responsavel_tecnico: { id: techLeadBId, nome: 'RT B' } as never,
      });
      let savedArgHasOwnTechLeadRelation: boolean | undefined;
      trainingsRepository.save.mockImplementationOnce((entity: Training) => {
        savedArgHasOwnTechLeadRelation = 'responsavel_tecnico' in entity;
        return Promise.resolve({ ...entity });
      });
      trainingsRepository.findOne
        .mockResolvedValueOnce(initialTraining)
        .mockResolvedValueOnce({ id: initialTraining.id, row_version: 4 })
        .mockResolvedValueOnce(reloadedAfterSave);

      const updated = await service.update(initialTraining.id, {
        user_id: otherWorkerId,
        responsavel_tecnico_id: techLeadBId,
      });

      expect(savedArgHasOwnTechLeadRelation).toBe(false);
      expect(updated.responsavel_tecnico_id).toBe(techLeadBId);
      expect(updated.user?.nome).toBe('Trabalhador B');
      expect(updated.certificate_readiness?.missingFields).not.toContain(
        'Nome do trabalhador',
      );
    });

    it('replaceSignatures trava com lockAndAssertRowVersion e responde 409 se row_version mudou entre a leitura e a transação', async () => {
      const { service, trainingsRepository, signaturesService } = makeService();
      const training = makeTraining({
        row_version: 4,
        responsavel_tecnico_id: TECH_LEAD_ID,
      });
      trainingsRepository.findOne
        .mockResolvedValueOnce(training)
        .mockResolvedValueOnce({ id: training.id, row_version: 5 });

      await expect(
        service.replaceSignatures(
          training.id,
          {
            signatures: [
              {
                user_id: USER_ID,
                signature_data: 'data:image/png;base64,WORKER',
                type: 'drawn',
              },
            ],
          },
          CAPTURER_ID,
        ),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);

      expect(trainingsRepository.findOne).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { id: training.id },
          select: { id: true, row_version: true },
          lock: { mode: 'pessimistic_write' },
        }),
      );
      expect(signaturesService.createWithManager).not.toHaveBeenCalled();
    });
  });
});
