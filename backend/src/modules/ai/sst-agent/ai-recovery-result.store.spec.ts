import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

import {
  AI_RECOVERY_RESULT_TTL_SECONDS,
  AiRecoveryResultStore,
  type AiRecoveryOutcome,
} from './ai-recovery-result.store';
import { ConfidenceLevel } from './sst-agent.types';

const TENANT = 'empresa-a';
const INTERACTION = 'interacao-1';

const outcome: AiRecoveryOutcome = {
  result: {
    answer: 'O colaborador João tem exame vencido.',
    confidence: ConfidenceLevel.HIGH,
    needsHumanReview: false,
    sources: [],
    suggestedActions: [],
    warnings: [],
    toolsUsed: [],
  },
  inputTokens: 10,
  outputTokens: 20,
  toolsUsed: [],
  latencyMs: 50,
};

const makeRedis = () => {
  const data = new Map<string, string>();
  return {
    data,
    set: jest.fn((key: string, value: string) => {
      data.set(key, value);
      return Promise.resolve('OK');
    }),
    get: jest.fn((key: string) => Promise.resolve(data.get(key) ?? null)),
    del: jest.fn((key: string) => Promise.resolve(Number(data.delete(key)))),
  };
};

describe('AiRecoveryResultStore', () => {
  const originalEnv = { ...process.env };
  let redis: ReturnType<typeof makeRedis>;
  let store: AiRecoveryResultStore;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    process.env.FIELD_ENCRYPTION_ENABLED = 'true';
    process.env.FIELD_ENCRYPTION_KEY = 'a'.repeat(64);
    redis = makeRedis();
    store = new AiRecoveryResultStore(redis as unknown as Redis);
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('grava cifrado, com prazo curto, e devolve o mesmo conteúdo', async () => {
    await store.save(TENANT, INTERACTION, outcome);

    expect(redis.set).toHaveBeenCalledWith(
      `ai:recovery-result:v1:${TENANT}:${INTERACTION}`,
      expect.stringMatching(/^enc:v1:/),
      'EX',
      AI_RECOVERY_RESULT_TTL_SECONDS,
    );
    expect([...redis.data.values()][0]).not.toContain('João');
    await expect(store.load(TENANT, INTERACTION)).resolves.toEqual(outcome);
  });

  it('não guarda nada quando a cifragem está desligada', async () => {
    process.env.FIELD_ENCRYPTION_ENABLED = 'false';

    await store.save(TENANT, INTERACTION, outcome);

    expect(redis.set).not.toHaveBeenCalled();
  });

  it('ignora conteúdo em texto puro encontrado na chave', async () => {
    redis.data.set(
      `ai:recovery-result:v1:${TENANT}:${INTERACTION}`,
      JSON.stringify({
        tenantId: TENANT,
        interactionId: INTERACTION,
        outcome,
      }),
    );

    await expect(store.load(TENANT, INTERACTION)).resolves.toBeNull();
  });

  it('recusa um conteúdo copiado da chave de outra empresa', async () => {
    await store.save(TENANT, INTERACTION, outcome);
    const [value] = [...redis.data.values()];
    redis.data.set(`ai:recovery-result:v1:empresa-b:${INTERACTION}`, value);

    await expect(store.load('empresa-b', INTERACTION)).resolves.toBeNull();
  });

  it('devolve null quando a chave de cifragem mudou', async () => {
    await store.save(TENANT, INTERACTION, outcome);
    process.env.FIELD_ENCRYPTION_KEY = 'b'.repeat(64);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(store.load(TENANT, INTERACTION)).resolves.toBeNull();
  });

  it('apaga a resposta guardada', async () => {
    await store.save(TENANT, INTERACTION, outcome);

    await store.discard(TENANT, INTERACTION);

    await expect(store.load(TENANT, INTERACTION)).resolves.toBeNull();
  });

  it('não propaga falha do Redis nem registra o conteúdo', async () => {
    redis.set.mockRejectedValue(new Error(outcome.result.answer));
    redis.get.mockRejectedValue(new Error('indisponível'));
    redis.del.mockRejectedValue(new Error('indisponível'));

    await expect(
      store.save(TENANT, INTERACTION, outcome),
    ).resolves.toBeUndefined();
    await expect(store.load(TENANT, INTERACTION)).resolves.toBeNull();
    await expect(store.discard(TENANT, INTERACTION)).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('João');
  });
});
