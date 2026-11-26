import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { RdoAuditEvent } from './entities/rdo-audit-event.entity';
import { RequestContext } from '../../shared/middleware/request-context.middleware';
import { storageKeyFingerprint } from '../../shared/storage/storage-compensation.util';

@Injectable()
export class RdoAuditService {
  private readonly logger = new Logger(RdoAuditService.name);

  constructor(
    @InjectRepository(RdoAuditEvent)
    private auditRepository: Repository<RdoAuditEvent>,
  ) {}

  /**
   * Sem `manager`, o evento é informativo: uma falha é registrada em log e não
   * interrompe a operação. Com `manager`, o evento é gravado na transação que
   * grava a mudança auditada e uma falha é propagada para desfazer ambos
   * (engolir o erro aqui deixaria a transação PostgreSQL abortada).
   */
  async recordEvent(
    rdoId: string,
    eventType: string,
    details?: Record<string, unknown>,
    options?: { manager?: EntityManager },
  ): Promise<void> {
    const manager = options?.manager;
    if (manager) {
      await this.persistEvent(
        manager.getRepository(RdoAuditEvent),
        rdoId,
        eventType,
        details,
      );
      return;
    }

    try {
      await this.persistEvent(this.auditRepository, rdoId, eventType, details);
    } catch (error) {
      this.logger.error(
        `Falha ao registrar evento de auditoria para o RDO ${rdoId} (Tipo: ${eventType})`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async persistEvent(
    repository: Repository<RdoAuditEvent>,
    rdoId: string,
    eventType: string,
    details?: Record<string, unknown>,
  ): Promise<void> {
    const userId = RequestContext.getUserId();
    const requestId = RequestContext.getRequestId();
    const companyId = RequestContext.getCompanyId();
    const ip = RequestContext.get<string>('ip');
    const userAgent = RequestContext.get<string>('userAgent');

    const event = repository.create({
      rdo_id: rdoId,
      event_type: eventType,
      user_id: userId || undefined,
      details: {
        requestId: requestId ?? null,
        companyId: companyId ?? null,
        ip: ip ?? null,
        userAgent: userAgent ?? null,
        ...(details || {}),
      },
    });

    await repository.save(event);
  }

  async recordCancellation(
    rdoId: string,
    reason: string,
    previousStatus: string,
    options?: { manager?: EntityManager },
  ): Promise<void> {
    await this.recordEvent(
      rdoId,
      'CANCELED',
      { reason, previousStatus },
      options,
    );
  }

  async recordStatusChange(
    rdoId: string,
    previousStatus: string,
    newStatus: string,
    options?: { manager?: EntityManager },
  ): Promise<void> {
    await this.recordEvent(
      rdoId,
      'STATUS_CHANGED',
      { previousStatus, newStatus },
      options,
    );
  }

  async recordPdfGenerated(
    rdoId: string,
    fileKey: string,
    originalName: string,
    options?: { manager?: EntityManager },
  ): Promise<void> {
    await this.recordEvent(
      rdoId,
      'PDF_GENERATED',
      { keyFingerprint: storageKeyFingerprint(fileKey), originalName },
      options,
    );
  }

  async recordSignature(
    rdoId: string,
    signatureType: 'responsavel' | 'engenheiro',
    signerName: string,
    options?: { manager?: EntityManager },
  ): Promise<void> {
    await this.recordEvent(
      rdoId,
      'SIGNED',
      { signatureType, signerName },
      options,
    );
  }

  async getEventsForRdo(rdoId: string): Promise<RdoAuditEvent[]> {
    return this.auditRepository.find({
      where: { rdo_id: rdoId },
      order: { created_at: 'DESC' },
    });
  }
}
