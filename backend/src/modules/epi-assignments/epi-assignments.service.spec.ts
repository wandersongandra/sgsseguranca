import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { TenantService } from '../../shared/tenant/tenant.service';
import { EpiAssignment } from './entities/epi-assignment.entity';
import { EpiAssignmentsService } from './epi-assignments.service';
import { Epi } from '../epis/entities/epi.entity';
import { User } from '../users/entities/user.entity';
import { AuditService } from '../audit-trail/audit.service';
import { SignatureTimestampService } from '../../shared/services/signature-timestamp.service';

const cloneAssignment = (
  dto: Partial<EpiAssignment>,
): Partial<EpiAssignment> => ({ ...dto });

function makeQb() {
  const qb = {
    withDeleted: jest.fn().mockReturnThis(),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  };
  return qb;
}

function makeService(overrides: {
  tenantId?: string;
  assignmentsRepository?: Partial<Repository<EpiAssignment>>;
  episRepository?: Partial<Repository<Epi>>;
  sitesRepository?: { findOne: jest.Mock };
  usersRepository?: Partial<Repository<User>>;
  auditService?: AuditService;
}) {
  // Extract override functions early so the transaction closure captures them
  const epiFindOne =
    overrides.episRepository?.findOne ?? jest.fn().mockResolvedValue(null);
  const assignCreate =
    overrides.assignmentsRepository?.create ??
    jest.fn((dto: Partial<EpiAssignment>) => cloneAssignment(dto));
  const assignSave =
    overrides.assignmentsRepository?.save ??
    jest.fn((entity: Partial<EpiAssignment>) =>
      Promise.resolve(entity as EpiAssignment),
    );

  const assignmentsRepository = {
    create: assignCreate,
    save: assignSave,
    findOne: jest.fn().mockResolvedValue(null),
    createQueryBuilder: jest.fn().mockReturnValue(makeQb()),
    // SGS-EPI-BR-007: create() now wraps stock check + save in a transaction
    manager: {
      transaction: jest.fn(async (cb: (trx: unknown) => Promise<unknown>) => {
        const trx = {
          getRepository: (entity: unknown) => {
            if (entity === Epi) return { findOne: epiFindOne };
            return { create: assignCreate, save: assignSave };
          },
          query: jest.fn().mockResolvedValue(undefined),
        };
        return cb(trx);
      }),
    },
    ...(overrides.assignmentsRepository ?? {}),
  } as unknown as Repository<EpiAssignment>;

  const episRepository = {
    findOne: epiFindOne,
    ...(overrides.episRepository ?? {}),
  } as unknown as Repository<Epi>;

  const usersRepository = {
    findOne: jest.fn().mockResolvedValue(null),
    ...overrides.usersRepository,
  } as unknown as Repository<User>;

  const tenantService = {
    getTenantId: jest.fn().mockReturnValue(overrides.tenantId ?? 'company-1'),
  } as unknown as TenantService;

  const auditService =
    overrides.auditService ??
    ({
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService);

  const signatureTimestampService = {
    issueFromRaw: jest.fn().mockReturnValue({
      signature_hash: 'hash',
      timestamp_token: null,
      timestamp_issued_at: null,
    }),
  } as unknown as SignatureTimestampService;

  return new EpiAssignmentsService(
    assignmentsRepository,
    episRepository,
    (overrides.sitesRepository ?? {}) as never,
    usersRepository,
    tenantService,
    signatureTimestampService,
    auditService,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('EpiAssignmentsService', () => {
  describe('create()', () => {
    it('throws NotFoundException when EPI does not belong to the company', async () => {
      const service = makeService({
        episRepository: { findOne: jest.fn().mockResolvedValue(null) },
        usersRepository: { findOne: jest.fn().mockResolvedValue({ id: 'u1' }) },
      });

      await expect(
        service.create({
          epi_id: 'epi-1',
          user_id: 'u1',
          assinatura_entrega: {
            signature_data: 'data',
            signer_name: 'Test',
            signature_type: 'drawn',
          },
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException (400) when EPI was removed from catalog', async () => {
      const service = makeService({
        episRepository: {
          findOne: jest.fn(({ withDeleted }: { withDeleted?: boolean } = {}) =>
            Promise.resolve(
              withDeleted
                ? ({ id: 'epi-removed', deleted_at: new Date() } as Epi)
                : null,
            ),
          ),
        },
        usersRepository: { findOne: jest.fn().mockResolvedValue({ id: 'u1' }) },
      });

      await expect(
        service.create({
          epi_id: 'epi-removed',
          user_id: 'u1',
          assinatura_entrega: {
            signature_data: 'data',
            signer_name: 'Test',
            signature_type: 'drawn',
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws BadRequestException (400) when site was removed from catalog', async () => {
      const service = makeService({
        sitesRepository: {
          findOne: jest.fn(({ withDeleted }: { withDeleted?: boolean } = {}) =>
            Promise.resolve(
              withDeleted
                ? { id: 'site-removed', deleted_at: new Date() }
                : null,
            ),
          ),
        },
        episRepository: {
          findOne: jest.fn().mockResolvedValue({ id: 'epi-1', status: true }),
        },
        usersRepository: { findOne: jest.fn().mockResolvedValue({ id: 'u1' }) },
      });

      await expect(
        service.create({
          epi_id: 'epi-1',
          user_id: 'u1',
          site_id: 'site-removed',
          assinatura_entrega: {
            signature_data: 'data',
            signer_name: 'Test',
            signature_type: 'drawn',
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws NotFoundException when user does not belong to the company', async () => {
      const mockEpi = { id: 'epi-1', ca: 'CA-001', validade_ca: null };
      const service = makeService({
        episRepository: { findOne: jest.fn().mockResolvedValue(mockEpi) },
        usersRepository: { findOne: jest.fn().mockResolvedValue(null) },
      });

      await expect(
        service.create({
          epi_id: 'epi-1',
          user_id: 'u1',
          assinatura_entrega: {
            signature_data: 'data',
            signer_name: 'Test',
            signature_type: 'drawn',
          },
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException (400) when EPI was removed from catalog', async () => {
      const service = makeService({
        episRepository: {
          findOne: jest.fn(({ withDeleted }: { withDeleted?: boolean } = {}) =>
            Promise.resolve(
              withDeleted
                ? ({ id: 'epi-removed', deleted_at: new Date() } as Epi)
                : null,
            ),
          ),
        },
        usersRepository: { findOne: jest.fn().mockResolvedValue({ id: 'u1' }) },
      });

      await expect(
        service.create({
          epi_id: 'epi-removed',
          user_id: 'u1',
          assinatura_entrega: {
            signature_data: 'data',
            signer_name: 'Test',
            signature_type: 'drawn',
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws BadRequestException (400) when site was removed from catalog', async () => {
      const service = makeService({
        sitesRepository: {
          findOne: jest.fn(({ withDeleted }: { withDeleted?: boolean } = {}) =>
            Promise.resolve(
              withDeleted
                ? { id: 'site-removed', deleted_at: new Date() }
                : null,
            ),
          ),
        },
        episRepository: {
          findOne: jest.fn().mockResolvedValue({ id: 'epi-1', status: true }),
        },
        usersRepository: { findOne: jest.fn().mockResolvedValue({ id: 'u1' }) },
      });

      await expect(
        service.create({
          epi_id: 'epi-1',
          user_id: 'u1',
          site_id: 'site-removed',
          assinatura_entrega: {
            signature_data: 'data',
            signer_name: 'Test',
            signature_type: 'drawn',
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('creates assignment with status entregue and sets entregue_em', async () => {
      const mockEpi = { id: 'epi-1', ca: 'CA-001', validade_ca: null };
      const mockUser = { id: 'u1', company_id: 'company-1' };
      const created: Partial<EpiAssignment> = {};

      const service = makeService({
        episRepository: { findOne: jest.fn().mockResolvedValue(mockEpi) },
        usersRepository: { findOne: jest.fn().mockResolvedValue(mockUser) },
        assignmentsRepository: {
          create: jest.fn((dto) => {
            Object.assign(created, dto);
            return dto as EpiAssignment;
          }),
          save: jest.fn((entity: Partial<EpiAssignment>) =>
            Promise.resolve(entity as EpiAssignment),
          ),
        } as unknown as Partial<Repository<EpiAssignment>>,
      });

      const sig = {
        signature_data: 'data',
        signer_name: 'Test',
        signature_type: 'drawn',
      } as never;
      await service.create({
        epi_id: 'epi-1',
        user_id: 'u1',
        assinatura_entrega: sig,
      });

      expect(created.status).toBe('entregue');
      expect(created.entregue_em).toBeInstanceOf(Date);
    });

    it('copies ca and validade_ca from the EPI to the assignment', async () => {
      const validadeDate = new Date('2099-12-31');
      const mockEpi = {
        id: 'epi-1',
        ca: 'CA-999',
        validade_ca: validadeDate,
        status: true,
      };
      const mockUser = { id: 'u1', company_id: 'company-1' };
      const created: Partial<EpiAssignment> = {};

      const service = makeService({
        episRepository: { findOne: jest.fn().mockResolvedValue(mockEpi) },
        usersRepository: { findOne: jest.fn().mockResolvedValue(mockUser) },
        assignmentsRepository: {
          create: jest.fn((dto) => {
            Object.assign(created, dto);
            return dto as EpiAssignment;
          }),
          save: jest.fn((entity: Partial<EpiAssignment>) =>
            Promise.resolve(entity as EpiAssignment),
          ),
        } as unknown as Partial<Repository<EpiAssignment>>,
      });

      const sig = {
        signature_data: 'data',
        signer_name: 'Test',
        signature_type: 'drawn',
      } as never;
      await service.create({
        epi_id: 'epi-1',
        user_id: 'u1',
        assinatura_entrega: sig,
      });

      expect(created.ca).toBe('CA-999');
      expect(created.validade_ca).toBe(validadeDate);
    });
  });

  describe('findOne()', () => {
    it('throws NotFoundException when assignment does not exist', async () => {
      const service = makeService({
        assignmentsRepository: { findOne: jest.fn().mockResolvedValue(null) },
      });

      await expect(service.findOne('nonexistent-id')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('returns the assignment when found', async () => {
      const mockAssignment = { id: 'assign-1', company_id: 'company-1' };
      const service = makeService({
        assignmentsRepository: {
          findOne: jest.fn().mockResolvedValue(mockAssignment),
        },
      });

      const result = await service.findOne('assign-1');

      expect(result.id).toBe('assign-1');
    });
  });

  describe('getTenantIdOrThrow()', () => {
    it('throws BadRequestException when tenant context is not set', async () => {
      const service = makeService({ tenantId: '' });

      await expect(
        service.create({
          epi_id: 'epi-1',
          user_id: 'u1',
          assinatura_entrega: {
            signature_data: 'data',
            signer_name: 'Test',
            signature_type: 'drawn',
          },
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('findPaginated()', () => {
    it('exclui atribuições soft-deletadas (deleted_at IS NULL)', async () => {
      // Regressão LGPD: vencidos os 20 anos de guarda, a entrega do titular que
      // pediu exclusão é anonimizada e soft-deletada. Sem este filtro, ela
      // continuaria aparecendo na listagem.
      const qb = makeQb();
      const service = makeService({
        assignmentsRepository: {
          createQueryBuilder: jest.fn().mockReturnValue(qb),
        },
      });

      await service.findPaginated({});

      expect(qb.andWhere).toHaveBeenCalledWith('assignment.deleted_at IS NULL');
    });

    it('mostra o trabalhador removido e, na exclusão LGPD, o nome guardado', async () => {
      const qb = makeQb();
      qb.getManyAndCount.mockResolvedValue([
        [
          { id: 'removido', user: { nome: 'Trabalhador Removido' } },
          {
            id: 'lgpd',
            nome_trabalhador: 'Titular Excluído',
            user: { nome: 'Usuário Removido' },
          },
        ],
        2,
      ]);
      const service = makeService({
        assignmentsRepository: {
          createQueryBuilder: jest.fn().mockReturnValue(qb),
        },
      });

      const page = await service.findPaginated({});

      // Sem withDeleted antes das junções, o TypeORM esconde o cadastro removido.
      expect(qb.withDeleted.mock.invocationCallOrder[0]).toBeLessThan(
        qb.leftJoinAndSelect.mock.invocationCallOrder[0],
      );
      expect(page.data.map((item) => item.user.nome)).toEqual([
        'Trabalhador Removido',
        'Titular Excluído',
      ]);
    });
  });

  describe('update() concorrente com finalização', () => {
    it('converte NOWAIT em conflito e não executa save após colisão', async () => {
      const lockError = new Error('row lock unavailable') as Error & {
        code?: string;
      };
      lockError.code = '55P03';
      const repo = {
        findOne: jest.fn().mockRejectedValue(lockError),
        save: jest.fn(),
      };
      const service = makeService({
        assignmentsRepository: {
          manager: {
            transaction: jest.fn(
              (
                callback: (trx: {
                  getRepository: () => typeof repo;
                }) => Promise<unknown>,
              ) => callback({ getRepository: () => repo }),
            ),
          },
        } as never,
      });

      await expect(
        service.update('assignment-1', { observacoes: 'segunda escrita' }),
      ).rejects.toThrow('Ficha em processamento');
      expect(repo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          lock: { mode: 'for_no_key_update', onLocked: 'nowait' },
        }),
      );
      expect(repo.save).not.toHaveBeenCalled();
    });

    it.each([
      {
        label: 'assinatura',
        assignment: {
          assinatura_entrega: { signature_hash: 'signed-hash' },
          pdf_file_key: null,
        },
      },
      {
        label: 'PDF final',
        assignment: {
          assinatura_entrega: { signature_hash: null },
          pdf_file_key: 'documents/company-1/epi/final.pdf',
        },
      },
    ])(
      'rejeita alteração após $label dentro da transação',
      async ({ assignment }) => {
        const saved = {
          id: 'assignment-1',
          company_id: 'company-1',
          site_id: null,
          status: 'entregue',
          ...assignment,
        } as unknown as EpiAssignment;
        const repo = {
          findOne: jest.fn().mockResolvedValue(saved),
          save: jest.fn(),
        };
        const service = makeService({
          assignmentsRepository: {
            manager: {
              transaction: (callback: (trx: unknown) => Promise<unknown>) =>
                callback({ getRepository: () => repo }),
            },
          } as never,
        });

        await expect(
          service.update('assignment-1', { observacoes: 'alteração indevida' }),
        ).rejects.toThrow(/assinada ou com PDF final/);
        expect(repo.save).not.toHaveBeenCalled();
      },
    );
  });

  describe('auditoria gravada na mesma transação do estoque', () => {
    const signature = {
      signature_data: 'data',
      signer_name: 'Test',
      signature_type: 'drawn',
    } as never;

    const harness = (assignment?: Partial<EpiAssignment>) => {
      const events: string[] = [];
      const trx = {
        getRepository: (entity: unknown) => {
          if (entity === Epi) {
            return {
              findOne: jest.fn().mockResolvedValue({
                id: 'epi-1',
                company_id: 'company-1',
                quantidade_estoque: 10,
              }),
            };
          }
          return {
            create: jest.fn((dto: Partial<EpiAssignment>) => dto),
            findOne: jest.fn().mockResolvedValue(assignment ?? null),
            save: jest.fn((entity: Partial<EpiAssignment>) => {
              events.push('save');
              return Promise.resolve({
                id: 'assignment-1',
                company_id: 'company-1',
                epi_id: 'epi-1',
                user_id: 'u1',
                quantidade: 1,
                ...entity,
              });
            }),
          };
        },
        query: jest.fn(() => {
          events.push('stock');
          return Promise.resolve(undefined);
        }),
      };
      const auditLog = jest.fn((): Promise<void> => {
        events.push('audit');
        return Promise.resolve();
      });
      const transaction = jest.fn(
        async (callback: (manager: unknown) => Promise<unknown>) => {
          try {
            const result = await callback(trx);
            events.push('commit');
            return result;
          } catch (error) {
            events.push('rollback');
            throw error;
          }
        },
      );
      const service = makeService({
        episRepository: {
          findOne: jest.fn().mockResolvedValue({
            id: 'epi-1',
            ca: 'CA-001',
            validade_ca: null,
          }),
        },
        usersRepository: {
          findOne: jest
            .fn()
            .mockResolvedValue({ id: 'u1', company_id: 'company-1' }),
        },
        assignmentsRepository: { manager: { transaction } } as never,
        auditService: { log: auditLog } as unknown as AuditService,
      });
      return { service, events, trx, auditLog };
    };

    const entregue = () =>
      ({
        id: 'assignment-1',
        company_id: 'company-1',
        site_id: null,
        epi_id: 'epi-1',
        user_id: 'u1',
        quantidade: 1,
        status: 'entregue',
        assinatura_entrega: null,
        pdf_file_key: null,
      }) as unknown as EpiAssignment;

    it.each([
      {
        operation: 'return',
        label: 'assinatura',
        state: {
          assinatura_entrega: { signature_hash: 'signed-hash' } as never,
          pdf_file_key: null,
        },
      },
      {
        operation: 'return',
        label: 'PDF final',
        state: {
          assinatura_entrega: { signature_hash: 'signed-hash' } as never,
          pdf_file_key: 'documents/company-1/epi/final.pdf',
        },
      },
      {
        operation: 'replace',
        label: 'assinatura',
        state: {
          assinatura_entrega: { signature_hash: 'signed-hash' } as never,
          pdf_file_key: null,
        },
      },
      {
        operation: 'replace',
        label: 'PDF final',
        state: {
          assinatura_entrega: { signature_hash: 'signed-hash' } as never,
          pdf_file_key: 'documents/company-1/epi/final.pdf',
        },
      },
    ])(
      '$operation registra evento novo após $label sem mexer na entrega',
      async ({ operation, state }) => {
        const delivery = {
          ...entregue(),
          ...state,
          entregue_em: new Date('2026-11-10T12:00:00Z'),
          observacoes: 'Entregue no almoxarifado',
        } as EpiAssignment;
        const signedStamp = delivery.assinatura_entrega;
        const { service, events } = harness(delivery);

        const result =
          operation === 'return'
            ? await service.returnAssignment(
                'assignment-1',
                {
                  motivo_devolucao: 'fim do uso',
                  observacoes: 'sem avarias',
                  assinatura_devolucao: signature,
                },
                'actor-1',
              )
            : await service.replaceAssignment(
                'assignment-1',
                { motivo_substituicao: 'desgaste', observacoes: 'trocado' },
                'actor-1',
              );

        expect(events).toEqual(['save', 'stock', 'audit', 'commit']);
        expect(result.status).toBe(
          operation === 'return' ? 'devolvido' : 'substituido',
        );
        expect(result.devolvido_em).toBeInstanceOf(Date);
        expect(result.motivo_devolucao).toBe(
          operation === 'return'
            ? 'fim do uso\nObservações: sem avarias'
            : 'Substituição: desgaste\nObservações: trocado',
        );
        // A entrega assinada e o PDF emitido não mudam.
        expect(result.assinatura_entrega).toBe(signedStamp);
        expect(result.pdf_file_key).toBe(state.pdf_file_key);
        expect(result.observacoes).toBe('Entregue no almoxarifado');
        expect(result.entregue_em).toEqual(new Date('2026-11-10T12:00:00Z'));
      },
    );

    it.each(['devolvido', 'substituido'])(
      'não registra nova devolução sobre ficha já %s',
      async (status) => {
        const { service, events } = harness({
          ...entregue(),
          status,
        } as EpiAssignment);

        await expect(
          service.replaceAssignment(
            'assignment-1',
            { motivo_substituicao: 'desgaste' },
            'actor-1',
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(events).toEqual(['rollback']);
      },
    );

    it('create: baixa o estoque e audita com o manager, antes do commit', async () => {
      const { service, events, trx, auditLog } = harness();

      await service.create(
        { epi_id: 'epi-1', user_id: 'u1', assinatura_entrega: signature },
        'actor-1',
      );

      expect(events).toEqual(['save', 'stock', 'audit', 'commit']);
      expect((auditLog.mock.calls as unknown[][])[0]?.[1]).toEqual({
        manager: trx,
      });
    });

    it('create: falha da auditoria desfaz a baixa de estoque', async () => {
      const { service, events, auditLog } = harness();
      auditLog.mockRejectedValueOnce(new Error('audit insert failed'));

      await expect(
        service.create(
          { epi_id: 'epi-1', user_id: 'u1', assinatura_entrega: signature },
          'actor-1',
        ),
      ).rejects.toThrow('audit insert failed');

      expect(events).toEqual(['save', 'stock', 'rollback']);
    });

    it('update: audita com o manager antes do commit', async () => {
      const { service, events, trx, auditLog } = harness(entregue());

      await service.update(
        'assignment-1',
        { observacoes: 'ajuste' },
        'actor-1',
      );

      expect(events).toEqual(['save', 'audit', 'commit']);
      expect((auditLog.mock.calls as unknown[][])[0]?.[1]).toEqual({
        manager: trx,
      });
    });

    it('returnAssignment: devolve o estoque e audita na mesma transação', async () => {
      const { service, events, trx, auditLog } = harness(entregue());

      await service.returnAssignment(
        'assignment-1',
        { motivo_devolucao: 'fim do uso', assinatura_devolucao: signature },
        'actor-1',
      );

      expect(events).toEqual(['save', 'stock', 'audit', 'commit']);
      expect((auditLog.mock.calls as unknown[][])[0]?.[1]).toEqual({
        manager: trx,
      });
    });

    it('returnAssignment: falha da auditoria desfaz a devolução ao estoque', async () => {
      const { service, events, auditLog } = harness(entregue());
      auditLog.mockRejectedValueOnce(new Error('audit insert failed'));

      await expect(
        service.returnAssignment(
          'assignment-1',
          { motivo_devolucao: 'fim do uso', assinatura_devolucao: signature },
          'actor-1',
        ),
      ).rejects.toThrow('audit insert failed');

      expect(events).toEqual(['save', 'stock', 'rollback']);
    });

    it('replaceAssignment: devolve o estoque e audita na mesma transação', async () => {
      const { service, events, trx, auditLog } = harness(entregue());

      await service.replaceAssignment(
        'assignment-1',
        { motivo_substituicao: 'desgaste' },
        'actor-1',
      );

      expect(events).toEqual(['save', 'stock', 'audit', 'commit']);
      expect((auditLog.mock.calls as unknown[][])[0]?.[1]).toEqual({
        manager: trx,
      });
    });
  });
});
