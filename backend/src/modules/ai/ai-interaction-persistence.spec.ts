import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import {
  AiInteractionPersistenceException,
  persistAiInteractionOrThrow,
} from './ai-interaction-persistence';
import type { AiInteraction } from './entities/ai-interaction.entity';

function makeRepository(save: jest.Mock) {
  return { save } as unknown as Repository<AiInteraction>;
}

function makeLogger() {
  const logger = new Logger('test');
  const error = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
  return { logger, error };
}

const interaction = {
  id: 'interaction-1',
  status: 'success',
  question: 'PERGUNTA-SENSIVEL-DO-USUARIO',
  response: { answer: 'RESPOSTA-SENSIVEL-DA-IA' },
} as unknown as AiInteraction;

describe('persistAiInteractionOrThrow', () => {
  it('grava uma vez e não loga nada quando a gravação funciona', async () => {
    const save = jest.fn().mockResolvedValue(interaction);
    const { logger, error } = makeLogger();

    await expect(
      persistAiInteractionOrThrow(
        makeRepository(save),
        interaction,
        logger,
        'op',
      ),
    ).resolves.toBeUndefined();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(interaction);
    expect(error).not.toHaveBeenCalled();
  });

  it('lança 503 AiInteractionPersistenceException quando a gravação falha', async () => {
    const save = jest.fn().mockRejectedValue(new Error('connection reset'));
    const { logger } = makeLogger();

    const promise = persistAiInteractionOrThrow(
      makeRepository(save),
      interaction,
      logger,
      'analyzeApr',
    );

    await expect(promise).rejects.toBeInstanceOf(
      AiInteractionPersistenceException,
    );
    await expect(promise).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a mensagem ao cliente não diz que a IA está indisponível', async () => {
    const save = jest.fn().mockRejectedValue(new Error('x'));
    const { logger } = makeLogger();

    let thrown: unknown;
    try {
      await persistAiInteractionOrThrow(
        makeRepository(save),
        interaction,
        logger,
        'op',
      );
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AiInteractionPersistenceException);
    const message = (thrown as AiInteractionPersistenceException).message;
    expect(message).toContain('registrar a interação');
    expect(message.toLowerCase()).not.toContain('indispon');
  });

  it('loga o erro sem vazar pergunta, resposta nem a mensagem do driver', async () => {
    const save = jest
      .fn()
      .mockRejectedValue(new Error('detalhe interno do banco com dados'));
    const { logger, error } = makeLogger();

    await persistAiInteractionOrThrow(
      makeRepository(save),
      interaction,
      logger,
      'analyzeChecklist',
    ).catch(() => undefined);

    expect(error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(error.mock.calls[0]);
    expect(logged).toContain('ai_interaction_persist_failed');
    expect(logged).toContain('analyzeChecklist');
    expect(logged).toContain('interaction-1');
    expect(logged).not.toContain('PERGUNTA-SENSIVEL-DO-USUARIO');
    expect(logged).not.toContain('RESPOSTA-SENSIVEL-DA-IA');
    expect(logged).not.toContain('detalhe interno do banco');
  });

  it('retenta e conclui sem erro se uma tentativa posterior funcionar', async () => {
    const save = jest
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(interaction);
    const { logger, error } = makeLogger();

    await expect(
      persistAiInteractionOrThrow(
        makeRepository(save),
        interaction,
        logger,
        'op',
        {
          attempts: 3,
          retryDelayMs: 0,
        },
      ),
    ).resolves.toBeUndefined();

    expect(save).toHaveBeenCalledTimes(3);
    expect(error).not.toHaveBeenCalled();
  });

  it('desiste depois do total de tentativas e registra quantas foram', async () => {
    const save = jest.fn().mockRejectedValue(new Error('down'));
    const { logger, error } = makeLogger();

    await expect(
      persistAiInteractionOrThrow(
        makeRepository(save),
        interaction,
        logger,
        'op',
        {
          attempts: 3,
          retryDelayMs: 0,
        },
      ),
    ).rejects.toBeInstanceOf(AiInteractionPersistenceException);

    expect(save).toHaveBeenCalledTimes(3);
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls[0])).toContain('"attempts":3');
  });

  it('trata attempts inválido como uma única tentativa', async () => {
    const save = jest.fn().mockRejectedValue(new Error('down'));
    const { logger } = makeLogger();

    await persistAiInteractionOrThrow(
      makeRepository(save),
      interaction,
      logger,
      'op',
      { attempts: 0 },
    ).catch(() => undefined);

    expect(save).toHaveBeenCalledTimes(1);
  });
});
