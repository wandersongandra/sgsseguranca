import { Logger } from '@nestjs/common';
import type { EntityManager, Repository } from 'typeorm';
import { RdoAuditService } from './rdo-audit.service';
import { RdoAuditEvent } from './entities/rdo-audit-event.entity';

describe('RdoAuditService', () => {
  let service: RdoAuditService;
  let defaultRepository: { create: jest.Mock; save: jest.Mock };

  const makeManager = (save: jest.Mock) => {
    const repository = {
      create: jest.fn((input: Partial<RdoAuditEvent>) => input),
      save,
    };
    const manager = {
      getRepository: jest.fn(() => repository),
    } as unknown as EntityManager;
    return { manager, repository };
  };

  beforeEach(() => {
    defaultRepository = {
      create: jest.fn((input: Partial<RdoAuditEvent>) => input),
      save: jest.fn().mockResolvedValue(undefined),
    };
    service = new RdoAuditService(
      defaultRepository as unknown as Repository<RdoAuditEvent>,
    );
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('sem manager (evento informativo)', () => {
    it('grava pelo repositório padrão', async () => {
      await service.recordEvent('rdo-1', 'EMAIL_SENT', { to: 1 });

      expect(defaultRepository.save).toHaveBeenCalledTimes(1);
      expect(defaultRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          rdo_id: 'rdo-1',
          event_type: 'EMAIL_SENT',
        }),
      );
    });

    it('engole a falha de gravação e só registra em log', async () => {
      defaultRepository.save.mockRejectedValueOnce(new Error('db down'));

      await expect(
        service.recordEvent('rdo-1', 'EMAIL_SENT'),
      ).resolves.toBeUndefined();
    });
  });

  describe('com manager (mesma transação da mutação)', () => {
    it('grava pelo repositório do manager, não pelo padrão', async () => {
      const { manager, repository } = makeManager(
        jest.fn().mockResolvedValue(undefined),
      );

      await service.recordEvent('rdo-1', 'UPDATED', { a: 1 }, { manager });

      expect(repository.save).toHaveBeenCalledTimes(1);
      expect(defaultRepository.save).not.toHaveBeenCalled();
    });

    it('propaga a falha de gravação para desfazer a transação', async () => {
      const { manager } = makeManager(
        jest.fn().mockRejectedValue(new Error('insert failed')),
      );

      await expect(
        service.recordEvent('rdo-1', 'UPDATED', undefined, { manager }),
      ).rejects.toThrow('insert failed');
    });

    it.each([
      [
        'recordCancellation',
        (manager: EntityManager) =>
          service.recordCancellation('rdo-1', 'motivo', 'enviado', { manager }),
        'CANCELED',
      ],
      [
        'recordStatusChange',
        (manager: EntityManager) =>
          service.recordStatusChange('rdo-1', 'rascunho', 'enviado', {
            manager,
          }),
        'STATUS_CHANGED',
      ],
      [
        'recordPdfGenerated',
        (manager: EntityManager) =>
          service.recordPdfGenerated('rdo-1', 'documents/a/b.pdf', 'b.pdf', {
            manager,
          }),
        'PDF_GENERATED',
      ],
      [
        'recordSignature',
        (manager: EntityManager) =>
          service.recordSignature('rdo-1', 'responsavel', 'João', { manager }),
        'SIGNED',
      ],
    ])('%s repassa o manager e propaga falha', async (_name, run, type) => {
      const ok = makeManager(jest.fn().mockResolvedValue(undefined));
      await run(ok.manager);
      expect(ok.repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ event_type: type }),
      );
      expect(defaultRepository.save).not.toHaveBeenCalled();

      const failing = makeManager(
        jest.fn().mockRejectedValue(new Error('insert failed')),
      );
      await expect(run(failing.manager)).rejects.toThrow('insert failed');
    });
  });
});
