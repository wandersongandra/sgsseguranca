/* eslint-disable @typescript-eslint/unbound-method */
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import { TenantService } from '../../shared/tenant/tenant.service';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { Site } from '../sites/entities/site.entity';
import { User } from '../users/entities/user.entity';
import { ExpensesService } from './expenses.service';
import {
  ExpenseAdvance,
  ExpenseAdvanceMethod,
} from './entities/expense-advance.entity';
import { ExpenseCategory, ExpenseItem } from './entities/expense-item.entity';
import {
  ExpenseReport,
  ExpenseReportStatus,
} from './entities/expense-report.entity';

const companyId = '11111111-1111-4111-8111-111111111111';
const siteId = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';
const reportId = '44444444-4444-4444-8444-444444444444';

function makeRepo<T extends object>() {
  return {
    create: jest.fn(),
    save: jest.fn(),
    findOne: jest.fn(),
    findOneOrFail: jest.fn(),
    find: jest.fn(),
    exist: jest.fn(),
    softDelete: jest.fn(),
    createQueryBuilder: jest.fn(),
  } as unknown as jest.Mocked<Repository<T>>;
}

function makeReport(overrides: Partial<ExpenseReport> = {}): ExpenseReport {
  return {
    id: reportId,
    company_id: companyId,
    site_id: siteId,
    responsible_id: userId,
    period_start: '2026-05-01',
    period_end: '2026-05-31',
    status: ExpenseReportStatus.ABERTA,
    notes: null,
    total_advances: '0.00',
    total_expenses: '0.00',
    balance: '0.00',
    site: { id: siteId, nome: 'Obra X' } as Site,
    responsible: { id: userId, nome: 'TST Demo' } as User,
    advances: [],
    items: [],
    created_at: new Date(),
    updated_at: new Date(),
    deleted_at: null,
    ...overrides,
  } as ExpenseReport;
}

function makeExpenseListQueryBuilder() {
  return {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue([]),
    getCount: jest.fn().mockResolvedValue(0),
  };
}

describe('ExpensesService', () => {
  let reportsRepository: jest.Mocked<Repository<ExpenseReport>>;
  let advancesRepository: jest.Mocked<Repository<ExpenseAdvance>>;
  let itemsRepository: jest.Mocked<Repository<ExpenseItem>>;
  let sitesRepository: jest.Mocked<Repository<Site>>;
  let usersRepository: jest.Mocked<Repository<User>>;
  let tenantService: jest.Mocked<TenantService>;
  let documentStorageService: jest.Mocked<DocumentStorageService>;
  let service: ExpensesService;
  let transaction: jest.Mock;
  let events: string[];

  beforeEach(() => {
    reportsRepository = makeRepo<ExpenseReport>();
    advancesRepository = makeRepo<ExpenseAdvance>();
    itemsRepository = makeRepo<ExpenseItem>();
    sitesRepository = makeRepo<Site>();
    usersRepository = makeRepo<User>();
    // Executa o callback como o TypeORM faria dentro de uma transação,
    // entregando um manager que resolve cada entity para o repositório mock.
    events = [];
    transaction = jest.fn(
      async <T>(
        callback: (manager: {
          getRepository: (entity: unknown) => unknown;
        }) => Promise<T>,
      ): Promise<T> => {
        events.push('tx:begin');
        try {
          const result = await callback({
            getRepository: (entity: unknown) =>
              entity === ExpenseAdvance
                ? advancesRepository
                : entity === ExpenseItem
                  ? itemsRepository
                  : reportsRepository,
          });
          events.push('tx:commit');
          return result;
        } catch (error) {
          events.push('tx:rollback');
          throw error;
        }
      },
    );
    (reportsRepository as unknown as { manager: unknown }).manager = {
      transaction,
    };
    tenantService = {
      getContext: jest.fn(() => ({
        companyId,
        isSuperAdmin: false,
        userId,
        siteScope: 'single',
        siteId,
        siteIds: [siteId],
      })),
    } as unknown as jest.Mocked<TenantService>;
    documentStorageService = {
      generateDocumentKey: jest.fn(() => 'documents/key.pdf'),
      referenceForExistingObject: jest.fn((key: string) => ({ key })),
      uploadFileWithCapability: jest.fn((reference: unknown) =>
        Promise.resolve(reference),
      ),
      uploadFile: jest.fn(),
      deleteFile: jest.fn().mockResolvedValue(undefined),
      getSignedUrl: jest
        .fn()
        .mockResolvedValue('https://signed.example/receipt.pdf'),
    } as unknown as jest.Mocked<DocumentStorageService>;

    reportsRepository.create.mockImplementation(
      (value) => value as ExpenseReport,
    );
    sitesRepository.findOne.mockResolvedValue({ id: siteId } as Site);
    usersRepository.exist.mockResolvedValue(true);
    usersRepository.findOne.mockResolvedValue({ id: userId } as User);
    reportsRepository.save.mockImplementation((value) =>
      Promise.resolve({
        id: reportId,
        ...value,
      } as ExpenseReport),
    );
    reportsRepository.findOne.mockResolvedValue(makeReport());

    service = new ExpensesService(
      reportsRepository,
      advancesRepository,
      itemsRepository,
      sitesRepository,
      usersRepository,
      tenantService,
      documentStorageService,
    );
  });

  it('cria prestação derivando company_id do tenant autenticado', async () => {
    await service.create({
      period_start: '2026-05-01',
      period_end: '2026-05-31',
      site_id: siteId,
      responsible_id: userId,
      notes: 'Obra de maio',
    });

    expect(reportsRepository.create.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        company_id: companyId,
        site_id: siteId,
        responsible_id: userId,
        status: ExpenseReportStatus.ABERTA,
      }),
    );
  });

  it('não ordena relações filhas quando a consulta não as carrega', async () => {
    await service.update(reportId, { notes: 'Atualização sintética' });

    expect(reportsRepository.findOne.mock.calls[0]?.[0]).not.toHaveProperty(
      'order',
    );
  });

  it('bloqueia obra fora do escopo do usuário site-scoped', async () => {
    await expect(
      service.create({
        period_start: '2026-05-01',
        period_end: '2026-05-31',
        site_id: '99999999-9999-4999-8999-999999999999',
        responsible_id: userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('bloqueia TST com siteScope all quando tenta criar despesa de outra obra', async () => {
    tenantService.getContext.mockReturnValue({
      companyId,
      isSuperAdmin: false,
      userId,
      siteId,
      siteIds: [siteId],
      siteScope: 'all',
    });

    await expect(
      service.create({
        period_start: '2026-05-01',
        period_end: '2026-05-31',
        site_id: '99999999-9999-4999-8999-999999999999',
        responsible_id: userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('bloqueia usuário operacional tentando alterar prestação de outro responsável', async () => {
    reportsRepository.findOne.mockResolvedValue(
      makeReport({
        responsible_id: '99999999-9999-4999-8999-999999999999',
      }),
    );

    await expect(
      service.addAdvance(reportId, {
        amount: 100,
        advance_date: '2026-05-08',
        method: ExpenseAdvanceMethod.PIX,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('permite usuário operacional vinculado a múltiplas obras criar prestação em obra secundária', async () => {
    const secondarySiteId = '55555555-5555-4555-8555-555555555555';
    tenantService.getContext.mockReturnValue({
      companyId,
      isSuperAdmin: false,
      userId,
      siteId,
      siteIds: [siteId, secondarySiteId],
      siteScope: 'single',
    });

    await service.create({
      period_start: '2026-05-01',
      period_end: '2026-05-31',
      site_id: secondarySiteId,
      responsible_id: userId,
    });

    expect(reportsRepository.create.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        company_id: companyId,
        site_id: secondarySiteId,
        responsible_id: userId,
      }),
    );
  });

  it('lista prestações do próprio responsável quando usuário operacional não tem obra no contexto', async () => {
    tenantService.getContext.mockReturnValue({
      companyId,
      isSuperAdmin: false,
      userId,
      siteScope: 'single',
      siteIds: [],
    });
    const idsQuery = makeExpenseListQueryBuilder();
    const countQuery = makeExpenseListQueryBuilder();
    reportsRepository.createQueryBuilder
      .mockReturnValueOnce(idsQuery as never)
      .mockReturnValueOnce(countQuery as never);

    const result = await service.findPaginated({ page: 1, limit: 10 });

    expect(idsQuery.andWhere).toHaveBeenCalledWith(
      'report.responsible_id = :currentUserId',
      { currentUserId: userId },
    );
    expect(countQuery.andWhere).toHaveBeenCalledWith(
      'report.responsible_id = :currentUserId',
      { currentUserId: userId },
    );
    expect(result.data).toEqual([]);
  });

  it('bloqueia período inválido', async () => {
    await expect(
      service.create({
        period_start: '2026-06-01',
        period_end: '2026-05-01',
        site_id: siteId,
        responsible_id: userId,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('calcula totais, categorias e saldo no fechamento', async () => {
    tenantService.getContext.mockReturnValue({
      companyId,
      isSuperAdmin: true,
      userId,
      siteId,
      siteIds: [siteId],
      siteScope: 'all',
    });
    // Os totais vêm das linhas lidas DEPOIS do lock, dentro da transação.
    advancesRepository.find.mockResolvedValue([
      { amount: '500.00', advance_date: '2026-05-01' } as ExpenseAdvance,
    ]);
    itemsRepository.find.mockResolvedValue([
      {
        amount: '120.50',
        category: ExpenseCategory.ALIMENTACAO,
        expense_date: '2026-05-08',
      } as ExpenseItem,
      {
        amount: '80.00',
        category: ExpenseCategory.TRANSPORTE,
        expense_date: '2026-05-09',
      } as ExpenseItem,
    ]);
    reportsRepository.save.mockImplementation((value) =>
      Promise.resolve(value as ExpenseReport),
    );

    await service.close(reportId, userId);

    expect(reportsRepository.save.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        status: ExpenseReportStatus.FECHADA,
        total_advances: '500.00',
        total_expenses: '200.50',
        balance: '299.50',
        closed_by_id: userId,
      }),
    );
  });

  describe('concorrência entre fechamento e escritas na prestação', () => {
    const closeAsAdmin = () =>
      tenantService.getContext.mockReturnValue({
        companyId,
        isSuperAdmin: true,
        userId,
        siteId,
        siteIds: [siteId],
        siteScope: 'all',
      });

    /** 1ª leitura (sem lock) enxerga ABERTA; a leitura com lock enxerga `locked`. */
    const readOpenThenLocked = (locked: ExpenseReport) => {
      reportsRepository.findOne.mockImplementation((options) =>
        Promise.resolve(
          (options as { lock?: unknown }).lock ? locked : makeReport(),
        ),
      );
    };

    it('fechar: trava a linha (FOR UPDATE, sem relações) e lê os filhos só depois do lock', async () => {
      closeAsAdmin();
      reportsRepository.findOne.mockImplementation((options) => {
        if ((options as { lock?: unknown }).lock) events.push('lock');
        return Promise.resolve(makeReport());
      });
      advancesRepository.find.mockImplementation(() => {
        events.push('read:advances');
        return Promise.resolve([]);
      });
      itemsRepository.find.mockImplementation(() => {
        events.push('read:items');
        return Promise.resolve([]);
      });
      reportsRepository.save.mockImplementation((value) => {
        events.push('save:report');
        return Promise.resolve(value as ExpenseReport);
      });

      await service.close(reportId, userId);

      expect(reportsRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          lock: { mode: 'pessimistic_write' },
          loadEagerRelations: false,
        }),
      );
      expect(events).toEqual([
        'tx:begin',
        'lock',
        'read:advances',
        'read:items',
        'save:report',
        'tx:commit',
      ]);
    });

    it('fechar: se outra requisição já fechou enquanto esta esperava o lock, recusa e não grava', async () => {
      closeAsAdmin();
      readOpenThenLocked(makeReport({ status: ExpenseReportStatus.FECHADA }));

      await expect(service.close(reportId, userId)).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(reportsRepository.save).not.toHaveBeenCalled();
      expect(events).toContain('tx:rollback');
    });

    it('adiantamento: se a prestação foi fechada depois da 1ª leitura, recusa sem gravar', async () => {
      readOpenThenLocked(makeReport({ status: ExpenseReportStatus.FECHADA }));

      await expect(
        service.addAdvance(reportId, {
          amount: 100,
          advance_date: '2026-05-08',
          method: ExpenseAdvanceMethod.PIX,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(advancesRepository.save).not.toHaveBeenCalled();
    });

    it('adiantamento: grava pelo manager da transação quando continua aberta', async () => {
      advancesRepository.create.mockImplementation(
        (value) => value as ExpenseAdvance,
      );
      advancesRepository.save.mockImplementation((value) =>
        Promise.resolve(value as ExpenseAdvance),
      );

      await service.addAdvance(reportId, {
        amount: 100,
        advance_date: '2026-05-08',
        method: ExpenseAdvanceMethod.PIX,
      });

      expect(transaction).toHaveBeenCalledTimes(1);
      expect(advancesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ report_id: reportId, amount: '100.00' }),
      );
    });

    describe('despesa com comprovante', () => {
      const file = {
        buffer: Buffer.from('comprovante'),
        originalname: 'nota.pdf',
        mimetype: 'application/pdf',
      } as Express.Multer.File;
      const itemDto = {
        category: ExpenseCategory.ALIMENTACAO,
        amount: 50,
        expense_date: '2026-05-08',
        description: 'Almoço',
      };

      it('adicionar: se a prestação fechou durante o upload, recusa e apaga o comprovante já enviado', async () => {
        readOpenThenLocked(makeReport({ status: ExpenseReportStatus.FECHADA }));
        itemsRepository.create.mockImplementation(
          (value) => value as ExpenseItem,
        );

        await expect(
          service.addItem(reportId, itemDto as never, file, userId),
        ).rejects.toBeInstanceOf(BadRequestException);

        expect(itemsRepository.save).not.toHaveBeenCalled();
        expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
      });

      it('adicionar: grava pelo manager da transação e mantém o comprovante', async () => {
        itemsRepository.create.mockImplementation(
          (value) => value as ExpenseItem,
        );
        itemsRepository.save.mockImplementation((value) =>
          Promise.resolve(value as ExpenseItem),
        );

        await service.addItem(reportId, itemDto, file, userId);

        expect(itemsRepository.save).toHaveBeenCalledTimes(1);
        expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
      });

      const withItem = () =>
        reportsRepository.findOne.mockResolvedValue(
          makeReport({
            items: [
              {
                id: 'item-1',
                receipt_file_key: 'documents/key.pdf',
              } as ExpenseItem,
            ],
          }),
        );

      it('remover: já removida por outra requisição → 404 e o comprovante não é apagado de novo', async () => {
        withItem();
        itemsRepository.softDelete.mockResolvedValue({
          affected: 0,
          raw: [],
          generatedMaps: [],
        });

        await expect(
          service.removeItem(reportId, 'item-1'),
        ).rejects.toBeInstanceOf(NotFoundException);

        expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
      });

      it('remover: apaga o comprovante só depois de confirmar a exclusão lógica', async () => {
        withItem();
        itemsRepository.softDelete.mockImplementation(() => {
          events.push('softDelete');
          return Promise.resolve({ affected: 1, raw: [], generatedMaps: [] });
        });
        documentStorageService.deleteFile.mockImplementation(() => {
          events.push('deleteFile');
          return Promise.resolve();
        });

        await service.removeItem(reportId, 'item-1');

        expect(events).toEqual([
          'tx:begin',
          'softDelete',
          'tx:commit',
          'deleteFile',
        ]);
      });
    });
  });

  it('rejeita adiantamento quando prestação não está aberta', async () => {
    reportsRepository.findOne.mockResolvedValue(
      makeReport({ status: ExpenseReportStatus.FECHADA }),
    );

    await expect(
      service.addAdvance(reportId, {
        amount: 100,
        advance_date: '2026-05-08',
        method: ExpenseAdvanceMethod.PIX,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
