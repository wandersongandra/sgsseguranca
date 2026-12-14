import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { storageKeyFingerprint } from '../../shared/storage/storage-compensation.util';
import * as path from 'path';
import { IsNull, Repository } from 'typeorm';
import { cleanupUploadedFile } from '../../shared/storage/storage-compensation.util';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { ForensicTrailService } from '../forensic-trail/forensic-trail.service';
import { FORENSIC_EVENT_TYPES } from '../forensic-trail/forensic-trail.constants';
import {
  DOCUMENT_VIDEO_MODULES,
  DocumentVideoAttachment,
  type DocumentVideoModule,
} from './entities/document-video-attachment.entity';
import {
  GOVERNED_VIDEO_ALLOWED_MIME_TYPES,
  GOVERNED_VIDEO_MAX_FILE_SIZE_BYTES,
} from './document-video.constants';

export type DocumentVideoAccessAvailability =
  'ready' | 'registered_without_signed_url';

export type DocumentVideoAttachmentAccessResponse = {
  entityId: string;
  attachmentId: string;
  availability: DocumentVideoAccessAvailability;
  url: string | null;
  message: string | null;
  video: DocumentVideoAttachment;
};

export type DocumentVideoAttachmentMutationResponse = {
  entityId: string;
  attachments: DocumentVideoAttachment[];
  attachmentCount: number;
  storageMode: 'governed-storage';
  degraded: false;
  message: string;
  attachment: DocumentVideoAttachment;
};

export type DocumentVideoUploadSource =
  | {
      buffer: Buffer;
      stream?: never;
      sizeBytes?: never;
      fileHash?: never;
    }
  | {
      stream: Readable;
      sizeBytes: number;
      fileHash: string;
      buffer?: never;
    };

type UploadVideoAttachmentInput = {
  companyId: string;
  module: DocumentVideoModule;
  documentType?: DocumentVideoModule;
  documentId: string;
  originalName: string;
  mimeType: string;
  uploadedById?: string | null;
  durationSeconds?: number | null;
} & DocumentVideoUploadSource;

type ScopedAttachmentInput = {
  companyId: string;
  module: DocumentVideoModule;
  documentId: string;
  attachmentId: string;
};

@Injectable()
export class DocumentVideosService {
  private readonly logger = new Logger(DocumentVideosService.name);

  constructor(
    @InjectRepository(DocumentVideoAttachment)
    private readonly documentVideoRepository: Repository<DocumentVideoAttachment>,
    private readonly documentStorageService: DocumentStorageService,
    private readonly forensicTrailService: ForensicTrailService,
  ) {}

  async listByDocument(input: {
    companyId: string;
    module: DocumentVideoModule;
    documentId: string;
  }): Promise<DocumentVideoAttachment[]> {
    this.assertSupportedModule(input.module);
    return this.documentVideoRepository.find({
      where: {
        company_id: input.companyId,
        module: input.module,
        document_id: input.documentId,
        removed_at: IsNull(),
      },
      order: {
        uploaded_at: 'DESC',
        created_at: 'DESC',
      },
    });
  }

  async uploadForDocument(
    input: UploadVideoAttachmentInput,
  ): Promise<DocumentVideoAttachmentMutationResponse> {
    this.assertSupportedModule(input.module);
    const sizeBytes = this.assertVideoUpload(input);

    const safeOriginalName = this.sanitizeOriginalName(input.originalName);
    const fileHash = input.buffer
      ? createHash('sha256').update(input.buffer).digest('hex')
      : input.fileHash;
    const fileKey = this.documentStorageService.generateDocumentKey(
      input.companyId,
      `${input.module}-videos`,
      input.documentId,
      safeOriginalName,
    );
    const attachmentId = randomUUID();

    const storageReference = this.documentStorageService.createReference({
      tenantId: input.companyId,
      key: fileKey,
      owner: { resourceType: 'document-video', resourceId: attachmentId },
      purpose: 'document-video',
    });
    let uploadedReference: Awaited<
      ReturnType<DocumentStorageService['uploadFileWithCapability']>
    >;

    if (input.buffer) {
      uploadedReference =
        await this.documentStorageService.uploadFileWithCapability(
          storageReference,
          input.buffer,
          input.mimeType,
        );
    } else {
      uploadedReference = await this.uploadAndVerifyStream(
        input,
        storageReference,
        fileHash,
      );
    }

    const uploadedAt = new Date();
    const attachment = this.documentVideoRepository.create({
      id: attachmentId,
      company_id: input.companyId,
      module: input.module,
      document_type: input.documentType || input.module,
      document_id: input.documentId,
      original_name: safeOriginalName,
      mime_type: input.mimeType,
      size_bytes: sizeBytes,
      file_hash: fileHash,
      storage_key: fileKey,
      uploaded_by_id: input.uploadedById || null,
      uploaded_at: uploadedAt,
      duration_seconds: input.durationSeconds ?? null,
      processing_status: 'ready',
      availability: 'stored',
    });

    // O registro do anexo e o evento forense são confirmados juntos, e a
    // compensação (apagar o arquivo já enviado) cobre SOMENTE esta transação.
    // Antes o `try` também envolvia a listagem e o evento fora de transação:
    // se o `save` já tivesse sido confirmado e um passo posterior falhasse, o
    // arquivo era apagado e o registro continuava apontando para ele. Agora, ou
    // tudo é confirmado (arquivo mantido) ou tudo é desfeito (arquivo removido).
    let saved: DocumentVideoAttachment;
    try {
      saved = await this.documentVideoRepository.manager.transaction(
        async (manager) => {
          const persisted = await manager
            .getRepository(DocumentVideoAttachment)
            .save(attachment);
          await this.forensicTrailService.append(
            {
              eventType: FORENSIC_EVENT_TYPES.VIDEO_ATTACHMENT_UPLOADED,
              module: input.module,
              entityId: input.documentId,
              companyId: input.companyId,
              userId: input.uploadedById || undefined,
              metadata: {
                attachmentId: persisted.id,
                originalName: persisted.original_name,
                mimeType: persisted.mime_type,
                sizeBytes: persisted.size_bytes,
                keyFingerprint: storageKeyFingerprint(persisted.storage_key),
                fileHash: persisted.file_hash,
                processingStatus: persisted.processing_status,
                availability: persisted.availability,
              },
            },
            { manager },
          );
          return persisted;
        },
      );
    } catch (error) {
      await cleanupUploadedFile(
        this.logger,
        `document-video:${input.module}:${input.documentId}`,
        fileKey,
        (key) =>
          key === uploadedReference.key
            ? this.documentStorageService.deleteFile(uploadedReference)
            : Promise.resolve(),
      );
      throw error;
    }

    // Daqui em diante o anexo está confirmado: nenhuma falha abaixo pode
    // apagar o arquivo.
    this.logger.log({
      event: 'document_video_uploaded',
      module: input.module,
      entityId: input.documentId,
      companyId: input.companyId,
      attachmentId: saved.id,
      keyFingerprint: storageKeyFingerprint(saved.storage_key),
      mimeType: saved.mime_type,
      sizeBytes: saved.size_bytes,
      userId: input.uploadedById || undefined,
    });

    const attachments = await this.listByDocument({
      companyId: input.companyId,
      module: input.module,
      documentId: input.documentId,
    });

    return {
      entityId: input.documentId,
      attachments,
      attachmentCount: attachments.length,
      storageMode: 'governed-storage',
      degraded: false,
      message: 'Vídeo governado anexado ao documento com sucesso.',
      attachment: saved,
    };
  }

  async getAccess(
    input: ScopedAttachmentInput,
  ): Promise<DocumentVideoAttachmentAccessResponse> {
    this.assertSupportedModule(input.module);
    const attachment = await this.findActiveAttachmentOrThrow(input);

    // Só a geração da URL assinada decide se o STORAGE está disponível. A
    // trilha forense é tratada à parte: antes ela ficava no mesmo `try`, então
    // uma falha só de auditoria, com a URL já gerada, marcava o vídeo como
    // indisponível no storage.
    let url: string | null = null;
    let storageErrorName: string | null = null;
    try {
      url = await this.documentStorageService.getSignedUrl(
        this.documentStorageService.referenceForExistingObject(
          attachment.storage_key,
          {
            resourceType: 'document-video',
            resourceId: attachment.id,
          },
          'p1-document-storage-getSignedUrl',
        ),
      );
    } catch (error) {
      storageErrorName = error instanceof Error ? error.name : 'unknown_error';
    }

    if (storageErrorName !== null) {
      // Falha real do storage: o estado degradado é persistido de propósito,
      // pois alimenta a pendência "Vídeo governado indisponível" do dashboard.
      // É best-effort: não impede a resposta.
      if (attachment.availability !== 'registered_without_signed_url') {
        try {
          await this.documentVideoRepository.update(
            { id: attachment.id },
            { availability: 'registered_without_signed_url' },
          );
        } catch (updateError) {
          this.logger.warn({
            event: 'document_video_degraded_state_not_persisted',
            companyId: input.companyId,
            attachmentId: attachment.id,
            errorName:
              updateError instanceof Error ? updateError.name : 'unknown_error',
          });
        }
      }
      await this.recordVideoAccess(
        input,
        attachment,
        'registered_without_signed_url',
        storageErrorName,
      );
      this.logger.warn({
        event: 'document_video_access_storage_degraded',
        module: input.module,
        entityId: input.documentId,
        companyId: input.companyId,
        attachmentId: attachment.id,
        errorName: storageErrorName,
      });
      return {
        entityId: input.documentId,
        attachmentId: attachment.id,
        availability: 'registered_without_signed_url',
        url: null,
        message:
          'Vídeo registrado, mas a URL segura do storage não está disponível no momento.',
        video: {
          ...attachment,
          availability: 'registered_without_signed_url',
        },
      };
    }

    // Falha de auditoria não é falha do storage: não marca o vídeo como
    // degradado e não entrega a URL sem o registro do acesso.
    await this.recordVideoAccess(input, attachment, 'ready');

    // O vídeo voltou a abrir: desfaz um estado degradado antigo. Sem isso a
    // pendência do dashboard (que abre o vídeo por este mesmo método) nunca
    // saía, mesmo com o vídeo acessível.
    let video = attachment;
    if (attachment.availability === 'registered_without_signed_url') {
      try {
        await this.documentVideoRepository.update(
          { id: attachment.id },
          { availability: 'stored' },
        );
        video = { ...attachment, availability: 'stored' };
      } catch (healError) {
        this.logger.warn({
          event: 'document_video_degraded_state_not_cleared',
          companyId: input.companyId,
          attachmentId: attachment.id,
          errorName:
            healError instanceof Error ? healError.name : 'unknown_error',
        });
      }
    }

    this.logger.log({
      event: 'document_video_access_resolved',
      module: input.module,
      entityId: input.documentId,
      companyId: input.companyId,
      attachmentId: attachment.id,
      availability: 'ready',
    });
    return {
      entityId: input.documentId,
      attachmentId: attachment.id,
      availability: 'ready',
      url,
      message: null,
      video,
    };
  }

  /**
   * Registra o acesso na trilha forense. Se não for possível registrar, falha
   * de forma explícita (503): acesso a evidência sem rastro não é aceitável, e
   * a falha não pode ser confundida com indisponibilidade do storage.
   */
  private async recordVideoAccess(
    input: ScopedAttachmentInput,
    attachment: DocumentVideoAttachment,
    availability: DocumentVideoAccessAvailability,
    errorName?: string,
  ): Promise<void> {
    try {
      await this.forensicTrailService.append({
        eventType: FORENSIC_EVENT_TYPES.VIDEO_ATTACHMENT_ACCESSED,
        module: input.module,
        entityId: input.documentId,
        companyId: input.companyId,
        metadata: {
          attachmentId: attachment.id,
          keyFingerprint: storageKeyFingerprint(attachment.storage_key),
          mimeType: attachment.mime_type,
          availability,
          ...(errorName ? { errorName } : {}),
        },
      });
    } catch (error) {
      this.logger.error({
        event: 'document_video_access_audit_failed',
        module: input.module,
        entityId: input.documentId,
        companyId: input.companyId,
        attachmentId: attachment.id,
        errorName: error instanceof Error ? error.name : 'unknown_error',
      });
      throw new ServiceUnavailableException(
        'Não foi possível registrar o acesso ao vídeo para auditoria. Tente novamente em instantes.',
      );
    }
  }

  async removeFromDocument(
    input: ScopedAttachmentInput & { removedById?: string | null },
  ): Promise<DocumentVideoAttachmentMutationResponse> {
    this.assertSupportedModule(input.module);
    // Leitura sem lock: valida escopo e responde 404 rápido.
    const activeAttachment = await this.findActiveAttachmentOrThrow(input);

    // Resolva a capability antes da transação: a relação ainda está visível
    // sob RLS e a capability permanece válida após a remoção lógica.
    const reference = this.documentStorageService.referenceForExistingObject(
      activeAttachment.storage_key,
      {
        resourceType: 'document-video',
        resourceId: activeAttachment.id,
      },
      'p1-document-storage-deleteFile',
    );
    const storageReference =
      await this.documentStorageService.resolveExistingReference(
        reference,
        'delete',
      );

    // A remoção lógica e o evento forense são confirmados juntos, sob lock da
    // linha do anexo. Antes eram gravações separadas (e o arquivo era apagado
    // entre elas): uma falha da trilha forense devolvia 500 com o anexo já
    // removido e o arquivo já apagado, e duas remoções simultâneas apagavam o
    // arquivo e registravam o evento duas vezes.
    const savedAttachment =
      await this.documentVideoRepository.manager.transaction(
        async (manager) => {
          const repository = manager.getRepository(DocumentVideoAttachment);
          const locked = await repository.findOne({
            where: {
              id: input.attachmentId,
              company_id: input.companyId,
              module: input.module,
              document_id: input.documentId,
              removed_at: IsNull(),
            },
            lock: { mode: 'pessimistic_write' },
            loadEagerRelations: false,
          });

          if (!locked) {
            throw new NotFoundException(
              'Vídeo anexado não encontrado para o documento solicitado.',
            );
          }
          if (locked.storage_key !== activeAttachment.storage_key) {
            throw new NotFoundException(
              'Vídeo anexado não encontrado para o documento solicitado.',
            );
          }

          locked.removed_at = new Date();
          locked.removed_by_id = input.removedById || null;
          locked.availability = 'removed';
          const persisted = await repository.save(locked);

          await this.forensicTrailService.append(
            {
              eventType: FORENSIC_EVENT_TYPES.VIDEO_ATTACHMENT_REMOVED,
              module: input.module,
              entityId: input.documentId,
              companyId: input.companyId,
              userId: input.removedById || undefined,
              metadata: {
                attachmentId: persisted.id,
                keyFingerprint: storageKeyFingerprint(persisted.storage_key),
                mimeType: persisted.mime_type,
                // O arquivo só é apagado DEPOIS do commit; o resultado real da
                // limpeza fica no log (`document_video_removed` /
                // `document_video_storage_cleanup_failed`).
                storageCleanup: 'requested',
              },
            },
            { manager },
          );

          return persisted;
        },
      );

    // Só depois de a remoção estar confirmada o arquivo é apagado (e a limpeza
    // continua best-effort: falha vira `pending_manual_cleanup` no log).
    let storageCleanup: 'deleted' | 'pending_manual_cleanup' = 'deleted';
    try {
      await this.documentStorageService.deleteFile(storageReference);
    } catch (error) {
      storageCleanup = 'pending_manual_cleanup';
      this.logger.warn({
        event: 'document_video_storage_cleanup_failed',
        module: input.module,
        entityId: input.documentId,
        companyId: input.companyId,
        attachmentId: savedAttachment.id,
        keyFingerprint: storageKeyFingerprint(savedAttachment.storage_key),
        errorName: error instanceof Error ? error.name : 'unknown_error',
      });
    }

    this.logger.log({
      event: 'document_video_removed',
      module: input.module,
      entityId: input.documentId,
      companyId: input.companyId,
      attachmentId: savedAttachment.id,
      storageCleanup,
      userId: input.removedById || undefined,
    });

    const attachments = await this.listByDocument({
      companyId: input.companyId,
      module: input.module,
      documentId: input.documentId,
    });

    return {
      entityId: input.documentId,
      attachments,
      attachmentCount: attachments.length,
      storageMode: 'governed-storage',
      degraded: false,
      message: 'Vídeo removido da lista ativa do documento.',
      attachment: savedAttachment,
    };
  }

  private assertSupportedModule(
    module: string,
  ): asserts module is DocumentVideoModule {
    if (!DOCUMENT_VIDEO_MODULES.includes(module as DocumentVideoModule)) {
      throw new BadRequestException('Módulo de vídeo governado inválido.');
    }
  }

  private assertVideoUpload(input: UploadVideoAttachmentInput): number {
    if (!GOVERNED_VIDEO_ALLOWED_MIME_TYPES.includes(input.mimeType as never)) {
      throw new BadRequestException('Tipo de vídeo não permitido.');
    }

    const sizeBytes = input.buffer?.byteLength ?? input.sizeBytes;
    if (!sizeBytes || sizeBytes <= 0) {
      throw new BadRequestException('Arquivo de vídeo não enviado.');
    }

    if (sizeBytes > GOVERNED_VIDEO_MAX_FILE_SIZE_BYTES) {
      throw new BadRequestException(
        `Vídeo excede o limite de ${(GOVERNED_VIDEO_MAX_FILE_SIZE_BYTES / 1024 / 1024).toFixed(0)} MB.`,
      );
    }

    if (input.buffer && input.buffer.byteLength !== sizeBytes) {
      throw new BadRequestException('Tamanho do arquivo enviado inválido.');
    }

    if (input.stream && !/^[a-f0-9]{64}$/i.test(input.fileHash || '')) {
      throw new BadRequestException('Hash do arquivo de vídeo inválido.');
    }

    return sizeBytes;
  }

  private async uploadAndVerifyStream(
    input: Extract<UploadVideoAttachmentInput, { stream: Readable }>,
    storageReference: Parameters<
      DocumentStorageService['uploadFileWithCapability']
    >[0],
    expectedHash: string,
  ): Promise<
    Awaited<ReturnType<DocumentStorageService['uploadFileWithCapability']>>
  > {
    const hash = createHash('sha256');
    let sizeBytes = 0;
    const verifiedStream = new Transform({
      transform(chunk: Buffer | string, _encoding, callback) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        sizeBytes += bytes.byteLength;
        if (sizeBytes > GOVERNED_VIDEO_MAX_FILE_SIZE_BYTES) {
          callback(
            new BadRequestException(
              `Vídeo excede o limite de ${(GOVERNED_VIDEO_MAX_FILE_SIZE_BYTES / 1024 / 1024).toFixed(0)} MB.`,
            ),
          );
          return;
        }
        hash.update(bytes);
        callback(null, bytes);
      },
    });
    const transfer = pipeline(input.stream, verifiedStream);
    const upload = this.documentStorageService
      .uploadFileWithCapability(
        storageReference,
        verifiedStream,
        input.mimeType,
        undefined,
        // validateInput already checked sizeBytes against the limit; the
        // transform below rejects any stream that sends more.
        { contentLength: input.sizeBytes },
      )
      .catch((error: unknown) => {
        // Nobody will read the verified stream any more: stop the transfer so
        // the pipeline settles instead of waiting on backpressure forever.
        verifiedStream.destroy();
        input.stream.destroy();
        throw error;
      });
    const [uploadResult, transferResult] = await Promise.allSettled([
      upload,
      transfer,
    ]);

    if (uploadResult.status === 'rejected') {
      throw uploadResult.reason;
    }

    const uploadedReference = uploadResult.value;
    if (transferResult.status === 'rejected') {
      await cleanupUploadedFile(
        this.logger,
        `document-video:${input.module}:${input.documentId}`,
        uploadedReference.key,
        (key) =>
          key === uploadedReference.key
            ? this.documentStorageService.deleteFile(uploadedReference)
            : Promise.resolve(),
      );
      throw transferResult.reason;
    }

    const actualHash = hash.digest('hex');
    if (
      sizeBytes !== input.sizeBytes ||
      actualHash !== input.fileHash ||
      actualHash !== expectedHash
    ) {
      await cleanupUploadedFile(
        this.logger,
        `document-video:${input.module}:${input.documentId}`,
        uploadedReference.key,
        (key) =>
          key === uploadedReference.key
            ? this.documentStorageService.deleteFile(uploadedReference)
            : Promise.resolve(),
      );
      throw new BadRequestException(
        'Conteúdo armazenado não corresponde ao vídeo inspecionado.',
      );
    }

    return uploadedReference;
  }

  private sanitizeOriginalName(originalName?: string): string {
    const baseName = path.basename(
      String(originalName || 'video-evidencia.mp4'),
    );
    const sanitized = baseName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180);
    return sanitized || 'video-evidencia.mp4';
  }

  private async findActiveAttachmentOrThrow(
    input: ScopedAttachmentInput,
  ): Promise<DocumentVideoAttachment> {
    const attachment = await this.documentVideoRepository.findOne({
      where: {
        id: input.attachmentId,
        company_id: input.companyId,
        module: input.module,
        document_id: input.documentId,
        removed_at: IsNull(),
      },
    });

    if (!attachment) {
      throw new NotFoundException(
        'Vídeo anexado não encontrado para o documento solicitado.',
      );
    }

    return attachment;
  }
}
