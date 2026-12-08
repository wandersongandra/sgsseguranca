import { Logger, NotFoundException } from '@nestjs/common';
import { AuditAction } from '../audit-trail/enums/audit-action.enum';
import { Risk } from './entities/risk.entity';
import { RiskHistory } from './entities/risk-history.entity';
import { RisksService } from './risks.service';

const TENANT_ID = 'tenant-risk-1';
const RISK_ID = 'risk-1';

type Row = Record<string, unknown>;

function makeRisk(overrides: Row = {}): Row {
  return {
    id: RISK_ID,
    company_id: TENANT_ID,
    nome: 'Original',
    categoria: 'Operacional',
    probability: 2,
    severity: 3,
    exposure: 2,
    initial_risk: 4,
    residual_risk: 'MÉDIO',
    status: 'Ativo',
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function createHarness() {
  const events: string[] = [];

  const risksRepository = {
    create: jest.fn((data: Row) => data),
    save: jest.fn((entity: Row) => {
      events.push('save:risk');
      return Promise.resolve({ id: RISK_ID, ...entity });
    }),
    merge: jest.fn((entity: Row, data: Row) => Object.assign(entity, data)),
    findOne: jest.fn((options: { lock?: unknown }) => {
      if (options.lock) events.push('lock');
      return Promise.resolve(makeRisk());
    }),
    softDelete: jest.fn(() => {
      events.push('softDelete');
      return Promise.resolve({ affected: 1 });
    }),
  };
  const historyRepository = {
    create: jest.fn((data: Row) => data),
    save: jest.fn(() => {
      events.push('save:history');
      return Promise.resolve(undefined);
    }),
  };
  const auditService = {
    log: jest.fn(() => {
      events.push('audit');
      return Promise.resolve();
    }),
  };
  const cacheManager = {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(() => {
      events.push('cache:del');
      return Promise.resolve();
    }),
  };

  const transaction = jest.fn(
    async <T>(
      callback: (manager: {
        getRepository: (entity: unknown) => unknown;
      }) => Promise<T>,
    ): Promise<T> => {
      events.push('tx:begin');
      try {
        const result = await callback({
          getRepository: (entity: unknown) =>
            entity === Risk
              ? risksRepository
              : entity === RiskHistory
                ? historyRepository
                : undefined,
        });
        events.push('tx:commit');
        return result;
      } catch (error) {
        events.push('tx:rollback');
        throw error;
      }
    },
  );
  (risksRepository as unknown as { manager: unknown }).manager = {
    transaction,
  };

  const service = new RisksService(
    risksRepository as never,
    historyRepository as never,
    {
      calculateScore: jest.fn(() => 4),
      classifyByScore: jest.fn(() => 'MÉDIO'),
    } as never,
    auditService as never,
    cacheManager as never,
    { getTenantId: jest.fn(() => TENANT_ID) } as never,
  );

  return {
    service,
    events,
    risksRepository,
    historyRepository,
    auditService,
    cacheManager,
    transaction,
  };
}

describe('RisksService — risco, histórico e auditoria na mesma transação', () => {
  describe('create', () => {
    it('grava risco, histórico e auditoria dentro da transação e só depois invalida o cache', async () => {
      const h = createHarness();

      await h.service.create({ nome: 'Novo risco', categoria: 'Operacional' });

      expect(h.events).toEqual([
        'tx:begin',
        'save:risk',
        'save:history',
        'audit',
        'tx:commit',
        'cache:del',
      ]);
    });

    it('entrega o manager da transação à auditoria', async () => {
      const h = createHarness();

      await h.service.create({ nome: 'Novo risco' });

      expect(h.auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.CREATE,
          entity: 'Risk',
          companyId: TENANT_ID,
        }),
        { manager: expect.anything() as unknown },
      );
    });

    it('falha da auditoria desfaz o risco e não invalida o cache', async () => {
      const h = createHarness();
      h.auditService.log.mockRejectedValue(new Error('audit down'));

      await expect(h.service.create({ nome: 'Novo risco' })).rejects.toThrow(
        'audit down',
      );

      expect(h.events).toContain('tx:rollback');
      expect(h.events).not.toContain('tx:commit');
      expect(h.cacheManager.del).not.toHaveBeenCalled();
    });

    it('falha do histórico desfaz o risco e nem chega a auditar', async () => {
      const h = createHarness();
      h.historyRepository.save.mockRejectedValue(new Error('history down'));

      await expect(h.service.create({ nome: 'Novo risco' })).rejects.toThrow(
        'history down',
      );

      expect(h.events).toContain('tx:rollback');
      expect(h.auditService.log).not.toHaveBeenCalled();
    });

    it('ignora company_id forjado no payload: o tenant autenticado define a empresa', async () => {
      const h = createHarness();

      await h.service.create({
        nome: 'Novo risco',
        company_id: 'tenant-forjado',
      });

      expect(h.risksRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ company_id: TENANT_ID }),
      );
    });

    it('falha ao invalidar o cache depois do commit não derruba a criação', async () => {
      const h = createHarness();
      const warn = jest
        .spyOn(
          (h.service as unknown as { risksLogger: Logger }).risksLogger,
          'warn',
        )
        .mockImplementation(() => undefined);
      h.cacheManager.del.mockRejectedValue(new Error('redis down'));

      const result = await h.service.create({ nome: 'Novo risco' });

      expect(result.id).toBe(RISK_ID);
      expect(h.events).toContain('tx:commit');
      expect(JSON.stringify(warn.mock.calls)).toContain(
        'risk_catalog_cache_invalidation_failed',
      );
    });
  });

  describe('update', () => {
    it('lê o risco com lock e grava histórico e auditoria na mesma transação', async () => {
      const h = createHarness();

      await h.service.update(RISK_ID, { nome: 'Risco atualizado' });

      expect(h.events).toEqual([
        'tx:begin',
        'lock',
        'save:risk',
        'save:history',
        'audit',
        'tx:commit',
        'cache:del',
      ]);
      expect(h.risksRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: RISK_ID, company_id: TENANT_ID },
          lock: { mode: 'pessimistic_write' },
          loadEagerRelations: false,
        }),
      );
    });

    it('o histórico guarda o estado ANTERIOR (lido sob o lock) e o novo', async () => {
      const h = createHarness();

      await h.service.update(RISK_ID, { nome: 'Risco atualizado' });

      const [history] = h.historyRepository.create.mock.calls[0] as [
        { old_value: Row; new_value: Row; risk_id: string },
      ];
      expect(history.risk_id).toBe(RISK_ID);
      expect(history.old_value.nome).toBe('Original');
      expect(history.new_value.nome).toBe('Risco atualizado');
    });

    it('a auditoria recebe before/after e o manager da transação', async () => {
      const h = createHarness();

      await h.service.update(RISK_ID, { nome: 'Risco atualizado' });

      expect(h.auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.UPDATE,
          changes: {
            before: expect.objectContaining({ nome: 'Original' }) as Row,
            after: expect.objectContaining({ nome: 'Risco atualizado' }) as Row,
          },
        }),
        { manager: expect.anything() as unknown },
      );
    });

    it('risco inexistente → 404 sem gravar nada', async () => {
      const h = createHarness();
      h.risksRepository.findOne.mockResolvedValue(null as never);

      await expect(
        h.service.update(RISK_ID, { nome: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(h.risksRepository.save).not.toHaveBeenCalled();
      expect(h.historyRepository.save).not.toHaveBeenCalled();
      expect(h.cacheManager.del).not.toHaveBeenCalled();
    });

    it('falha da auditoria desfaz a atualização', async () => {
      const h = createHarness();
      h.auditService.log.mockRejectedValue(new Error('audit down'));

      await expect(
        h.service.update(RISK_ID, { nome: 'Risco atualizado' }),
      ).rejects.toThrow('audit down');

      expect(h.events).toContain('tx:rollback');
      expect(h.cacheManager.del).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('lê com lock, exclui logicamente e registra histórico e auditoria na mesma transação', async () => {
      const h = createHarness();

      await h.service.remove(RISK_ID);

      expect(h.events).toEqual([
        'tx:begin',
        'lock',
        'softDelete',
        'save:history',
        'audit',
        'tx:commit',
        'cache:del',
      ]);
      expect(h.risksRepository.softDelete).toHaveBeenCalledWith(RISK_ID);
    });

    it('registra a exclusão no histórico e na auditoria (antes não registrava nenhum dos dois)', async () => {
      const h = createHarness();

      await h.service.remove(RISK_ID);

      const [history] = h.historyRepository.create.mock.calls[0] as [
        { old_value: Row; new_value: Row },
      ];
      expect(history.old_value.nome).toBe('Original');
      expect(history.new_value).toEqual({ removed: true });
      expect(h.auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.DELETE,
          entityId: RISK_ID,
          changes: {
            before: expect.objectContaining({ nome: 'Original' }) as Row,
            after: null,
          },
        }),
        { manager: expect.anything() as unknown },
      );
    });

    it('risco inexistente (ou já excluído por outra requisição) → 404 sem excluir nem auditar', async () => {
      const h = createHarness();
      h.risksRepository.findOne.mockResolvedValue(null as never);

      await expect(h.service.remove(RISK_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      expect(h.risksRepository.softDelete).not.toHaveBeenCalled();
      expect(h.auditService.log).not.toHaveBeenCalled();
      expect(h.cacheManager.del).not.toHaveBeenCalled();
    });

    it('falha da auditoria desfaz a exclusão', async () => {
      const h = createHarness();
      h.auditService.log.mockRejectedValue(new Error('audit down'));

      await expect(h.service.remove(RISK_ID)).rejects.toThrow('audit down');

      expect(h.events).toContain('tx:rollback');
      expect(h.events).not.toContain('tx:commit');
      expect(h.cacheManager.del).not.toHaveBeenCalled();
    });
  });
});
