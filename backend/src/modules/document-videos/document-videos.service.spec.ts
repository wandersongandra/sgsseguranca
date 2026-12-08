/* eslint-disable @typescript-eslint/unbound-method */
import {
  BadRequestException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Repository } from 'typeorm';
import type { DocumentStorageService } from '../../shared/services/document-storage.service';
import type { ForensicTrailService } from '../forensic-trail/forensic-trail.service';
import { DocumentVideosService } from './document-videos.service';
import { DocumentVideoAttachment } from './entities/document-video-attachment.entity';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const DOCUMENT_ID = '22222222-2222-4222-8222-222222222222';
const FILE_KEY = 'documents/company/inspection-videos/doc/video.mp4';

describe('DocumentVideosService.uploadForDocument', () => {
  let service: DocumentVideosService;
  let repository: jest.Mocked<Repository<DocumentVideoAttachment>>;
  let storage: {
    generateDocumentKey: jest.Mock;
    createReference: jest.Mock;
    uploadFileWithCapability: jest.Mock;
    deleteFile: jest.Mock;
  };
  let forensicTrail: { append: jest.Mock };
  let transaction: jest.Mock;
  let events: string[];

  const input = {
    companyId: COMPANY_ID,
    module: 'inspection' as const,
    documentId: DOCUMENT_ID,
    buffer: Buffer.from('video-bytes'),
    originalName: 'video.mp4',
    mimeType: 'video/mp4',
    uploadedById: 'user-1',
  };

  beforeEach(() => {
    events = [];
    repository = {
      create: jest.fn((value: Partial<DocumentVideoAttachment>) => value),
      save: jest.fn((value: DocumentVideoAttachment) => {
        events.push('save');
        return Promise.resolve(value);
      }),
      find: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<Repository<DocumentVideoAttachment>>;

    // Executa o callback como o TypeORM faria dentro de uma transação,
    // entregando um manager que resolve a entity para o repositório mock.
    transaction = jest.fn(
      async <T>(
        callback: (manager: { getRepository: () => unknown }) => Promise<T>,
      ): Promise<T> => {
        events.push('tx:begin');
        try {
          const result = await callback({ getRepository: () => repository });
          events.push('tx:commit');
          return result;
        } catch (error) {
          events.push('tx:rollback');
          throw error;
        }
      },
    );
    (repository as unknown as { manager: unknown }).manager = { transaction };

    storage = {
      generateDocumentKey: jest.fn(() => FILE_KEY),
      createReference: jest.fn((reference: unknown) => reference),
      uploadFileWithCapability: jest.fn((reference: unknown) => {
        events.push('upload');
        return Promise.resolve({ ...(reference as object), key: FILE_KEY });
      }),
      deleteFile: jest.fn(() => {
        events.push('deleteFile');
        return Promise.resolve();
      }),
    };
    forensicTrail = {
      append: jest.fn(() => {
        events.push('forensic');
        return Promise.resolve();
      }),
    };

    service = new DocumentVideosService(
      repository,
      storage as unknown as DocumentStorageService,
      forensicTrail as unknown as ForensicTrailService,
    );
  });

  it('grava o anexo e o evento forense na mesma transação e mantém o arquivo', async () => {
    const result = await service.uploadForDocument(input);

    expect(events).toEqual([
      'upload',
      'tx:begin',
      'save',
      'forensic',
      'tx:commit',
    ]);
    expect(storage.deleteFile).not.toHaveBeenCalled();
    expect(result.attachment).toMatchObject({
      company_id: COMPANY_ID,
      document_id: DOCUMENT_ID,
      storage_key: FILE_KEY,
    });
  });

  it('entrega o manager da transação à trilha forense', async () => {
    await service.uploadForDocument(input);

    const [, options] = forensicTrail.append.mock.calls[0] as [
      unknown,
      { manager?: unknown },
    ];
    expect(options?.manager).toBeDefined();
  });

  it('se a trilha forense falhar, desfaz o anexo e apaga o arquivo enviado', async () => {
    forensicTrail.append.mockRejectedValue(new Error('forensic db down'));

    await expect(service.uploadForDocument(input)).rejects.toThrow(
      'forensic db down',
    );

    // O registro nunca é confirmado, então remover o arquivo é correto.
    expect(events).toEqual([
      'upload',
      'tx:begin',
      'save',
      'tx:rollback',
      'deleteFile',
    ]);
  });

  it('se o save falhar, não grava evento forense e apaga o arquivo enviado', async () => {
    repository.save.mockRejectedValue(new Error('insert failed'));

    await expect(service.uploadForDocument(input)).rejects.toThrow(
      'insert failed',
    );

    expect(forensicTrail.append).not.toHaveBeenCalled();
    expect(storage.deleteFile).toHaveBeenCalledTimes(1);
  });

  it('se só a listagem falhar DEPOIS do commit, o arquivo NÃO é apagado', async () => {
    // Regressão do F16: o registro está confirmado, então apagar o arquivo
    // deixaria o anexo apontando para um objeto inexistente.
    repository.find.mockRejectedValue(new Error('list failed'));

    await expect(service.uploadForDocument(input)).rejects.toThrow(
      'list failed',
    );

    expect(events).toContain('tx:commit');
    expect(storage.deleteFile).not.toHaveBeenCalled();
  });

  it('rejeita tipo de vídeo inválido antes de enviar qualquer coisa ao storage', async () => {
    await expect(
      service.uploadForDocument({ ...input, mimeType: 'application/pdf' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(storage.uploadFileWithCapability).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('envia o stream e persiste o hash dos mesmos bytes recebidos pelo storage', async () => {
    const video = Buffer.from('synthetic-video-stream');
    const received: Buffer[] = [];
    storage.uploadFileWithCapability.mockImplementation(
      async (reference: unknown, source: unknown) => {
        events.push('upload');
        if (!(source instanceof Readable)) {
          throw new Error('expected readable upload source');
        }
        const chunks = source as AsyncIterable<unknown>;
        for await (const chunk of chunks) {
          if (!Buffer.isBuffer(chunk)) {
            throw new TypeError('expected a Buffer chunk');
          }
          received.push(chunk);
        }
        return { ...(reference as object), key: FILE_KEY };
      },
    );

    const result = await service.uploadForDocument({
      companyId: COMPANY_ID,
      module: 'inspection',
      documentId: DOCUMENT_ID,
      stream: Readable.from([video.subarray(0, 7), video.subarray(7)]),
      sizeBytes: video.length,
      fileHash: createHash('sha256').update(video).digest('hex'),
      originalName: 'video.mp4',
      mimeType: 'video/mp4',
      uploadedById: 'user-1',
    });

    expect(Buffer.concat(received)).toEqual(video);
    expect(storage.uploadFileWithCapability).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Readable),
      'video/mp4',
      undefined,
      { contentLength: video.length },
    );
    expect(result.attachment).toMatchObject({
      size_bytes: video.length,
      file_hash: createHash('sha256').update(video).digest('hex'),
    });
    expect(storage.deleteFile).not.toHaveBeenCalled();
  });

  it('apaga o objeto se os bytes enviados divergirem dos bytes inspecionados', async () => {
    const video = Buffer.from('different-synthetic-video');
    const received: Buffer[] = [];
    storage.uploadFileWithCapability.mockImplementation(
      async (reference: unknown, source: unknown) => {
        events.push('upload');
        if (!(source instanceof Readable)) {
          throw new Error('expected readable upload source');
        }
        const chunks = source as AsyncIterable<unknown>;
        for await (const chunk of chunks) {
          if (!Buffer.isBuffer(chunk)) {
            throw new TypeError('expected a Buffer chunk');
          }
          received.push(chunk);
        }
        return { ...(reference as object), key: FILE_KEY };
      },
    );

    await expect(
      service.uploadForDocument({
        companyId: COMPANY_ID,
        module: 'inspection',
        documentId: DOCUMENT_ID,
        stream: Readable.from(video),
        sizeBytes: video.length,
        fileHash: createHash('sha256').update('different-bytes').digest('hex'),
        originalName: 'video.mp4',
        mimeType: 'video/mp4',
        uploadedById: 'user-1',
      }),
    ).rejects.toThrow('Conteúdo armazenado não corresponde');

    expect(Buffer.concat(received)).toEqual(video);
    expect(storage.deleteFile).toHaveBeenCalledTimes(1);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('se o storage recusar antes de ler os bytes, encerra o stream e não fica pendurado', async () => {
    const video = Buffer.alloc(512 * 1024, 7);
    const chunkSize = 16 * 1024;
    const source = Readable.from(
      (function* () {
        for (let offset = 0; offset < video.length; offset += chunkSize) {
          yield video.subarray(offset, offset + chunkSize);
        }
      })(),
    );
    storage.uploadFileWithCapability.mockRejectedValue(
      new Error('storage indisponível'),
    );

    await expect(
      service.uploadForDocument({
        companyId: COMPANY_ID,
        module: 'inspection',
        documentId: DOCUMENT_ID,
        stream: source,
        sizeBytes: video.length,
        fileHash: createHash('sha256').update(video).digest('hex'),
        originalName: 'video.mp4',
        mimeType: 'video/mp4',
        uploadedById: 'user-1',
      }),
    ).rejects.toThrow('storage indisponível');

    expect(source.destroyed).toBe(true);
    expect(storage.deleteFile).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// getAccess / removeFromDocument
// ---------------------------------------------------------------------------

const ATTACHMENT_ID = '33333333-3333-4333-8333-333333333333';

const scoped = {
  companyId: COMPANY_ID,
  module: 'inspection' as const,
  documentId: DOCUMENT_ID,
  attachmentId: ATTACHMENT_ID,
};

function makeAttachment(
  overrides: Partial<DocumentVideoAttachment> = {},
): DocumentVideoAttachment {
  return {
    id: ATTACHMENT_ID,
    company_id: COMPANY_ID,
    module: 'inspection',
    document_id: DOCUMENT_ID,
    storage_key: FILE_KEY,
    mime_type: 'video/mp4',
    original_name: 'video.mp4',
    availability: 'stored',
    removed_at: null,
    ...overrides,
  } as DocumentVideoAttachment;
}

function createHarness() {
  const events: string[] = [];
  const repository = {
    findOne: jest.fn(),
    find: jest.fn().mockResolvedValue([]),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    save: jest.fn((value: DocumentVideoAttachment) => {
      events.push('save');
      return Promise.resolve(value);
    }),
  } as unknown as jest.Mocked<Repository<DocumentVideoAttachment>>;

  const transaction = jest.fn(
    async <T>(
      callback: (manager: { getRepository: () => unknown }) => Promise<T>,
    ): Promise<T> => {
      events.push('tx:begin');
      try {
        const result = await callback({ getRepository: () => repository });
        events.push('tx:commit');
        return result;
      } catch (error) {
        events.push('tx:rollback');
        throw error;
      }
    },
  );
  (repository as unknown as { manager: unknown }).manager = { transaction };

  const storage = {
    getSignedUrl: jest.fn().mockResolvedValue('https://signed.example/video'),
    referenceForExistingObject: jest.fn((key: string) => ({ key })),
    resolveExistingReference: jest.fn(
      (_reference: unknown, _operation: string) => {
        events.push('resolveExistingReference');
        return Promise.resolve({ key: FILE_KEY, capability: 'delete' });
      },
    ),
    deleteFile: jest.fn(() => {
      events.push('deleteFile');
      return Promise.resolve();
    }),
  };
  const forensicTrail = {
    append: jest.fn(() => {
      events.push('forensic');
      return Promise.resolve();
    }),
  };

  const service = new DocumentVideosService(
    repository,
    storage as unknown as DocumentStorageService,
    forensicTrail as unknown as ForensicTrailService,
  );
  const logger = (service as unknown as { logger: Logger }).logger;

  return {
    service,
    repository,
    storage,
    forensicTrail,
    transaction,
    events,
    logger,
  };
}

describe('DocumentVideosService.getAccess', () => {
  const quiet = (logger: Logger) => {
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(logger, 'log').mockImplementation(() => undefined);
    return jest.spyOn(logger, 'error').mockImplementation(() => undefined);
  };

  it('acesso normal: devolve a URL, registra o evento "ready" e não altera o estado do anexo', async () => {
    const h = createHarness();
    quiet(h.logger);
    h.repository.findOne.mockResolvedValue(makeAttachment());

    const result = await h.service.getAccess(scoped);

    expect(result).toMatchObject({
      availability: 'ready',
      url: 'https://signed.example/video',
    });
    expect(h.forensicTrail.append).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ availability: 'ready' }) as object,
      }),
    );
    expect(h.repository.update).not.toHaveBeenCalled();
  });

  it('falha só da trilha forense NÃO marca o vídeo como indisponível no storage', async () => {
    // Regressão do F17: a URL foi gerada; quem falhou foi a auditoria.
    const h = createHarness();
    const logError = quiet(h.logger);
    h.repository.findOne.mockResolvedValue(makeAttachment());
    h.forensicTrail.append.mockRejectedValue(new Error('forensic db down'));

    await expect(h.service.getAccess(scoped)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(h.repository.update).not.toHaveBeenCalled();
    expect(JSON.stringify(logError.mock.calls)).toContain(
      'document_video_access_audit_failed',
    );
    // Uma única tentativa de auditoria: não tenta um segundo `append`.
    expect(h.forensicTrail.append).toHaveBeenCalledTimes(1);
  });

  it('falha real do storage: persiste o estado degradado (sinal do dashboard) e responde sem URL', async () => {
    const h = createHarness();
    quiet(h.logger);
    h.repository.findOne.mockResolvedValue(makeAttachment());
    h.storage.getSignedUrl.mockRejectedValue(new Error('S3 timeout'));

    const result = await h.service.getAccess(scoped);

    expect(result).toMatchObject({
      availability: 'registered_without_signed_url',
      url: null,
    });
    expect(h.repository.update).toHaveBeenCalledWith(
      { id: ATTACHMENT_ID },
      { availability: 'registered_without_signed_url' },
    );
    expect(h.forensicTrail.append).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          availability: 'registered_without_signed_url',
          errorName: 'Error',
        }) as object,
      }),
    );
  });

  it('vídeo já marcado como degradado não é regravado quando o storage continua falhando', async () => {
    const h = createHarness();
    quiet(h.logger);
    h.repository.findOne.mockResolvedValue(
      makeAttachment({ availability: 'registered_without_signed_url' }),
    );
    h.storage.getSignedUrl.mockRejectedValue(new Error('S3 timeout'));

    await h.service.getAccess(scoped);

    expect(h.repository.update).not.toHaveBeenCalled();
  });

  it('acesso bem-sucedido restaura um estado degradado antigo (a pendência do dashboard sai)', async () => {
    const h = createHarness();
    quiet(h.logger);
    h.repository.findOne.mockResolvedValue(
      makeAttachment({ availability: 'registered_without_signed_url' }),
    );

    const result = await h.service.getAccess(scoped);

    expect(h.repository.update).toHaveBeenCalledWith(
      { id: ATTACHMENT_ID },
      { availability: 'stored' },
    );
    expect(result.availability).toBe('ready');
    expect(result.video.availability).toBe('stored');
  });

  it('falha ao restaurar o estado não impede o acesso', async () => {
    const h = createHarness();
    quiet(h.logger);
    h.repository.findOne.mockResolvedValue(
      makeAttachment({ availability: 'registered_without_signed_url' }),
    );
    h.repository.update.mockRejectedValue(new Error('update failed'));

    const result = await h.service.getAccess(scoped);

    expect(result).toMatchObject({
      availability: 'ready',
      url: 'https://signed.example/video',
    });
  });

  it('degradado + falha da auditoria: responde 503 em vez de um segundo append e de um 500 cru', async () => {
    const h = createHarness();
    quiet(h.logger);
    h.repository.findOne.mockResolvedValue(makeAttachment());
    h.storage.getSignedUrl.mockRejectedValue(new Error('S3 timeout'));
    h.forensicTrail.append.mockRejectedValue(new Error('forensic db down'));

    await expect(h.service.getAccess(scoped)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(h.forensicTrail.append).toHaveBeenCalledTimes(1);
  });

  it('vídeo inexistente → 404 sem tocar no storage', async () => {
    const h = createHarness();
    h.repository.findOne.mockResolvedValue(null);

    await expect(h.service.getAccess(scoped)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(h.storage.getSignedUrl).not.toHaveBeenCalled();
  });
});

describe('DocumentVideosService.removeFromDocument', () => {
  const quiet = (logger: Logger) => {
    jest.spyOn(logger, 'log').mockImplementation(() => undefined);
    return jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  };

  /** 1ª leitura (sem lock) e leitura travada devolvem o mesmo anexo ativo. */
  const arrange = (
    h: ReturnType<typeof createHarness>,
    locked: DocumentVideoAttachment | null = makeAttachment(),
  ) => {
    h.repository.findOne.mockImplementation((options) => {
      if ((options as { lock?: unknown }).lock) {
        h.events.push('lock');
        return Promise.resolve(locked);
      }
      return Promise.resolve(makeAttachment());
    });
  };

  it('trava a linha, remove e registra o evento na mesma transação; só depois apaga o arquivo', async () => {
    const h = createHarness();
    quiet(h.logger);
    arrange(h);

    await h.service.removeFromDocument({ ...scoped, removedById: 'user-1' });

    expect(h.events).toEqual([
      'resolveExistingReference',
      'tx:begin',
      'lock',
      'save',
      'forensic',
      'tx:commit',
      'deleteFile',
    ]);
    expect(h.storage.resolveExistingReference).toHaveBeenCalledWith(
      expect.objectContaining({ key: FILE_KEY }),
      'delete',
    );
    expect(h.storage.deleteFile).toHaveBeenCalledWith({
      key: FILE_KEY,
      capability: 'delete',
    });
    expect(h.repository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        lock: { mode: 'pessimistic_write' },
        loadEagerRelations: false,
      }),
    );
    const [, options] = h.forensicTrail.append.mock.calls[0] as unknown as [
      unknown,
      { manager?: unknown },
    ];
    expect(options?.manager).toBeDefined();
  });

  it('se a trilha forense falhar, desfaz a remoção e NÃO apaga o arquivo', async () => {
    const h = createHarness();
    quiet(h.logger);
    arrange(h);
    h.forensicTrail.append.mockRejectedValue(new Error('forensic db down'));

    await expect(
      h.service.removeFromDocument({ ...scoped, removedById: 'user-1' }),
    ).rejects.toThrow('forensic db down');

    expect(h.events).toContain('tx:rollback');
    expect(h.events).not.toContain('tx:commit');
    expect(h.storage.deleteFile).not.toHaveBeenCalled();
  });

  it('se a referência não puder ser autorizada, não remove o vínculo nem apaga o arquivo', async () => {
    const h = createHarness();
    quiet(h.logger);
    arrange(h);
    h.storage.resolveExistingReference.mockRejectedValue(
      new NotFoundException(),
    );

    await expect(
      h.service.removeFromDocument({ ...scoped, removedById: 'user-1' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(h.repository.save).not.toHaveBeenCalled();
    expect(h.forensicTrail.append).not.toHaveBeenCalled();
    expect(h.storage.resolveExistingReference).toHaveBeenCalledTimes(1);
    expect(h.storage.deleteFile).not.toHaveBeenCalled();
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it('remoção simultânea: quem perde a corrida (já removido sob o lock) recebe 404 e não apaga nada', async () => {
    const h = createHarness();
    quiet(h.logger);
    arrange(h, null);

    await expect(
      h.service.removeFromDocument({ ...scoped, removedById: 'user-1' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(h.repository.save).not.toHaveBeenCalled();
    expect(h.forensicTrail.append).not.toHaveBeenCalled();
    expect(h.storage.deleteFile).not.toHaveBeenCalled();
    expect(h.storage.resolveExistingReference).toHaveBeenCalledTimes(1);
  });

  it('não apaga uma chave diferente da que foi autorizada antes do lock', async () => {
    const h = createHarness();
    quiet(h.logger);
    arrange(h, makeAttachment({ storage_key: 'documents/company/other.mp4' }));

    await expect(
      h.service.removeFromDocument({ ...scoped, removedById: 'user-1' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(h.repository.save).not.toHaveBeenCalled();
    expect(h.forensicTrail.append).not.toHaveBeenCalled();
    expect(h.storage.deleteFile).not.toHaveBeenCalled();
  });

  it('falha ao apagar o arquivo não desfaz a remoção: vira pending_manual_cleanup no log', async () => {
    const h = createHarness();
    const warn = quiet(h.logger);
    arrange(h);
    h.storage.deleteFile.mockRejectedValue(new Error('S3 down'));
    const log = jest.spyOn(h.logger, 'log');

    const result = await h.service.removeFromDocument({
      ...scoped,
      removedById: 'user-1',
    });

    expect(result.attachment.availability).toBe('removed');
    expect(h.events).toContain('tx:commit');
    expect(JSON.stringify(warn.mock.calls)).toContain(
      'document_video_storage_cleanup_failed',
    );
    expect(JSON.stringify(log.mock.calls)).toContain('pending_manual_cleanup');
  });

  it('o evento forense registra a limpeza como solicitada (o resultado real fica no log)', async () => {
    const h = createHarness();
    quiet(h.logger);
    arrange(h);

    await h.service.removeFromDocument({ ...scoped, removedById: 'user-1' });

    expect(h.forensicTrail.append).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          storageCleanup: 'requested',
        }) as object,
      }),
      expect.anything(),
    );
  });

  it('anexo inexistente → 404 antes de abrir transação', async () => {
    const h = createHarness();
    h.repository.findOne.mockResolvedValue(null);

    await expect(
      h.service.removeFromDocument({ ...scoped, removedById: 'user-1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(h.transaction).not.toHaveBeenCalled();
  });
});
