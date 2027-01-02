import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  LessThan,
  MoreThanOrEqual,
  Repository,
  getMetadataArgsStorage,
} from 'typeorm';
import { TenantService } from '../../shared/tenant/tenant.service';
import { CorrectiveAction } from './entities/corrective-action.entity';
import { CorrectiveActionsService } from './corrective-actions.service';
import { User } from '../users/entities/user.entity';
import { Notification } from '../notifications/entities/notification.entity';

describe('CorrectiveAction entity metadata', () => {
  it('maps source_id as a nullable UUID column', () => {
    const sourceIdColumn = getMetadataArgsStorage().columns.find(
      ({ target, propertyName }) =>
        target === CorrectiveAction && propertyName === 'source_id',
    );

    expect(sourceIdColumn?.options).toMatchObject({
      type: 'uuid',
      nullable: true,
    });
  });
});

const cloneAction = (
  dto: Partial<CorrectiveAction>,
): Partial<CorrectiveAction> => ({ ...dto });

function makeService(overrides: {
  correctiveActionsRepository?: Partial<Repository<CorrectiveAction>>;
  tenantId?: string;
  siteId?: string;
  siteScope?: 'single' | 'all';
  nonConformitiesService?: { findOne: jest.Mock };
  auditsService?: { findOne: jest.Mock };
  usersRepository?: { find?: jest.Mock; findOne?: jest.Mock };
  notificationsRepository?: { find: jest.Mock };
  notificationsService?: { create: jest.Mock };
}) {
  const repo = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn((dto: Partial<CorrectiveAction>) => cloneAction(dto)),
    save: jest.fn((entity: Partial<CorrectiveAction>) =>
      Promise.resolve(entity as CorrectiveAction),
    ),
    createQueryBuilder: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      addGroupBy: jest.fn().mockReturnThis(),
      setParameters: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
      getRawOne: jest.fn().mockResolvedValue({
        total: '0',
        overdue: '0',
        done: '0',
        dueSoon: '0',
        criticalOpen: '0',
        highOpen: '0',
      }),
      getMany: jest.fn().mockResolvedValue([]),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    }),
    ...overrides.correctiveActionsRepository,
  } as unknown as Repository<CorrectiveAction>;

  const usersRepository = {
    findOne: jest.fn().mockResolvedValue({ id: 'user-1' }),
    ...(overrides.usersRepository ?? {}),
  } as unknown as Repository<User>;
  const notificationsRepository = (overrides.notificationsRepository ??
    {}) as unknown as Repository<Notification>;
  const tenantService = {
    getTenantId: jest.fn().mockReturnValue(overrides.tenantId ?? 'company-1'),
    getContext: jest.fn().mockReturnValue({
      companyId: overrides.tenantId ?? 'company-1',
      siteId: overrides.siteId,
      siteIds: overrides.siteId ? [overrides.siteId] : [],
      siteScope: overrides.siteScope ?? 'all',
    }),
  } as unknown as TenantService;
  const nonConformitiesService = (overrides.nonConformitiesService ??
    {}) as never;
  const auditsService = (overrides.auditsService ?? {}) as never;
  const notificationsService = (overrides.notificationsService ?? {}) as never;

  return new CorrectiveActionsService(
    repo,
    usersRepository,
    notificationsRepository,
    nonConformitiesService,
    auditsService,
    notificationsService,
    tenantService,
  );
}

describe('CorrectiveActionsService', () => {
  describe('runSlaEscalationSweep()', () => {
    const makeOverdue = (
      id: string,
      overrides: Partial<CorrectiveAction> = {},
    ): CorrectiveAction =>
      ({
        id,
        title: `Ação ${id}`,
        priority: 'high',
        company_id: 'company-1',
        responsible_user_id: 'user-1',
        escalation_level: 0,
        last_reminder_at: null,
        due_date: new Date('2026-01-01'),
        ...overrides,
      }) as unknown as CorrectiveAction;

    const setup = (options: {
      actions: CorrectiveAction[];
      sentToday?: Array<{ userId: string; title: string; data: unknown }>;
      managers?: Array<{ id: string; profile: { nome: string } }>;
    }) => {
      const save = jest.fn((entity: CorrectiveAction) =>
        Promise.resolve(entity),
      );
      const notificationsRepository = {
        find: jest.fn().mockResolvedValue(options.sentToday ?? []),
      };
      const usersRepository = {
        find: jest.fn().mockResolvedValue(options.managers ?? []),
      };
      const notificationsService = {
        create: jest.fn().mockResolvedValue(undefined),
      };
      const update = jest.fn().mockResolvedValue({ affected: 0 });
      const service = makeService({
        correctiveActionsRepository: {
          update,
          find: jest.fn().mockResolvedValue(options.actions),
          save,
        } as unknown as Partial<Repository<CorrectiveAction>>,
        notificationsRepository,
        usersRepository,
        notificationsService,
      });
      return {
        service,
        save,
        update,
        notificationsRepository,
        usersRepository,
        notificationsService,
      };
    };

    it('vence a ação só quando o dia do prazo termina em Brasília', async () => {
      const { service, update, notificationsRepository } = setup({
        actions: [makeOverdue('a1')],
      });
      // 22h do dia 10 em Brasília, já dia 11 em UTC
      jest.useFakeTimers({ now: new Date('2027-01-11T01:00:00.000Z') });
      try {
        await service.runSlaEscalationSweep();
      } finally {
        jest.useRealTimers();
      }

      const [where] = update.mock.calls[0] as [{ due_date: unknown }];
      expect(where.due_date).toEqual(LessThan('2027-01-10'));
      const [sentToday] = notificationsRepository.find.mock.calls[0] as [
        { where: { createdAt: unknown } },
      ];
      expect(sentToday.where.createdAt).toEqual(
        MoreThanOrEqual(new Date('2027-01-10T03:00:00.000Z')),
      );
    });

    it('notifica o mesmo responsável por cada ação vencida, não só pela primeira', async () => {
      const { service, notificationsService, save } = setup({
        actions: [makeOverdue('a1'), makeOverdue('a2'), makeOverdue('a3')],
      });

      const result = await service.runSlaEscalationSweep();

      expect(result).toEqual({ overdueActions: 3, notificationsCreated: 3 });
      expect(notificationsService.create).toHaveBeenCalledTimes(3);
      const actionIds = notificationsService.create.mock.calls.map(
        ([payload]: [{ data: { correctiveActionId: string } }]) =>
          payload.data.correctiveActionId,
      );
      expect(actionIds).toEqual(['a1', 'a2', 'a3']);
      expect(save).toHaveBeenCalledTimes(3);
    });

    it('não repete notificação já enviada hoje para a mesma ação', async () => {
      const { service, notificationsService, save } = setup({
        actions: [makeOverdue('a1'), makeOverdue('a2')],
        sentToday: [
          {
            userId: 'user-1',
            title: 'Escalonamento SLA CAPA Nível 1',
            data: { correctiveActionId: 'a1' },
          },
        ],
      });

      const result = await service.runSlaEscalationSweep();

      expect(result.notificationsCreated).toBe(1);
      expect(notificationsService.create).toHaveBeenCalledTimes(1);
      const [payload] = notificationsService.create.mock.calls[0] as [
        { data: { correctiveActionId: string } },
      ];
      expect(payload.data.correctiveActionId).toBe('a2');
      // A ação já notificada continua tendo o estado de escalonamento gravado.
      expect(save).toHaveBeenCalledTimes(2);
    });

    it('consulta as notificações do dia uma única vez por execução', async () => {
      const { service, notificationsRepository } = setup({
        actions: [makeOverdue('a1'), makeOverdue('a2'), makeOverdue('a3')],
      });

      await service.runSlaEscalationSweep();

      expect(notificationsRepository.find).toHaveBeenCalledTimes(1);
    });

    it('carrega os gestores uma única vez no nível 2, mesmo com várias ações', async () => {
      const { service, usersRepository, notificationsService } = setup({
        actions: [
          makeOverdue('a1', { escalation_level: 1 }),
          makeOverdue('a2', { escalation_level: 1 }),
          makeOverdue('a3', { escalation_level: 1 }),
        ],
        managers: [
          { id: 'mgr-1', profile: { nome: 'Supervisor' } },
          { id: 'usr-9', profile: { nome: 'Operador' } },
        ],
      });

      const result = await service.runSlaEscalationSweep();

      expect(usersRepository.find).toHaveBeenCalledTimes(1);
      // responsável + 1 gestor elegível por ação (o operador é ignorado)
      expect(result.notificationsCreated).toBe(6);
      const recipients = new Set(
        notificationsService.create.mock.calls.map(
          ([payload]: [{ userId: string }]) => payload.userId,
        ),
      );
      expect(recipients).toEqual(new Set(['user-1', 'mgr-1']));
    });

    it('não consulta notificações nem usuários quando não há ações vencidas', async () => {
      const { service, notificationsRepository, usersRepository } = setup({
        actions: [],
      });

      await expect(service.runSlaEscalationSweep()).resolves.toEqual({
        overdueActions: 0,
        notificationsCreated: 0,
      });
      expect(notificationsRepository.find).not.toHaveBeenCalled();
      expect(usersRepository.find).not.toHaveBeenCalled();
    });

    it('grava o estado da ação só depois de criar as notificações', async () => {
      const order: string[] = [];
      const { service, save, notificationsService } = setup({
        actions: [makeOverdue('a1')],
      });
      notificationsService.create.mockImplementation(() => {
        order.push('notify');
        return Promise.resolve();
      });
      save.mockImplementation((entity: CorrectiveAction) => {
        order.push('save');
        return Promise.resolve(entity);
      });

      await service.runSlaEscalationSweep();

      expect(order).toEqual(['notify', 'save']);
    });
  });

  describe('create()', () => {
    it('returns the same not-found response for inaccessible and missing sources', async () => {
      const payload = {
        title: 'Test',
        description: 'Descrição',
        source_type: 'nonconformity' as const,
        source_id: 'source-id',
      };
      const inaccessible = makeService({
        nonConformitiesService: {
          findOne: jest
            .fn()
            .mockRejectedValue(
              new NotFoundException('registro fora do escopo'),
            ),
        },
      });
      const missing = makeService({
        nonConformitiesService: {
          findOne: jest
            .fn()
            .mockRejectedValue(new NotFoundException('registro inexistente')),
        },
      });
      const responseFor = async (service: CorrectiveActionsService) => {
        try {
          await service.create(payload);
          return null;
        } catch (error) {
          if (!(error instanceof NotFoundException)) throw error;
          return { status: error.getStatus(), message: error.message };
        }
      };

      const inaccessibleResponse = await responseFor(inaccessible);
      const missingResponse = await responseFor(missing);
      expect(inaccessibleResponse).toEqual(missingResponse);
      expect(inaccessibleResponse).toEqual({
        status: 404,
        message: 'Origem da ação não encontrada.',
      });
    });

    it('rejects a source from another site in the active site scope', async () => {
      const nonConformitiesService = {
        findOne: jest.fn().mockResolvedValue({ id: 'nc-1', site_id: 'site-2' }),
      };
      const save = jest.fn();
      const service = makeService({
        siteId: 'site-1',
        siteScope: 'single',
        nonConformitiesService,
        correctiveActionsRepository: { save },
      });

      await expect(
        service.create({
          title: 'Test',
          description: 'Descrição',
          source_type: 'nonconformity',
          source_id: 'nc-1',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(save).not.toHaveBeenCalled();
    });

    it('validates audit references with the current company and site scope', async () => {
      const auditsService = {
        findOne: jest
          .fn()
          .mockResolvedValue({ id: 'audit-1', site_id: 'site-1' }),
      };
      const service = makeService({
        tenantId: 'company-1',
        siteId: 'site-1',
        siteScope: 'single',
        auditsService,
      });

      await service.create({
        title: 'Test',
        description: 'Descrição',
        source_type: 'audit',
        source_id: 'audit-1',
      });

      expect(auditsService.findOne).toHaveBeenCalledWith(
        'audit-1',
        'company-1',
      );
    });

    it('does not allow manual actions to carry a source id', async () => {
      const service = makeService({});

      await expect(
        service.create({
          title: 'Test',
          description: 'Descrição',
          source_type: 'manual',
          source_id: 'nc-1',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejeita responsável de outra empresa sem revelar a existência do usuário', async () => {
      const usersRepository = {
        findOne: jest.fn().mockResolvedValue(null),
      };
      const service = makeService({ usersRepository });

      await expect(
        service.create({
          title: 'Test',
          description: 'Descrição',
          responsible_user_id: 'foreign-user',
        }),
      ).rejects.toThrow('Responsável não permitido no escopo atual.');
      expect(usersRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'foreign-user', company_id: 'company-1' },
        select: { id: true },
      });
    });

    it('aceita responsável da empresa e ignora estado protegido enviado no body', async () => {
      const saved: Partial<CorrectiveAction> = {};
      const repo = {
        create: jest.fn((dto: Partial<CorrectiveAction>) => cloneAction(dto)),
        save: jest.fn((entity: Partial<CorrectiveAction>) => {
          Object.assign(saved, entity);
          return Promise.resolve(entity as CorrectiveAction);
        }),
      };
      const service = makeService({
        correctiveActionsRepository: repo as unknown as Partial<
          Repository<CorrectiveAction>
        >,
      });
      const payload = {
        title: 'Test',
        description: 'Descrição',
        responsible_user_id: 'user-1',
        company_id: 'foreign-company',
        site_id: 'foreign-site',
        status: 'done' as const,
        closed_at: new Date('2025-01-01'),
        created_at: new Date('2025-01-01'),
      };

      await service.create(payload);

      expect(saved.company_id).toBe('company-1');
      expect(saved.site_id).toBeUndefined();
      expect(saved.status).toBe('open');
      expect(saved.closed_at).toBeUndefined();
      expect(saved.created_at).toBeUndefined();
      expect(saved.responsible_user_id).toBe('user-1');
    });

    it('uses DEFAULT_SLA_BY_PRIORITY when sla_days and due_date are not provided', async () => {
      const saved: Partial<CorrectiveAction> = {};
      const repo = {
        create: jest.fn((dto: Partial<CorrectiveAction>) => cloneAction(dto)),
        save: jest.fn((entity: Partial<CorrectiveAction>) => {
          Object.assign(saved, entity);
          return Promise.resolve(entity as CorrectiveAction);
        }),
      };
      const service = makeService({
        correctiveActionsRepository: repo as unknown as Partial<
          Repository<CorrectiveAction>
        >,
      });

      // 22h do dia 10 em Brasília, já dia 11 em UTC
      jest.useFakeTimers({ now: new Date('2027-01-11T01:00:00.000Z') });
      try {
        await service.create({
          title: 'Test',
          description: 'Descrição',
          priority: 'high',
        });
      } finally {
        jest.useRealTimers();
      }

      // high priority SLA = 3 days
      expect(saved.due_date).toEqual(new Date('2027-01-13'));
    });

    it('defaults priority to medium and sla_days to 7 when not provided', async () => {
      const saved: Partial<CorrectiveAction> = {};
      const repo = {
        create: jest.fn((dto: Partial<CorrectiveAction>) => cloneAction(dto)),
        save: jest.fn((entity: Partial<CorrectiveAction>) => {
          Object.assign(saved, entity);
          return Promise.resolve(entity as CorrectiveAction);
        }),
      };
      const service = makeService({
        correctiveActionsRepository: repo as unknown as Partial<
          Repository<CorrectiveAction>
        >,
      });

      await service.create({ title: 'Test', description: 'Descrição' });

      expect(saved.priority).toBe('medium');
      expect(saved.sla_days).toBe(7);
    });

    it('sets escalation_level to 0 on creation', async () => {
      const saved: Partial<CorrectiveAction> = {};
      const repo = {
        create: jest.fn((dto: Partial<CorrectiveAction>) => cloneAction(dto)),
        save: jest.fn((entity: Partial<CorrectiveAction>) => {
          Object.assign(saved, entity);
          return Promise.resolve(entity as CorrectiveAction);
        }),
      };
      const service = makeService({
        correctiveActionsRepository: repo as unknown as Partial<
          Repository<CorrectiveAction>
        >,
      });

      await service.create({ title: 'Test', description: 'Descrição' });

      expect(saved.escalation_level).toBe(0);
      expect(saved.status).toBe('open');
    });
  });

  describe('update()', () => {
    it('rejects a source from another site without saving the action', async () => {
      const action = {
        id: 'action-1',
        company_id: 'company-1',
        site_id: 'site-1',
        source_type: 'nonconformity',
        source_id: 'nc-1',
        priority: 'medium',
        sla_days: 7,
      } as CorrectiveAction;
      const save = jest.fn();
      const service = makeService({
        siteId: 'site-1',
        siteScope: 'single',
        nonConformitiesService: {
          findOne: jest
            .fn()
            .mockResolvedValue({ id: 'nc-2', site_id: 'site-2' }),
        },
        correctiveActionsRepository: {
          findOne: jest.fn().mockResolvedValue(action),
          save,
        },
      });

      await expect(
        service.update('action-1', { source_id: 'nc-2' }),
      ).rejects.toThrow(NotFoundException);
      expect(save).not.toHaveBeenCalled();
    });

    it('clears an existing source when changing the action to manual', async () => {
      const action = {
        id: 'action-1',
        company_id: 'company-1',
        site_id: 'site-1',
        source_type: 'nonconformity',
        source_id: 'nc-1',
        priority: 'medium',
        sla_days: 7,
      } as CorrectiveAction;
      const save = jest.fn().mockResolvedValue(action);
      const service = makeService({
        correctiveActionsRepository: {
          findOne: jest.fn().mockResolvedValue(action),
          save,
        },
      });

      await service.update('action-1', { source_type: 'manual' });

      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          source_type: 'manual',
          source_id: null,
        }),
      );
    });

    it('rejeita responsável de outra empresa e mantém campos de escopo/fechamento', async () => {
      const entity = {
        id: 'action-1',
        company_id: 'company-1',
        site_id: 'site-1',
        title: 'Antes',
        description: 'Descrição',
        status: 'open',
        closed_at: undefined,
        priority: 'medium',
        sla_days: 7,
      } as CorrectiveAction;
      const repo = {
        findOne: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockResolvedValue(entity),
      };
      const usersRepository = { findOne: jest.fn().mockResolvedValue(null) };
      const service = makeService({
        correctiveActionsRepository: repo,
        usersRepository,
      });
      const payload = {
        responsible_user_id: 'foreign-user',
        company_id: 'foreign-company',
        site_id: 'foreign-site',
        status: 'done',
        closed_at: new Date('2025-01-01'),
      };

      await expect(service.update('action-1', payload)).rejects.toThrow(
        'Responsável não permitido no escopo atual.',
      );
      expect(repo.save).not.toHaveBeenCalled();
      expect(entity.company_id).toBe('company-1');
      expect(entity.site_id).toBe('site-1');
      expect(entity.status).toBe('open');
      expect(entity.closed_at).toBeUndefined();
    });

    it('permite responsável da empresa e ignora company_id/status recebidos', async () => {
      const entity = {
        id: 'action-1',
        company_id: 'company-1',
        site_id: 'site-1',
        title: 'Antes',
        description: 'Descrição',
        status: 'open',
        priority: 'medium',
        sla_days: 7,
      } as CorrectiveAction;
      const repo = {
        findOne: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockResolvedValue(entity),
      };
      const service = makeService({
        correctiveActionsRepository: repo,
      });
      const payload = {
        responsible_user_id: 'user-1',
        company_id: 'foreign-company',
        site_id: 'foreign-site',
        status: 'done',
        closed_at: new Date('2025-01-01'),
      };

      await service.update('action-1', payload);

      expect(entity.responsible_user_id).toBe('user-1');
      expect(entity.company_id).toBe('company-1');
      expect(entity.site_id).toBe('site-1');
      expect(entity.status).toBe('open');
      expect(entity.closed_at).toBeUndefined();
      expect(repo.save).toHaveBeenCalledWith(entity);
    });
  });

  describe('createFromNonConformity()', () => {
    it('aceita acao_definitiva_data_prevista como string (retorno real do TypeORM para colunas type: "date")', async () => {
      // Regressão: colunas @Column({ type: 'date' }) voltam do TypeORM como
      // string ('2026-08-15'), não como instância de Date, apesar do tipo
      // TS declarar `Date` na entity — a chamada direta a .toISOString()
      // sem envolver em `new Date(...)` quebrava com TypeError em produção
      // toda vez que uma NC com prazo definitivo preenchido virava CAPA.
      const saved: Partial<CorrectiveAction> = {};
      const repo = {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn((dto: Partial<CorrectiveAction>) => cloneAction(dto)),
        save: jest.fn((entity: Partial<CorrectiveAction>) => {
          Object.assign(saved, entity);
          return Promise.resolve(entity as CorrectiveAction);
        }),
      };
      const nonConformitiesService = {
        findOne: jest.fn().mockResolvedValue({
          id: 'nc-1',
          codigo_nc: 'NC-001',
          descricao: 'Desvio de teste',
          site_id: 'site-1',
          risco_nivel: 'baixo',
          acao_definitiva_data_prevista: '2026-08-15',
          acao_definitiva_prazo: null,
          acao_definitiva_responsavel: 'Fulano',
        }),
      };
      const service = makeService({
        correctiveActionsRepository: repo as unknown as Partial<
          Repository<CorrectiveAction>
        >,
        nonConformitiesService,
      });

      const result = await service.createFromNonConformity('nc-1');

      expect(result).toBeDefined();
      expect(saved.site_id).toBe('site-1');
      expect(saved.due_date).toBeInstanceOf(Date);
      expect((saved.due_date as Date).toISOString()).toBe(
        '2026-08-15T00:00:00.000Z',
      );
    });
  });

  describe('createFromAudit()', () => {
    it('preserva o site da auditoria autorizada', async () => {
      const saved: Partial<CorrectiveAction> = {};
      const repo = {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn((dto: Partial<CorrectiveAction>) => cloneAction(dto)),
        save: jest.fn((entity: Partial<CorrectiveAction>) => {
          Object.assign(saved, entity);
          return Promise.resolve(entity as CorrectiveAction);
        }),
      };
      const auditsService = {
        findOne: jest.fn().mockResolvedValue({
          id: 'audit-1',
          titulo: 'Auditoria de teste',
          site_id: 'site-2',
          auditor_id: null,
          resultados_nao_conformidades: [],
          conclusao: 'Ação de teste',
        }),
      };
      const service = makeService({
        correctiveActionsRepository: repo as unknown as Partial<
          Repository<CorrectiveAction>
        >,
        auditsService,
      });

      await service.createFromAudit('audit-1');

      expect(saved.site_id).toBe('site-2');
    });

    it('não herda o site de contexto quando a auditoria não possui site', async () => {
      const saved: Partial<CorrectiveAction> = {};
      const repo = {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn((dto: Partial<CorrectiveAction>) => cloneAction(dto)),
        save: jest.fn((entity: Partial<CorrectiveAction>) => {
          Object.assign(saved, entity);
          return Promise.resolve(entity as CorrectiveAction);
        }),
      };
      const auditsService = {
        findOne: jest.fn().mockResolvedValue({
          id: 'audit-1',
          titulo: 'Auditoria de teste',
          site_id: null,
          auditor_id: null,
          resultados_nao_conformidades: [],
          conclusao: 'Ação de teste',
        }),
      };
      const service = makeService({
        correctiveActionsRepository: repo as unknown as Partial<
          Repository<CorrectiveAction>
        >,
        auditsService,
        siteId: 'context-site',
      });

      await service.createFromAudit('audit-1');

      expect(saved.site_id).toBeUndefined();
    });
  });

  describe('findSummary()', () => {
    it('computes complianceRate as (done / total) * 100', async () => {
      const repo = {
        count: jest
          .fn()
          .mockResolvedValueOnce(10) // total
          .mockResolvedValueOnce(3) // open
          .mockResolvedValueOnce(2) // in_progress
          .mockResolvedValueOnce(1) // overdue
          .mockResolvedValueOnce(4), // done
        createQueryBuilder: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnThis(),
          addSelect: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          groupBy: jest.fn().mockReturnThis(),
          getRawMany: jest.fn().mockResolvedValue([]),
        }),
      };
      const service = makeService({
        correctiveActionsRepository: repo,
      });

      const result = await service.findSummary();

      expect(result.total).toBe(10);
      expect(result.done).toBe(4);
      expect(result.complianceRate).toBe(40);
    });

    it('returns complianceRate 100 when total is 0', async () => {
      const repo = {
        count: jest.fn().mockResolvedValue(0),
        createQueryBuilder: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnThis(),
          addSelect: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          groupBy: jest.fn().mockReturnThis(),
          getRawMany: jest.fn().mockResolvedValue([]),
        }),
      };
      const service = makeService({
        correctiveActionsRepository: repo,
      });

      const result = await service.findSummary();

      expect(result.complianceRate).toBe(100);
    });
  });

  describe('getSlaOverview()', () => {
    it('counts overdue and done correctly from aggregated counters', async () => {
      const qb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        setParameters: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({
          total: '3',
          overdue: '1',
          done: '1',
          dueSoon: '0',
          criticalOpen: '1',
          highOpen: '0',
        }),
        getMany: jest.fn().mockResolvedValue([]),
      };
      const repo = {
        createQueryBuilder: jest.fn().mockReturnValue(qb),
      };
      const service = makeService({
        correctiveActionsRepository: repo,
      });

      const result = await service.getSlaOverview();

      expect(result.total).toBe(3);
      expect(result.overdue).toBe(1);
      expect(result.done).toBe(1);
    });

    it('returns avgResolutionDays 0.0 when no closed actions', async () => {
      const qb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        setParameters: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({
          total: '0',
          overdue: '0',
          done: '0',
          dueSoon: '0',
          criticalOpen: '0',
          highOpen: '0',
        }),
        getMany: jest.fn().mockResolvedValue([]),
      };
      const repo = {
        createQueryBuilder: jest.fn().mockReturnValue(qb),
      };
      const service = makeService({
        correctiveActionsRepository: repo,
      });

      const result = await service.getSlaOverview();

      expect(result.avgResolutionDays).toBe('0.0');
    });

    it('calcula avgResolutionDays a partir da amostra de ações concluídas', async () => {
      const now = new Date('2026-03-20T00:00:00.000Z');
      const closedActions = [
        {
          id: 'ca-1',
          created_at: new Date(now.getTime() - 2 * 86400000),
          closed_at: now,
        },
      ] as unknown as CorrectiveAction[];
      const qb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        setParameters: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({
          total: '1',
          overdue: '0',
          done: '1',
          dueSoon: '0',
          criticalOpen: '0',
          highOpen: '0',
        }),
        getMany: jest.fn().mockResolvedValue(closedActions),
      };
      const repo = {
        createQueryBuilder: jest.fn().mockReturnValue(qb),
      };
      const service = makeService({
        correctiveActionsRepository: repo,
      });

      const result = await service.getSlaOverview();

      expect(result.avgResolutionDays).toBe('2.0');
    });
  });

  describe('getSlaBySite()', () => {
    it('agrupa por site.nome (coluna real da entidade Site, não site.name)', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        addGroupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([
          {
            siteId: 'site-1',
            siteName: 'Obra Central',
            total: '2',
            overdue: '1',
            criticalOpen: '1',
          },
        ]),
      };
      const repo = {
        createQueryBuilder: jest.fn().mockReturnValue(qb),
      };
      const service = makeService({
        correctiveActionsRepository: repo,
      });

      const result = await service.getSlaBySite();

      expect(qb.addSelect).toHaveBeenCalledWith('site.nome', 'siteName');
      expect(qb.groupBy).toHaveBeenCalledWith('site.nome');
      expect(result[0]).toMatchObject({
        siteId: 'site-1',
        site: 'Obra Central',
        total: 2,
        overdue: 1,
        criticalOpen: 1,
      });
    });
  });
});
