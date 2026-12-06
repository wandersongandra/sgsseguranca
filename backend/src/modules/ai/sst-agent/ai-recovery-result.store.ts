import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { REDIS_CLIENT_CACHE } from '../../../shared/redis/redis.constants';
import {
  decryptSensitiveValue,
  encryptSensitiveValue,
} from '../../../shared/security/field-encryption.util';
import type { SstAgentResponse } from './sst-agent.types';

const ENCRYPTION_PREFIX = 'enc:v1:';
const KEY_PREFIX = 'ai:recovery-result:v1';

/** Cobre as retentativas da fila (3, com backoff de 10 s) com folga. */
export const AI_RECOVERY_RESULT_TTL_SECONDS = 15 * 60;

/** Resposta da IA já paga e ainda não gravada no banco. */
export interface AiRecoveryOutcome {
  result: SstAgentResponse;
  inputTokens: number;
  outputTokens: number;
  toolsUsed: string[];
  latencyMs: number;
}

type StoredOutcome = {
  tenantId: string;
  interactionId: string;
  outcome: AiRecoveryOutcome;
};

/**
 * F10 — guarda temporariamente a resposta da IA quando a gravação no banco
 * falha, para a retentativa da fila não chamar o LLM de novo.
 *
 * A resposta pode conter dado pessoal: só é guardada cifrada (a mesma
 * AES-256-GCM das colunas), por 15 minutos, e é apagada quando a gravação dá
 * certo. Sem cifragem disponível, nada é guardado.
 *
 * É tudo "melhor esforço": uma falha aqui só devolve o comportamento anterior
 * (chamar a IA de novo), e nunca substitui o erro original.
 */
@Injectable()
export class AiRecoveryResultStore {
  private readonly logger = new Logger(AiRecoveryResultStore.name);

  constructor(@Inject(REDIS_CLIENT_CACHE) private readonly redis: Redis) {}

  async save(
    tenantId: string,
    interactionId: string,
    outcome: AiRecoveryOutcome,
  ): Promise<void> {
    try {
      const stored: StoredOutcome = { tenantId, interactionId, outcome };
      const encrypted = encryptSensitiveValue(JSON.stringify(stored));
      if (!encrypted?.startsWith(ENCRYPTION_PREFIX)) {
        this.logger.warn(
          'Resposta da IA não guardada para retentativa: cifragem indisponível.',
        );
        return;
      }
      await this.redis.set(
        this.key(tenantId, interactionId),
        encrypted,
        'EX',
        AI_RECOVERY_RESULT_TTL_SECONDS,
      );
    } catch (error) {
      this.logFailure('guardar', interactionId, error);
    }
  }

  async load(
    tenantId: string,
    interactionId: string,
  ): Promise<AiRecoveryOutcome | null> {
    try {
      const raw = await this.redis.get(this.key(tenantId, interactionId));
      // Só aceita o que este serviço cifrou.
      if (!raw?.startsWith(ENCRYPTION_PREFIX)) return null;

      const clear = decryptSensitiveValue(raw);
      if (!clear || clear.startsWith(ENCRYPTION_PREFIX)) return null;

      const stored = JSON.parse(clear) as Partial<StoredOutcome>;
      // O conteúdo precisa ser desta empresa e desta interação, não só a chave.
      if (
        stored.tenantId !== tenantId ||
        stored.interactionId !== interactionId ||
        typeof stored.outcome?.result?.answer !== 'string'
      ) {
        return null;
      }
      return stored.outcome;
    } catch (error) {
      this.logFailure('ler', interactionId, error);
      return null;
    }
  }

  async discard(tenantId: string, interactionId: string): Promise<void> {
    try {
      await this.redis.del(this.key(tenantId, interactionId));
    } catch (error) {
      this.logFailure('apagar', interactionId, error);
    }
  }

  private key(tenantId: string, interactionId: string): string {
    return `${KEY_PREFIX}:${tenantId}:${interactionId}`;
  }

  private logFailure(
    action: string,
    interactionId: string,
    error: unknown,
  ): void {
    // Só o tipo do erro: a mensagem pode carregar trechos do conteúdo.
    this.logger.warn({
      event: 'ai_recovery_result_store_failed',
      action,
      interactionId,
      errorType: error instanceof Error ? error.name : typeof error,
    });
  }
}
