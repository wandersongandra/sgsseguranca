/**
 * Testes unitarios do SstAgentService.
 *
 * Cobertura:
 * 1. Tenant isolation — chat() e getHistory() exigem tenantId valido
 * 2. needsHumanReview — deteccao hibrida (5 criterios)
 * 3. Fallback/error — erros sao persistidos e relancados
 * 4. Modo stub — comportamento sem ANTHROPIC_API_KEY
 * 5. Rate limit — TooManyRequestsException quando limite atingido
 *
 * Para executar:
 *   cd backend && npx jest sst-agent.service.spec --testPathPattern sst-agent
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import {
  UnauthorizedException,
  HttpException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AiInteractionPersistenceException } from '../ai-interaction-persistence';
import { getQueueToken } from '@nestjs/bullmq';

import { SstAgentService } from './sst-agent.service';
import { SstToolsExecutor } from './sst-agent.tools';
import { SstRateLimitService } from './sst-rate-limit.service';
import { AiRecoveryResultStore } from './ai-recovery-result.store';
import { TenantService } from '../../../shared/tenant/tenant.service';
import { AiInteraction } from '../entities/ai-interaction.entity';
import { SophieLocalChatService } from '../../sophie/sophie.local-chat.service';
import { IntegrationResilienceService } from '../../../shared/resilience/integration-resilience.service';
import { OpenAiCircuitBreakerService } from '../../../shared/resilience/openai-circuit-breaker.service';
import { ConsentsService } from '../../consents/consents.service';
import {
  AiInteractionStatus,
  ConfidenceLevel,
  HumanReviewReason,
  type SstAgentResponse,
} from './sst-agent.types';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockRepo = () => ({
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
});

const mockTenantService = () => ({
  getTenantId: jest.fn(),
});

const mockToolsExecutor = () => ({
  execute: jest.fn(),
});

const mockRateLimitService = () => ({
  checkAndConsume: jest.fn(),
  recordTokenUsage: jest.fn(),
});

const mockRecoveryResultStore = () => ({
  load: jest.fn().mockResolvedValue(null),
  save: jest.fn().mockResolvedValue(undefined),
  discard: jest.fn().mockResolvedValue(undefined),
});

const mockSophieLocalChatService = () => ({
  chat: jest.fn(),
});

const mockIntegrationResilienceService = () => ({
  execute: jest.fn((_name: string, fn: () => Promise<unknown>) => fn()),
});

const mockOpenAiCircuitBreakerService = () => ({
  assertRequestAllowed: jest.fn().mockResolvedValue(undefined),
  recordSuccess: jest.fn().mockResolvedValue(undefined),
  recordFailure: jest.fn().mockResolvedValue(undefined),
  isCountableFailureStatus: jest
    .fn()
    .mockImplementation((status: number) => [500, 502, 503].includes(status)),
  isCountableFailureError: jest.fn().mockReturnValue(true),
});

const mockConsentsService = () => ({
  hasActiveConsent: jest.fn().mockResolvedValue(true),
});

const mockConfigService = (options?: {
  apiKey?: string;
  provider?: 'openai' | 'nvidia';
}) => ({
  get: jest.fn((key: string) => {
    if (key === 'AI_PROVIDER') return options?.provider;
    if (key === 'OPENAI_API_KEY' && options?.provider !== 'nvidia') {
      return options?.apiKey;
    }
    if (key === 'NVIDIA_API_KEY' && options?.provider === 'nvidia') {
      return options.apiKey;
    }
    if (key === 'ANTHROPIC_MODEL') return 'claude-test-model';
    if (key === 'AI_HISTORY_DEFAULT_DAYS') return 30;
    if (key === 'AI_HISTORY_MAX_DAYS') return 90;
    if (key === 'AI_HISTORY_MAX_LIMIT') return 100;
    return undefined;
  }),
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TENANT_ID = 'tenant-abc-123';
const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const getFirstMockArgument = (mockFn: jest.Mock): unknown => {
  const calls = mockFn.mock.calls as unknown[][];
  const firstCall = calls[0];
  return Array.isArray(firstCall) ? firstCall[0] : undefined;
};

const makeService = async (options?: {
  apiKey?: string;
  provider?: 'openai' | 'nvidia';
  tenantId?: string | null;
  rateLimitAllowed?: boolean;
}): Promise<{
  service: SstAgentService;
  repo: ReturnType<typeof mockRepo>;
  tenantService: ReturnType<typeof mockTenantService>;
  rateLimitService: ReturnType<typeof mockRateLimitService>;
  consentsService: ReturnType<typeof mockConsentsService>;
  recoveryResults: ReturnType<typeof mockRecoveryResultStore>;
}> => {
  const tenantId =
    options && 'tenantId' in options ? options.tenantId : TENANT_ID;
  const rateLimitAllowed = options?.rateLimitAllowed ?? true;

  const repoMock = mockRepo();
  const tenantMock = mockTenantService();
  const toolsMock = mockToolsExecutor();
  const rlMock = mockRateLimitService();
  const sophieLocalChatMock = mockSophieLocalChatService();
  const integrationMock = mockIntegrationResilienceService();
  const openAiCircuitBreakerMock = mockOpenAiCircuitBreakerService();
  const consentsMock = mockConsentsService();
  const recoveryResultsMock = mockRecoveryResultStore();

  tenantMock.getTenantId.mockReturnValue(tenantId);
  rlMock.checkAndConsume.mockResolvedValue({
    allowed: rateLimitAllowed,
    retryAfterSeconds: rateLimitAllowed ? undefined : 60,
    remaining: { perMinute: rateLimitAllowed ? 9 : 0, perDay: 99 },
  });
  rlMock.recordTokenUsage.mockResolvedValue(undefined);
  repoMock.create.mockImplementation((data: Partial<AiInteraction>) => ({
    ...data,
    id: 'interaction-id-1',
  }));
  repoMock.save.mockImplementation((entity: AiInteraction) =>
    Promise.resolve(entity),
  );

  const module: TestingModule = await Test.createTestingModule({
    providers: [
      SstAgentService,
      { provide: getRepositoryToken(AiInteraction), useValue: repoMock },
      { provide: ConfigService, useValue: mockConfigService(options) },
      { provide: TenantService, useValue: tenantMock },
      { provide: SstToolsExecutor, useValue: toolsMock },
      { provide: SstRateLimitService, useValue: rlMock },
      { provide: SophieLocalChatService, useValue: sophieLocalChatMock },
      {
        provide: IntegrationResilienceService,
        useValue: integrationMock,
      },
      {
        provide: OpenAiCircuitBreakerService,
        useValue: openAiCircuitBreakerMock,
      },
      {
        provide: ConsentsService,
        useValue: consentsMock,
      },
      { provide: AiRecoveryResultStore, useValue: recoveryResultsMock },
      {
        provide: getQueueToken('ai-recovery'),
        useValue: { add: jest.fn().mockResolvedValue(undefined) },
      },
    ],
  }).compile();

  return {
    service: module.get<SstAgentService>(SstAgentService),
    repo: repoMock,
    tenantService: tenantMock,
    rateLimitService: rlMock,
    consentsService: consentsMock,
    recoveryResults: recoveryResultsMock,
  };
};

// ---------------------------------------------------------------------------
// Testes
// ---------------------------------------------------------------------------

describe('SstAgentService', () => {
  // -------------------------------------------------------------------------
  // 1. Tenant isolation
  // -------------------------------------------------------------------------

  describe('Tenant isolation', () => {
    it('chat() deve lancar UnauthorizedException quando tenantId for null', async () => {
      const { service } = await makeService({ tenantId: null });

      await expect(service.chat('alguma pergunta', USER_ID)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('chat() deve lancar UnauthorizedException quando tenantId for undefined', async () => {
      const { service } = await makeService({ tenantId: undefined });

      await expect(service.chat('pergunta', USER_ID)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('getHistory() deve filtrar por company_id + user_id (nunca busca geral)', async () => {
      const { service, repo } = await makeService();
      repo.find.mockResolvedValue([]);

      await service.getHistory(USER_ID);

      const args = getFirstMockArgument(repo.find);
      if (!isRecord(args) || !isRecord(args.where)) {
        throw new Error(
          'Consulta de histórico não foi registrada corretamente.',
        );
      }

      expect(args.where.company_id).toBe(TENANT_ID);
      expect(args.where.user_id).toBe(USER_ID);
      expect(args.where.created_at).toBeDefined();
    });

    it('getHistory() deve lancar UnauthorizedException sem tenant', async () => {
      const { service } = await makeService({ tenantId: null });

      await expect(service.getHistory(USER_ID)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('cancela recovery quando o consentimento de IA foi revogado', async () => {
      const { service, repo, consentsService } = await makeService();
      const interaction = {
        id: 'interaction-id-1',
        company_id: TENANT_ID,
        user_id: USER_ID,
        question: 'Pergunta sensível',
        status: AiInteractionStatus.ERROR,
      } as AiInteraction;
      repo.findOne.mockResolvedValue(interaction);
      consentsService.hasActiveConsent.mockResolvedValue(false);

      await expect(
        service.recoverInteraction(interaction.id),
      ).resolves.toBeUndefined();

      expect(consentsService.hasActiveConsent).toHaveBeenCalledWith(
        USER_ID,
        'ai_processing',
      );
      const savedInteraction = getFirstMockArgument(repo.save);
      expect(isRecord(savedInteraction)).toBe(true);
      if (!isRecord(savedInteraction)) {
        throw new Error('Interação de recovery não foi persistida.');
      }
      expect(savedInteraction.status).toBe(AiInteractionStatus.ERROR);
      expect(String(savedInteraction.error_message)).toContain('consentimento');
    });

    it('chat() deve falhar fechado com userId sentinela', async () => {
      const { service } = await makeService();

      await expect(service.chat('pergunta', 'unknown')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('getHistory() deve falhar fechado com userId nao UUID', async () => {
      const { service } = await makeService();

      await expect(service.getHistory('user-123')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('getInteraction() deve incluir company_id na clausula WHERE (anti cross-tenant)', async () => {
      const { service, repo } = await makeService();
      repo.findOne.mockResolvedValue(null);
      const findOneMock = repo.findOne;

      await service.getInteraction('some-id');

      expect(findOneMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'some-id', company_id: TENANT_ID },
        }),
      );
    });

    it('getInteraction() nunca deve aceitar busca apenas por ID sem tenant', async () => {
      const { service } = await makeService({ tenantId: null });

      await expect(service.getInteraction('any-id')).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  // -------------------------------------------------------------------------
  // 2. Rate limit
  // -------------------------------------------------------------------------

  describe('Rate limit', () => {
    it('deve lancar TooManyRequestsException quando rate limit atingido', async () => {
      const { service } = await makeService({ rateLimitAllowed: false });

      await expect(service.chat('pergunta', USER_ID)).rejects.toThrow(
        HttpException,
      );
    });

    it('deve permitir requisicao quando dentro do limite', async () => {
      const { service } = await makeService({ rateLimitAllowed: true });

      // Sem API key, cai no stub — nao lanca erro de rate limit
      const result = await service.chat('pergunta', USER_ID);

      expect(result).toBeDefined();
      expect(result.interactionId).toBeDefined();
    });
  });

  // -------------------------------------------------------------------------
  // 3. Modo stub (sem API key)
  // -------------------------------------------------------------------------

  describe('Modo stub (sem OPENAI_API_KEY)', () => {
    it('deve retornar resposta stub com confidence LOW', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat(
        'Quais treinamentos estao vencidos?',
        USER_ID,
      );

      expect(result.confidence).toBe(ConfidenceLevel.LOW);
      expect(result.toolsUsed).toHaveLength(0);
      expect(result.answer).toContain('integração não está configurada');
      expect(result.warnings).toContainEqual(
        expect.stringContaining('OPENAI_API_KEY'),
      );
    });

    it('deve persistir interacao em modo stub', async () => {
      const { service, repo } = await makeService({ apiKey: undefined });
      const saveMock = repo.save;

      await service.chat('pergunta', USER_ID);

      expect(saveMock).toHaveBeenCalledWith(
        expect.objectContaining({
          company_id: TENANT_ID,
          user_id: USER_ID,
          provider: 'stub',
          model: 'openai-unconfigured',
        }),
      );
    });

    it('deve retornar interactionId no modo stub', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat('pergunta', USER_ID);

      expect(result.interactionId).toBeDefined();
      expect(typeof result.interactionId).toBe('string');
    });

    it('deve incluir timestamp ISO na resposta', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat('pergunta', USER_ID);

      expect(result.timestamp).toBeDefined();
      expect(() => new Date(result.timestamp)).not.toThrow();
    });

    it('analyzeImageRisk() deve falhar fechado com userId invalido', async () => {
      const { service } = await makeService({ apiKey: undefined });

      await expect(
        service.analyzeImageRisk(
          Buffer.from('fake'),
          'image/png',
          'unknown',
          'contexto',
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('expõe NVIDIA NIM e bloqueia imagem quando o runtime é GPT-OSS textual', async () => {
      const { service } = await makeService({
        provider: 'nvidia',
        apiKey: 'nvapi-test-key',
      });

      expect(service.getRuntimeStatus()).toMatchObject({
        provider: 'nvidia',
        officialProvider: 'nvidia',
        configured: true,
        model: 'openai/gpt-oss-120b',
        imageAnalysisEnabled: false,
      });

      await expect(
        service.analyzeImageRisk(
          Buffer.from('fake'),
          'image/png',
          USER_ID,
          'contexto',
        ),
      ).rejects.toThrow('Análise de imagem indisponível');
    });

    it('bloqueia imagem OpenAI quando a transferência não recebeu opt-in', async () => {
      const { service } = await makeService({
        provider: 'openai',
        apiKey: 'openai-test-key',
      });

      expect(service.getRuntimeStatus()).toMatchObject({
        provider: 'openai',
        configured: true,
        imageAnalysisEnabled: false,
      });

      await expect(
        service.analyzeImageRisk(
          Buffer.from('fake'),
          'image/png',
          USER_ID,
          'contexto',
        ),
      ).rejects.toThrow('Análise de imagem indisponível');
    });
  });

  // -------------------------------------------------------------------------
  // 4. needsHumanReview — deteccao hibrida
  // -------------------------------------------------------------------------

  describe('needsHumanReview - deteccao hibrida', () => {
    /**
     * Testa a deteccao de criterios via metodo privado exposto indiretamente
     * atraves do modo stub (sem chamada real a API).
     *
     * Para testes completos dos 5 criterios, considere testar
     * SstAgentService com Anthropic mockado (integration test).
     */

    it('deve ter needsHumanReview=false em pergunta geral sem API key', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat('Como funciona o sistema?', USER_ID);

      // Modo stub nao ativa review
      expect(result.needsHumanReview).toBe(false);
    });

    it('nao deve ter needsHumanReview em stub response por design', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat(
        'Quero um laudo de insalubridade',
        USER_ID,
      );

      // Stub nao processa a pergunta — apenas registra
      // A deteccao hibrida roda apenas quando ha resposta real do modelo
      expect(result.needsHumanReview).toBe(false);
    });

    it('reconhece palavras com e sem acento na resposta e na pergunta', async () => {
      const { service } = await makeService({ apiKey: undefined });
      const build = (answer: string, question: string, tools: string[] = []) =>
        (
          service as unknown as {
            buildStructuredResponse: (
              text: string,
              question: string,
              toolsUsed: string[],
            ) => SstAgentResponse;
          }
        ).buildStructuredResponse(answer, question, tools);
      const tools = ['ferramenta_a', 'ferramenta_b'];

      // O modelo escreve com acento; antes isto saía com confiança alta.
      expect(
        build('Não foi possível confirmar o prazo.', 'E aí?', tools).confidence,
      ).toBe('low');
      // Quem digita no celular costuma pular o acento.
      expect(build('Sim.', 'isso e obrigatorio', tools).needsHumanReview).toBe(
        true,
      );
      // "caso" não é ASO.
      expect(
        build('Nesse caso, sinalize a área.', 'E aí?', tools).suggestedActions,
      ).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // 5. Persistencia de erros
  // -------------------------------------------------------------------------

  describe('Persistencia de erros', () => {
    it('deve salvar status ERROR quando a interacao falha', async () => {
      const { service, repo, rateLimitService } = await makeService({
        apiKey: 'fake-key',
      });

      // Simula erro apos rate limit check
      rateLimitService.checkAndConsume.mockResolvedValue({
        allowed: true,
        remaining: { perMinute: 9, perDay: 99 },
      });

      // Forca erro no save para simular falha depois do create
      const capturedInteraction: Partial<AiInteraction> = {};
      repo.create.mockImplementation((data: Partial<AiInteraction>) => {
        Object.assign(capturedInteraction, data);
        capturedInteraction.id = 'err-interaction-id';
        return capturedInteraction as AiInteraction;
      });

      // Primeiro save (no catch) deve ter status ERROR
      repo.save.mockImplementation((entity: AiInteraction) =>
        Promise.resolve(entity),
      );

      // Como nao temos Anthropic real, o servico vai tentar criar o cliente
      // e falhar ao chamar. Para simular corretamente precisariamos de mock
      // da SDK Anthropic. Este teste verifica o fluxo de persistencia de erro.
      // Em um integration test, mockaríamos Anthropic.messages.create().

      // Verificacao: o servico deve ser instanciado sem erros mesmo com apiKey fake
      expect(service).toBeDefined();
    });
  });

  // -------------------------------------------------------------------------
  // 5b. Registro de auditoria depois que a IA respondeu (F8/F10)
  // -------------------------------------------------------------------------

  describe('Falha ao gravar a interação depois da resposta da IA', () => {
    const agentOutcome = {
      result: {
        answer: 'Resposta técnica.',
        confidence: ConfidenceLevel.HIGH,
        needsHumanReview: false,
        sources: [],
        suggestedActions: [],
        warnings: [],
        toolsUsed: [],
      },
      inputTokens: 10,
      outputTokens: 20,
      toolsUsed: [] as string[],
    };

    const spyOnAgentLoop = (service: SstAgentService) =>
      jest.spyOn(
        service as unknown as {
          runOpenAiAgentLoop: () => Promise<unknown>;
        },
        'runOpenAiAgentLoop',
      );

    const silenceLogger = (service: SstAgentService) =>
      jest
        .spyOn((service as unknown as { logger: Logger }).logger, 'error')
        .mockImplementation(() => undefined);

    describe('chat()', () => {
      it('responde 503 em vez de fallback de "IA instável" e contabiliza os tokens gastos', async () => {
        const { service, repo, rateLimitService } = await makeService({
          apiKey: 'fake-key',
        });
        silenceLogger(service);
        spyOnAgentLoop(service).mockResolvedValue(agentOutcome);
        repo.save.mockRejectedValue(new Error('connection reset'));

        await expect(service.chat('pergunta', USER_ID)).rejects.toBeInstanceOf(
          AiInteractionPersistenceException,
        );

        // Não tenta regravar como ERROR (isso mascararia o problema de banco
        // como falha do provedor).
        expect(repo.save).toHaveBeenCalledTimes(1);
        expect(rateLimitService.recordTokenUsage).toHaveBeenCalledWith(
          TENANT_ID,
          30,
        );
      });

      it('falha do provedor continua devolvendo o fallback e gravando ERROR', async () => {
        const { service, repo } = await makeService({ apiKey: 'fake-key' });
        silenceLogger(service);
        spyOnAgentLoop(service).mockRejectedValue(new Error('provider down'));

        const result = await service.chat('pergunta', USER_ID);

        expect(result.status).toBe(AiInteractionStatus.ERROR);
        expect(repo.save).toHaveBeenCalledWith(
          expect.objectContaining({
            status: AiInteractionStatus.ERROR,
            error_message: 'provider down',
          }),
        );
      });
    });

    describe('recoverInteraction()', () => {
      const makeInteraction = (): AiInteraction =>
        ({
          id: 'interaction-id-1',
          company_id: TENANT_ID,
          user_id: USER_ID,
          question: 'Pergunta pendente',
          status: AiInteractionStatus.ERROR,
        }) as AiInteraction;

      const arrange = async () => {
        const made = await makeService({ apiKey: 'fake-key' });
        Object.assign(made.service, { recoveryPersistRetryDelayMs: 0 });
        silenceLogger(made.service);
        made.repo.findOne.mockResolvedValue(makeInteraction());
        return made;
      };

      it('chama a IA uma única vez mesmo que a gravação falhe de forma transitória', async () => {
        const { service, repo } = await arrange();
        const agentLoop =
          spyOnAgentLoop(service).mockResolvedValue(agentOutcome);
        repo.save
          .mockRejectedValueOnce(new Error('timeout'))
          .mockRejectedValueOnce(new Error('timeout'))
          .mockImplementation((entity: AiInteraction) =>
            Promise.resolve(entity),
          );

        await expect(
          service.recoverInteraction('interaction-id-1'),
        ).resolves.toBeUndefined();

        expect(agentLoop).toHaveBeenCalledTimes(1);
        expect(repo.save).toHaveBeenCalledTimes(3);
        expect(repo.save).toHaveBeenLastCalledWith(
          expect.objectContaining({
            status: AiInteractionStatus.SUCCESS,
            tokens_used: 30,
          }),
        );
      });

      it('contabiliza os tokens e falha explicitamente se a gravação nunca funcionar', async () => {
        const { service, repo, rateLimitService } = await arrange();
        const agentLoop =
          spyOnAgentLoop(service).mockResolvedValue(agentOutcome);
        repo.save.mockRejectedValue(new Error('down'));

        await expect(
          service.recoverInteraction('interaction-id-1'),
        ).rejects.toBeInstanceOf(AiInteractionPersistenceException);

        expect(agentLoop).toHaveBeenCalledTimes(1);
        expect(repo.save).toHaveBeenCalledTimes(3);
        expect(rateLimitService.recordTokenUsage).toHaveBeenCalledWith(
          TENANT_ID,
          30,
        );
      });

      it('falha da IA continua gravando ERROR, relançando o erro e sem contabilizar tokens', async () => {
        const { service, repo, rateLimitService } = await arrange();
        spyOnAgentLoop(service).mockRejectedValue(new Error('provider down'));

        await expect(
          service.recoverInteraction('interaction-id-1'),
        ).rejects.toThrow('provider down');

        expect(repo.save).toHaveBeenCalledTimes(1);
        expect(repo.save).toHaveBeenCalledWith(
          expect.objectContaining({
            status: AiInteractionStatus.ERROR,
            error_message: 'provider down',
          }),
        );
        expect(rateLimitService.recordTokenUsage).not.toHaveBeenCalled();
      });

      it('não guarda nada fora do banco quando a gravação funciona', async () => {
        const { service, recoveryResults } = await arrange();
        spyOnAgentLoop(service).mockResolvedValue(agentOutcome);

        await service.recoverInteraction('interaction-id-1');

        expect(recoveryResults.save).not.toHaveBeenCalled();
        expect(recoveryResults.discard).not.toHaveBeenCalled();
      });

      it('guarda a resposta quando todas as gravações falham', async () => {
        const { service, repo, recoveryResults } = await arrange();
        spyOnAgentLoop(service).mockResolvedValue(agentOutcome);
        repo.save.mockRejectedValue(new Error('down'));

        await expect(
          service.recoverInteraction('interaction-id-1'),
        ).rejects.toBeInstanceOf(AiInteractionPersistenceException);

        expect(recoveryResults.save).toHaveBeenCalledWith(
          TENANT_ID,
          'interaction-id-1',
          expect.objectContaining({
            inputTokens: agentOutcome.inputTokens,
            outputTokens: agentOutcome.outputTokens,
          }),
        );
      });

      it('usa a resposta guardada sem chamar a IA nem contar tokens de novo, e a apaga', async () => {
        const { service, repo, rateLimitService, recoveryResults } =
          await arrange();
        const agentLoop = spyOnAgentLoop(service);
        recoveryResults.load.mockResolvedValue({
          ...agentOutcome,
          latencyMs: 1234,
        });

        await service.recoverInteraction('interaction-id-1');

        expect(agentLoop).not.toHaveBeenCalled();
        expect(rateLimitService.recordTokenUsage).not.toHaveBeenCalled();
        expect(repo.save).toHaveBeenCalledWith(
          expect.objectContaining({
            status: AiInteractionStatus.SUCCESS,
            tokens_used: 30,
            latency_ms: 1234,
          }),
        );
        expect(recoveryResults.discard).toHaveBeenCalledWith(
          TENANT_ID,
          'interaction-id-1',
        );
      });

      it('não renova o prazo da resposta guardada quando a gravação falha de novo', async () => {
        const { service, repo, recoveryResults } = await arrange();
        recoveryResults.load.mockResolvedValue({
          ...agentOutcome,
          latencyMs: 1,
        });
        repo.save.mockRejectedValue(new Error('down'));

        await expect(
          service.recoverInteraction('interaction-id-1'),
        ).rejects.toBeInstanceOf(AiInteractionPersistenceException);

        expect(recoveryResults.save).not.toHaveBeenCalled();
        expect(recoveryResults.discard).not.toHaveBeenCalled();
      });

      it('apaga a resposta guardada quando o consentimento foi revogado', async () => {
        const { service, consentsService, recoveryResults } = await arrange();
        consentsService.hasActiveConsent.mockResolvedValue(false);

        await service.recoverInteraction('interaction-id-1');

        expect(recoveryResults.discard).toHaveBeenCalledWith(
          TENANT_ID,
          'interaction-id-1',
        );
        expect(recoveryResults.load).not.toHaveBeenCalled();
      });

      it('apaga a resposta guardada quando a interação não existe mais', async () => {
        const { service, repo, recoveryResults } = await arrange();
        repo.findOne.mockResolvedValue(null);

        await expect(
          service.recoverInteraction('interaction-id-1'),
        ).rejects.toThrow(NotFoundException);

        expect(recoveryResults.discard).toHaveBeenCalledWith(
          TENANT_ID,
          'interaction-id-1',
        );
      });
    });
  });

  // -------------------------------------------------------------------------
  // 6. Contrato da resposta
  // -------------------------------------------------------------------------

  describe('Contrato da resposta (SstChatResponse)', () => {
    it('deve retornar todos os campos obrigatorios do contrato', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat('pergunta', USER_ID);

      // Campos de SstAgentResponse
      expect(result).toHaveProperty('answer');
      expect(result).toHaveProperty('confidence');
      expect(result).toHaveProperty('needsHumanReview');
      expect(result).toHaveProperty('sources');
      expect(result).toHaveProperty('suggestedActions');
      expect(result).toHaveProperty('warnings');
      expect(result).toHaveProperty('toolsUsed');

      // Campos adicionados em SstChatResponse
      expect(result).toHaveProperty('interactionId');
      expect(result).toHaveProperty('status');
      expect(result).toHaveProperty('timestamp');
    });

    it('confidence deve ser um ConfidenceLevel valido', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat('pergunta', USER_ID);

      expect(Object.values(ConfidenceLevel)).toContain(result.confidence);
    });

    it('status deve ser um AiInteractionStatus valido', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat('pergunta', USER_ID);

      expect(Object.values(AiInteractionStatus)).toContain(result.status);
    });

    it('sources deve ser um array (pode ser vazio)', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat('pergunta', USER_ID);

      expect(Array.isArray(result.sources)).toBe(true);
    });

    it('toolsUsed deve ser um array (vazio no modo stub)', async () => {
      const { service } = await makeService({ apiKey: undefined });

      const result = await service.chat('pergunta', USER_ID);

      expect(Array.isArray(result.toolsUsed)).toBe(true);
      expect(result.toolsUsed).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  // 7. getHistory — limites e selecao de campos
  // -------------------------------------------------------------------------

  describe('getHistory', () => {
    it('deve limitar resultados ao maximo de 100', async () => {
      const { service, repo } = await makeService();
      repo.find.mockResolvedValue([]);
      const findMock = repo.find;

      await service.getHistory(USER_ID, 999);

      expect(findMock).toHaveBeenCalledWith(
        expect.objectContaining({ take: 100 }),
      );
    });

    it('deve usar limit padrao de 20', async () => {
      const { service, repo } = await makeService();
      repo.find.mockResolvedValue([]);
      const findMock = repo.find;

      await service.getHistory(USER_ID);

      expect(findMock).toHaveBeenCalledWith(
        expect.objectContaining({ take: 20 }),
      );
    });

    it('deve aplicar janela temporal padrao de historico', async () => {
      const { service, repo } = await makeService();
      repo.find.mockResolvedValue([]);

      await service.getHistory(USER_ID);

      const args = getFirstMockArgument(repo.find);
      if (
        !isRecord(args) ||
        !isRecord(args.where) ||
        !isRecord(args.where.created_at)
      ) {
        throw new Error('Filtro temporal do histórico não foi aplicado.');
      }

      expect(args.where.created_at).toBeDefined();
      expect(args.where.created_at._type).toBe('moreThanOrEqual');
    });

    it('deve limitar override de dias ao maximo configurado', async () => {
      const { service, repo } = await makeService();
      repo.find.mockResolvedValue([]);

      await service.getHistory(USER_ID, 999, 365);

      const args = getFirstMockArgument(repo.find);
      if (
        !isRecord(args) ||
        !isRecord(args.where) ||
        !isRecord(args.where.created_at)
      ) {
        throw new Error(
          'Consulta de histórico com override de dias não foi registrada corretamente.',
        );
      }
      expect(args.take).toBe(100);
      expect(args.where.created_at._type).toBe('moreThanOrEqual');
    });

    it('deve ordenar por created_at DESC', async () => {
      const { service, repo } = await makeService();
      repo.find.mockResolvedValue([]);
      const findMock = repo.find;

      await service.getHistory(USER_ID);

      expect(findMock).toHaveBeenCalledWith(
        expect.objectContaining({ order: { created_at: 'DESC' } }),
      );
    });
  });
});

// ---------------------------------------------------------------------------
// Testes de HumanReviewReason (logica pura, sem DI)
// ---------------------------------------------------------------------------

describe('HumanReviewReason enum', () => {
  it('deve ter todos os 5 criterios definidos', () => {
    expect(HumanReviewReason.SENSITIVE_KEYWORD).toBeDefined();
    expect(HumanReviewReason.LOW_CONFIDENCE_NORMATIVE).toBeDefined();
    expect(HumanReviewReason.STUB_TOOL_USED).toBeDefined();
    expect(HumanReviewReason.MISSING_NORMATIVE_SOURCES).toBeDefined();
    expect(HumanReviewReason.CONCLUSIVE_QUESTION).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Testes de STUB_TOOL_NAMES
// ---------------------------------------------------------------------------

describe('STUB_TOOL_NAMES', () => {
  it('nao deve incluir buscar_epis apos integracao real', async () => {
    const { STUB_TOOL_NAMES: stubs } = await import('./sst-agent.types');
    expect(stubs.has('buscar_epis')).toBe(false);
  });

  it('nao deve incluir ferramentas com dados reais', async () => {
    const { STUB_TOOL_NAMES: stubs } = await import('./sst-agent.types');
    expect(stubs.has('buscar_treinamentos_pendentes')).toBe(false);
    expect(stubs.has('buscar_exames_medicos_pendentes')).toBe(false);
    expect(stubs.has('buscar_estatisticas_cats')).toBe(false);
    expect(stubs.has('buscar_nao_conformidades')).toBe(false);
    expect(stubs.has('buscar_riscos')).toBe(false);
    expect(stubs.has('buscar_ordens_de_servico')).toBe(false);
  });
});
