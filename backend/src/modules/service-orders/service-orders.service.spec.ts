import { BadRequestException, NotFoundException } from '@nestjs/common';
import { QueryFailedError, Repository } from 'typeorm';
import { ServiceOrdersService } from './service-orders.service';
import { ServiceOrder } from './entities/service-order.entity';
import { StaleEntityVersionException } from '../../shared/database/row-version.util';
import { TenantService } from '../../shared/tenant/tenant.service';
import { User } from '../users/entities/user.entity';
import { Site } from '../sites/entities/site.entity';
import * as documentNumberRetry from '../../shared/utils/document-number-retry.util';

describe('ServiceOrdersService', () => {
  let service: ServiceOrdersService;
  let lockRepository: { findOne: jest.Mock; save: jest.Mock };
  let usersRepository: { findOne: jest.Mock };
  let repository: {
    count: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    remove: jest.Mock;
    softDelete: jest.Mock;
    createQueryBuilder: jest.Mock;
  };

  beforeEach(() => {
    const mockQr = {
      connect: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
    };

    const defaultQb = {
      withDeleted: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      setQueryRunner: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      getMany: jest.fn().mockResolvedValue([]),
    };

    repository = {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((input: Partial<ServiceOrder>) => input),
      save: jest.fn((input: Partial<ServiceOrder>) =>
        Promise.resolve(input as ServiceOrder),
      ),
      findOne: jest.fn(),
      remove: jest.fn(),
      softDelete: jest.fn(),
      createQueryBuilder: jest.fn().mockReturnValue(defaultQb),
    };

    // Gravação do `update`/`updateStatus` (guard de row_version): leitura com
    // lock + `save` pelo repositório do manager da transação.
    lockRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn((input: unknown) => Promise.resolve(input)),
    };
    usersRepository = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    (repository as unknown as { manager: unknown }).manager = {
      getRepository: jest.fn((entity: unknown) =>
        entity === User ? usersRepository : lockRepository,
      ),
      transaction: jest.fn((callback: (manager: unknown) => unknown) =>
        callback({ getRepository: () => lockRepository }),
      ),
      connection: {
        createQueryRunner: jest.fn().mockReturnValue(mockQr),
      },
    };

    service = new ServiceOrdersService(
      repository as unknown as Repository<ServiceOrder>,
      {
        getTenantId: jest.fn(() => 'company-1'),
        run: jest.fn((_context: unknown, callback: () => unknown) =>
          callback(),
        ),
      } as unknown as TenantService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  const baseDto = {
    titulo: 'OS teste',
    descricao_atividades: 'Descricao',
    data_emissao: '2026-03-20',
  };

  it('rejects a responsible user outside the authenticated tenant on create', async () => {
    const foreignUserId = 'user-from-another-tenant';

    await expect(
      service.create({ ...baseDto, responsavel_id: foreignUserId }),
    ).rejects.toThrow(NotFoundException);

    expect(usersRepository.findOne).toHaveBeenCalledWith({
      where: { id: foreignUserId, company_id: 'company-1' },
      select: { id: true },
    });
  });

  it('rejects a responsible user outside the authenticated tenant on update', async () => {
    const foreignUserId = 'user-from-another-tenant';
    repository.findOne.mockResolvedValueOnce({
      id: 'os-1',
      company_id: 'company-1',
      site_id: 'site-1',
      row_version: 1,
    });
    lockRepository.findOne.mockResolvedValueOnce({
      id: 'os-1',
      row_version: 1,
    });

    await expect(
      service.update('os-1', { responsavel_id: foreignUserId }),
    ).rejects.toThrow(NotFoundException);

    expect(usersRepository.findOne).toHaveBeenCalledWith({
      where: { id: foreignUserId, company_id: 'company-1' },
      select: { id: true },
    });
    expect(lockRepository.save).not.toHaveBeenCalled();
  });

  /**
   * Imita o filtro que o TypeORM aplica às consultas de entidades com
   * `@DeleteDateColumn`: linhas excluídas só aparecem com `withDeleted()`.
   */
  const numerosQueryBuilder = (numeros: string[], excluidos: string[] = []) => {
    let incluiExcluidos = false;
    const qb = {
      withDeleted: jest.fn(),
      setQueryRunner: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(() =>
        Promise.resolve(
          [...numeros, ...(incluiExcluidos ? excluidos : [])].map((numero) => ({
            numero,
          })),
        ),
      ),
    };
    qb.withDeleted.mockImplementation(() => {
      incluiExcluidos = true;
      return qb;
    });
    return qb;
  };

  const mockExistingNumeros = (numeros: string[], excluidos?: string[]) =>
    repository.createQueryBuilder.mockReturnValueOnce(
      numerosQueryBuilder(numeros, excluidos),
    );

  it('não reutiliza o número de uma OS excluída logicamente', async () => {
    jest
      .useFakeTimers()
      .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());
    mockExistingNumeros(['OS-202603-001'], ['OS-202603-002']);

    const result = await service.create(baseDto);

    expect(result.numero).toBe('OS-202603-003');
  });

  it('numera considerando as outras obras, sem ampliar o escopo da gravação (F21)', async () => {
    jest
      .useFakeTimers()
      .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());
    const tenantService = new TenantService();
    const siteUser = {
      companyId: 'company-1',
      isSuperAdmin: false,
      userId: 'tst-obra-b',
      siteId: 'obra-b',
      siteScope: 'single' as const,
    };
    // RLS por obra: a OS da obra A só é lida com visão da empresa inteira.
    repository.createQueryBuilder.mockReturnValueOnce({
      ...numerosQueryBuilder([]),
      getRawMany: jest.fn(() =>
        Promise.resolve(
          tenantService.getContext()?.siteScope === 'all'
            ? [{ numero: 'OS-202603-005' }]
            : [],
        ),
      ),
      withDeleted: jest.fn().mockReturnThis(),
    });
    let contextAtSave: unknown;
    repository.save.mockImplementationOnce((input: Partial<ServiceOrder>) => {
      contextAtSave = tenantService.getContext();
      return Promise.resolve(input as ServiceOrder);
    });
    const siteScopedService = new ServiceOrdersService(
      repository as unknown as Repository<ServiceOrder>,
      tenantService,
    );

    const result = await tenantService.run(siteUser, () =>
      siteScopedService.create(baseDto),
    );

    expect(result.numero).toBe('OS-202603-006');
    expect(result.site_id).toBe('obra-b');
    expect(contextAtSave).toBe(siteUser);
  });

  it('gera numero sequencial por mes com base no maior numero existente', async () => {
    jest
      .useFakeTimers()
      .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());
    mockExistingNumeros(['OS-202603-003', 'OS-202603-005', 'OS-202603-004']);

    const result = await service.create(baseDto);

    expect(result.numero).toBe('OS-202603-006');
  });

  it('continua a sequência depois da 999ª OS do mês, sem recalcular um número já existente', async () => {
    // Em ordem lexicográfica '999' > '1000'; o máximo precisa ser numérico.
    jest
      .useFakeTimers()
      .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());
    mockExistingNumeros(['OS-202603-998', 'OS-202603-999', 'OS-202603-1000']);

    const result = await service.create(baseDto);

    expect(result.numero).toBe('OS-202603-1001');
  });

  it('ignora números com sufixo não numérico em vez de quebrar a geração', async () => {
    jest
      .useFakeTimers()
      .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());
    mockExistingNumeros(['OS-202603-IMPORTADA', 'OS-202603-002']);

    const result = await service.create(baseDto);

    expect(result.numero).toBe('OS-202603-003');
  });

  it('começa em 001 quando não há OS no mês', async () => {
    jest
      .useFakeTimers()
      .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());

    const result = await service.create(baseDto);

    expect(result.numero).toBe('OS-202603-001');
  });

  it('rejeita company_id forjado no payload de criação', async () => {
    await expect(
      service.create({
        titulo: 'OS teste',
        descricao_atividades: 'Descricao',
        data_emissao: '2026-03-20',
        company_id: 'tenant-forjado',
      } as never),
    ).rejects.toThrow('company_id não é permitido no payload');

    expect(repository.createQueryBuilder).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
  });

  describe('colisão do número gerado (criações simultâneas)', () => {
    const duplicateError = () =>
      new QueryFailedError('INSERT', [], {
        code: '23505',
        constraint: 'UQ_service_orders_company_numero_active',
      } as never);

    let waitBeforeRetry: jest.SpyInstance;

    beforeEach(() => {
      jest
        .useFakeTimers()
        .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());
      waitBeforeRetry = jest
        .spyOn(documentNumberRetry, 'waitBeforeDocumentNumberRetry')
        .mockResolvedValue(undefined);
    });

    afterEach(() => {
      waitBeforeRetry.mockRestore();
    });

    it('recalcula o número e conclui quando outra criação ocupou o mesmo valor', async () => {
      // 1ª leitura: máximo 005 → tenta 006; outra requisição grava 006 antes.
      // 2ª leitura já enxerga 006 → tenta 007.
      const qbFirst = numerosQueryBuilder(['OS-202603-005']);
      const qbSecond = numerosQueryBuilder(['OS-202603-005', 'OS-202603-006']);
      repository.createQueryBuilder
        .mockReturnValueOnce(qbFirst)
        .mockReturnValueOnce(qbSecond);
      repository.save.mockRejectedValueOnce(duplicateError());

      const result = await service.create(baseDto);

      expect(result.numero).toBe('OS-202603-007');
      expect(repository.save).toHaveBeenCalledTimes(2);
    });

    it('desiste depois de esgotar as tentativas com uma mensagem que não culpa o usuário', async () => {
      repository.save.mockRejectedValue(duplicateError());

      await expect(service.create(baseDto)).rejects.toThrow(
        'Não foi possível gerar um número único para a ordem de serviço. Tente novamente.',
      );
      expect(repository.save).toHaveBeenCalledTimes(
        documentNumberRetry.DOCUMENT_NUMBER_MAX_ATTEMPTS,
      );
      // A random pause between attempts keeps simultaneous creations from
      // colliding again in lockstep (none after the last attempt).
      expect(waitBeforeRetry).toHaveBeenCalledTimes(
        documentNumberRetry.DOCUMENT_NUMBER_MAX_ATTEMPTS - 1,
      );
    });

    it('não retenta erros que não são de número duplicado', async () => {
      repository.save.mockRejectedValue(new Error('connection reset'));

      await expect(service.create(baseDto)).rejects.toThrow('connection reset');
      expect(repository.save).toHaveBeenCalledTimes(1);
    });
  });

  describe('conferência de row_version (F20)', () => {
    /** OS lida na versão `loadedVersion`, ativa. */
    const arrange = (loadedVersion: number) => {
      repository.findOne.mockResolvedValue({
        id: 'os-1',
        company_id: 'company-1',
        status: 'ativo',
        titulo: 'OS teste',
        row_version: loadedVersion,
      });
    };

    describe('update', () => {
      it('trava a linha (FOR UPDATE, só id e row_version) e só então grava', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'os-1',
          row_version: 4,
        });

        await service.update('os-1', { titulo: 'Novo título' });

        expect(lockRepository.findOne).toHaveBeenCalledWith({
          where: { id: 'os-1' },
          select: { id: true, row_version: true },
          lock: { mode: 'pessimistic_write' },
          loadEagerRelations: false,
        });
        expect(lockRepository.save).toHaveBeenCalledWith(
          expect.objectContaining({ titulo: 'Novo título' }),
        );
        // Não grava mais pelo repositório "solto".
        expect(repository.save).not.toHaveBeenCalled();
      });

      it('409 e nada gravado quando outra requisição alterou a OS depois da leitura', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'os-1',
          row_version: 5,
        });

        await expect(
          service.update('os-1', { titulo: 'Novo título' }),
        ).rejects.toBeInstanceOf(StaleEntityVersionException);

        expect(lockRepository.save).not.toHaveBeenCalled();
      });

      it('um payload com row_version não engana a conferência', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'os-1',
          row_version: 5,
        });

        await expect(
          service.update('os-1', {
            titulo: 'Novo título',
            row_version: 5,
          } as never),
        ).rejects.toBeInstanceOf(StaleEntityVersionException);
      });
    });

    describe('updateStatus', () => {
      it('trava a linha e grava a transição', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'os-1',
          row_version: 4,
        });

        await service.updateStatus('os-1', 'concluido');

        expect(lockRepository.save).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'concluido' }),
        );
      });

      it('409 e nada gravado quando a OS mudou depois da leitura', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'os-1',
          row_version: 5,
        });

        await expect(
          service.updateStatus('os-1', 'concluido'),
        ).rejects.toBeInstanceOf(StaleEntityVersionException);

        expect(lockRepository.save).not.toHaveBeenCalled();
      });

      it('transição inválida continua sendo recusada antes de qualquer lock', async () => {
        arrange(4);

        await expect(service.updateStatus('os-1', 'ativo')).rejects.toThrow(
          'Transição inválida',
        );

        expect(lockRepository.findOne).not.toHaveBeenCalled();
      });
    });
  });

  describe('F24 — suporte a usuários com múltiplas obras', () => {
    const makeScopedService = (siteIds: string[]) => {
      const tenantService = new TenantService();
      const ctx = {
        companyId: 'company-1',
        isSuperAdmin: false,
        userId: 'user-multi',
        siteIds,
        siteScope: 'single' as const,
      };
      const svc = new ServiceOrdersService(
        repository as unknown as Repository<ServiceOrder>,
        tenantService,
      );
      return { svc, tenantService, ctx };
    };

    it('create aceita a segunda obra autorizada sem lançar ForbiddenException', async () => {
      jest
        .useFakeTimers()
        .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());
      const { svc, tenantService, ctx } = makeScopedService([
        'obra-a',
        'obra-b',
      ]);

      const result = await tenantService.run(ctx, () =>
        svc.create({ ...baseDto, site_id: 'obra-b' }),
      );

      expect(result.site_id).toBe('obra-b');
    });

    it('create rejeita obra fora do escopo mesmo com siteIds múltiplos', async () => {
      jest
        .useFakeTimers()
        .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());
      const { svc, tenantService, ctx } = makeScopedService([
        'obra-a',
        'obra-b',
      ]);

      await expect(
        tenantService.run(ctx, () =>
          svc.create({ ...baseDto, site_id: 'obra-c' }),
        ),
      ).rejects.toThrow('Obra fora do escopo do usuário atual.');
    });

    it('update sem site_id mantém a OS na obra em que está', async () => {
      repository.findOne.mockResolvedValueOnce({
        id: 'os-99',
        company_id: 'company-1',
        site_id: 'obra-b',
        row_version: 1,
      });
      lockRepository.findOne.mockResolvedValueOnce({
        id: 'os-99',
        row_version: 1,
      });
      const { svc, tenantService, ctx } = makeScopedService([
        'obra-a',
        'obra-b',
      ]);

      const updated = await tenantService.run(ctx, () =>
        svc.update('os-99', { titulo: 'Novo título' }),
      );

      expect(updated.site_id).toBe('obra-b');
    });

    it('findOne retorna OS da segunda obra autorizada', async () => {
      repository.findOne.mockResolvedValueOnce({
        id: 'os-99',
        company_id: 'company-1',
        site_id: 'obra-b',
        row_version: 1,
      });
      const { svc, tenantService, ctx } = makeScopedService([
        'obra-a',
        'obra-b',
      ]);

      const order = await tenantService.run(ctx, () => svc.findOne('os-99'));

      expect(order.id).toBe('os-99');
    });

    it('findOne lança NotFoundException para OS de obra fora do escopo', async () => {
      repository.findOne.mockResolvedValueOnce({
        id: 'os-99',
        company_id: 'company-1',
        site_id: 'obra-c',
        row_version: 1,
      });
      const { svc, tenantService, ctx } = makeScopedService([
        'obra-a',
        'obra-b',
      ]);

      await expect(
        tenantService.run(ctx, () => svc.findOne('os-99')),
      ).rejects.toThrow('não encontrada');
    });

    it('findPaginated aplica empresa autenticada e rejeita filtro de obra alheia', async () => {
      const { svc, tenantService, ctx } = makeScopedService([
        'obra-a',
        'obra-b',
      ]);

      await expect(
        tenantService.run(ctx, () => svc.findPaginated({ site_id: 'obra-c' })),
      ).rejects.toThrow('Obra fora do escopo do usuário atual.');

      const queryBuilder = repository.createQueryBuilder.mock.results[0]
        ?.value as {
        where: jest.Mock;
        getManyAndCount: jest.Mock;
      };
      expect(queryBuilder.where).toHaveBeenCalledWith(
        'so.company_id = :tenantId',
        { tenantId: 'company-1' },
      );
      expect(queryBuilder.getManyAndCount).not.toHaveBeenCalled();
    });

    it('findPaginated permite apenas uma obra autorizada no tenant atual', async () => {
      const { svc, tenantService, ctx } = makeScopedService([
        'obra-a',
        'obra-b',
      ]);

      await tenantService.run(ctx, () =>
        svc.findPaginated({ site_id: 'obra-b' }),
      );

      const queryBuilder = repository.createQueryBuilder.mock.results[0]
        ?.value as {
        where: jest.Mock;
        andWhere: jest.Mock;
      };
      expect(queryBuilder.where).toHaveBeenCalledWith(
        'so.company_id = :tenantId',
        { tenantId: 'company-1' },
      );
      expect(queryBuilder.andWhere).toHaveBeenCalledWith(
        'so.site_id = :site_id',
        { site_id: 'obra-b' },
      );
    });
  });

  it('remove() usa soft delete em vez de apagar a linha', async () => {
    repository.findOne.mockResolvedValueOnce({
      id: 'os-1',
      company_id: 'company-1',
    });

    await service.remove('os-1');

    expect(repository.softDelete).toHaveBeenCalledWith('os-1');
    expect(repository.remove).not.toHaveBeenCalled();
  });

  describe('preservação de obra removida do catálogo', () => {
    it('update() mantém a obra removida já vinculada à OS sem revalidar o catálogo', async () => {
      const sitesRepository = {
        exist: jest.fn(),
        findOne: jest.fn(),
      };
      const scopedTenant = {
        getTenantId: jest.fn(() => 'company-1'),
        getContext: jest.fn(() => ({
          companyId: 'company-1',
          siteScope: 'all',
          isSuperAdmin: true,
        })),
        run: jest.fn((_ctx: unknown, cb: () => unknown) => cb()),
      } as unknown as TenantService;
      const svc = new ServiceOrdersService(
        repository as unknown as Repository<ServiceOrder>,
        scopedTenant,
        sitesRepository as unknown as Repository<Site>,
      );

      repository.findOne.mockResolvedValueOnce({
        id: 'os-1',
        company_id: 'company-1',
        site_id: 'site-removed',
        row_version: 1,
      });
      lockRepository.findOne.mockResolvedValueOnce({
        id: 'os-1',
        row_version: 1,
      });

      const updated = await svc.update('os-1', {
        site_id: 'site-removed',
        titulo: 'OS mantida',
      });

      expect(updated.site_id).toBe('site-removed');
      expect(sitesRepository.exist).not.toHaveBeenCalled();
    });

    it('create() rejeita com 400 quando a obra informada foi removida do catálogo', async () => {
      const sitesRepository = {
        exist: jest.fn().mockResolvedValueOnce(false),
        findOne: jest.fn().mockResolvedValueOnce({
          id: 'site-removed',
          company_id: 'company-1',
          deleted_at: new Date('2026-01-01T00:00:00.000Z'),
        }),
      };
      const scopedTenant = {
        getTenantId: jest.fn(() => 'company-1'),
        getContext: jest.fn(() => ({
          companyId: 'company-1',
          siteScope: 'all',
          isSuperAdmin: true,
        })),
        run: jest.fn((_ctx: unknown, cb: () => unknown) => cb()),
      } as unknown as TenantService;
      const svc = new ServiceOrdersService(
        repository as unknown as Repository<ServiceOrder>,
        scopedTenant,
        sitesRepository as unknown as Repository<Site>,
      );

      await expect(
        svc.create({ ...baseDto, site_id: 'site-removed' }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
