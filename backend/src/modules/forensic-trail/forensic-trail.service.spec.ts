import { DataSource, EntityManager, Repository } from 'typeorm';
import type { PoolClient } from 'pg';
import { requestContextStorage } from '../../shared/middleware/request-context.middleware';
import { ForensicTrailEvent } from './entities/forensic-trail-event.entity';
import { ForensicTrailService } from './forensic-trail.service';

describe('ForensicTrailService', () => {
  let service: ForensicTrailService;
  let repository: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    manager: EntityManager;
  };
  let manager: {
    getRepository: jest.Mock;
    query: jest.Mock;
  };
  let dataSource: {
    transaction: jest.Mock;
    options: DataSource['options'];
  };

  beforeEach(() => {
    repository = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn(
        (input: Partial<ForensicTrailEvent>) => input as ForensicTrailEvent,
      ),
      save: jest.fn((input: ForensicTrailEvent) =>
        Promise.resolve({ ...input, id: 'event-1' }),
      ),
      manager: {} as EntityManager,
    };
    manager = {
      getRepository: jest.fn(() => repository),
      query: jest.fn(() => Promise.resolve([])),
    };
    dataSource = {
      options: { type: 'postgres' },
      transaction: jest.fn(
        async (callback: (tx: EntityManager) => Promise<unknown>) =>
          callback(manager as unknown as EntityManager),
      ),
    };

    service = new ForensicTrailService(
      repository as unknown as Repository<ForensicTrailEvent>,
      dataSource as unknown as DataSource,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('gera evento append-only com sequência e hash encadeado', async () => {
    const result = await service.append({
      eventType: 'FINAL_DOCUMENT_REGISTERED',
      module: 'pt',
      entityId: 'pt-1',
      companyId: 'company-1',
      userId: 'user-1',
      metadata: { documentCode: 'PT-2026-AAA' },
    });

    expect(result.id).toBe('event-1');
    expect(result.stream_key).toBe('company-1:pt:pt-1');
    expect(result.stream_sequence).toBe(1);
    expect(result.previous_event_hash).toBeNull();
    expect(result.event_hash).toMatch(/^[a-f0-9]{64}$/);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    // Garante tenant context mesmo fora do AsyncLocalStorage (ex.: tenant_switch audit)
    expect(manager.query).toHaveBeenCalledWith(
      `SELECT set_config('app.current_company_id', $1, true)`,
      ['company-1'],
    );
    expect(manager.query).toHaveBeenCalledWith(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['company-1:pt:pt-1'],
    );
  });

  it('encadeia o hash e usa contexto da requisição quando disponível', async () => {
    repository.findOne.mockResolvedValue({
      id: 'event-previous',
      stream_sequence: 2,
      event_hash: 'a'.repeat(64),
    });

    const store = new Map<string, unknown>([
      ['requestId', 'req-1'],
      ['userId', 'user-context'],
      ['companyId', 'company-context'],
      ['ip', '10.0.0.1'],
      ['userAgent', 'jest-agent'],
    ]);

    const result = await requestContextStorage.run(store, () =>
      service.append({
        eventType: 'SIGNATURE_RECORDED',
        module: 'apr',
        entityId: 'apr-1',
        metadata: { signatureType: 'hmac' },
      }),
    );

    expect(result.stream_key).toBe('company-context:apr:apr-1');
    expect(result.stream_sequence).toBe(3);
    expect(result.previous_event_hash).toBe('a'.repeat(64));
    expect(result.request_id).toBe('req-1');
    expect(result.user_id).toBe('user-context');
    expect(result.ip).toBe('10.0.0.1');
    expect(result.user_agent).toBe('jest-agent');
  });

  it('persiste evento global pelo client privilegiado', async () => {
    const client = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockImplementationOnce((_sql: string, parameters: unknown[]) =>
          Promise.resolve({
            rows: [
              {
                id: 'event-privileged',
                stream_key: parameters[0],
                stream_sequence: parameters[1],
                event_type: parameters[2],
                module: parameters[3],
                entity_id: parameters[4],
                company_id: parameters[5],
                event_hash: parameters[12],
              },
            ],
          }),
        ),
    };

    const result = await service.appendWithPrivilegedClient(
      {
        eventType: 'dr_execution_started',
        module: 'disaster-recovery',
        entityId: 'execution-1',
      },
      client as unknown as PoolClient,
    );

    expect(result.id).toBe('event-privileged');
    expect(result.stream_key).toBe('global:disaster-recovery:execution-1');
    expect(client.query).toHaveBeenNthCalledWith(
      1,
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['global:disaster-recovery:execution-1'],
    );
    const insertCall = client.query.mock.calls.at(2) as [string, unknown[]];
    expect(insertCall[0]).toContain('INSERT INTO "forensic_trail_events"');
  });

  describe('appendGlobalSecurityEvent', () => {
    const entityId = 'a'.repeat(64);

    it('encadeia o evento global pela função restrita, sem gravar direto', async () => {
      manager.query
        .mockResolvedValueOnce([]) // lock
        .mockResolvedValueOnce([
          { stream_sequence: 2, event_hash: 'b'.repeat(64) },
        ])
        .mockResolvedValueOnce([{ append_global_security_event: 'event-3' }]);

      await service.appendGlobalSecurityEvent({
        eventType: 'AUTH_BRUTE_FORCE_ACCOUNT_BLOCKED',
        entityId,
        metadata: { subject: 'cpf' },
      });

      expect(manager.query).toHaveBeenNthCalledWith(
        1,
        'SELECT pg_advisory_xact_lock(hashtext($1))',
        [`global:security:${entityId}`],
      );
      expect(manager.query).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining(
          'public.forensic_global_security_stream_head($1)',
        ),
        [entityId],
      );
      const [sql, params] = manager.query.mock.calls[2] as [string, unknown[]];
      expect(sql).toContain('public.append_global_security_event(');
      expect(params.slice(0, 4)).toEqual([
        'AUTH_BRUTE_FORCE_ACCOUNT_BLOCKED',
        entityId,
        3,
        'b'.repeat(64),
      ]);
      expect(params[4]).toMatch(/^[a-f0-9]{64}$/);
      expect(params[8]).toBe(JSON.stringify({ subject: 'cpf' }));
      // Nenhuma gravação pelo repositório nem contexto de empresa.
      expect(repository.save).not.toHaveBeenCalled();
      expect(manager.query).not.toHaveBeenCalledWith(
        expect.stringContaining('app.current_company_id'),
        expect.anything(),
      );
    });

    it('começa a cadeia quando não há evento anterior', async () => {
      manager.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await service.appendGlobalSecurityEvent({
        eventType: 'AUTH_BRUTE_FORCE_ACCOUNT_BLOCKED',
        entityId,
      });

      const [, params] = manager.query.mock.calls[2] as [string, unknown[]];
      expect(params[2]).toBe(1);
      expect(params[3]).toBeNull();
      expect(params[8]).toBeNull();
    });

    it('propaga a recusa do banco', async () => {
      manager.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(
          new Error('global security event type not allowed'),
        );

      await expect(
        service.appendGlobalSecurityEvent({ eventType: 'OUTRO', entityId }),
      ).rejects.toThrow('not allowed');
    });
  });
});
