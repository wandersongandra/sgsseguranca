import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AiInteraction } from './entities/ai-interaction.entity';

/**
 * A resposta da IA foi obtida, mas o registro de auditoria da interação
 * (`ai_interactions`) não pôde ser gravado.
 *
 * É uma exceção própria, e não um erro qualquer, para que os `catch` que
 * tratam falhas do PROVEDOR de IA (e devolvem um texto de fallback) possam
 * distingui-la e relançá-la. Sem isso, uma falha só de banco era reportada ao
 * usuário como "indisponibilidade da API de IA", descartando uma resposta já
 * paga em tokens e registrando telemetria de erro de IA que não aconteceu.
 *
 * A interação de IA é trilha de auditoria (revisão humana, LGPD): quando ela
 * não pode ser registrada, a operação falha de forma explícita (503) em vez de
 * entregar uma resposta sem rastro.
 */
export class AiInteractionPersistenceException extends ServiceUnavailableException {
  constructor() {
    super(
      'Não foi possível registrar a interação da IA para auditoria. Tente novamente em instantes.',
    );
  }
}

export type PersistAiInteractionOptions = {
  /** Total de tentativas de gravação (padrão 1, sem retentativa). */
  attempts?: number;
  /** Espera entre tentativas; multiplicada pelo número da tentativa. */
  retryDelayMs?: number;
};

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Grava a interação de IA de um caminho de SUCESSO. Se a gravação falhar
 * (depois das tentativas configuradas), registra o erro (sem conteúdo da
 * pergunta/resposta) e lança `AiInteractionPersistenceException`.
 */
export async function persistAiInteractionOrThrow(
  repository: Repository<AiInteraction>,
  interaction: AiInteraction,
  logger: Logger,
  operation: string,
  options: PersistAiInteractionOptions = {},
): Promise<void> {
  const attempts = Math.max(1, options.attempts ?? 1);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 0);

  for (let attempt = 1; ; attempt += 1) {
    try {
      await repository.save(interaction);
      return;
    } catch (error) {
      if (attempt < attempts) {
        await wait(retryDelayMs * attempt);
        continue;
      }
      logger.error({
        event: 'ai_interaction_persist_failed',
        operation,
        interactionId: interaction.id ?? null,
        status: interaction.status,
        attempts: attempt,
        errorType: error instanceof Error ? error.name : 'UnknownError',
      });
      throw new AiInteractionPersistenceException();
    }
  }
}
