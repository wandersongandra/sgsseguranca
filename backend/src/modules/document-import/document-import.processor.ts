import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { MetricsService } from '../../shared/observability/metrics.service';
import { captureException } from '../../shared/monitoring/sentry';
import { getDocumentImportQueueConcurrency } from './document-import-runtime-config';
import { DocumentImportService } from './services/document-import.service';
import { TenantService } from '../../shared/tenant/tenant.service';
import { withJobTimeout } from '../../infra/queue/job-timeout.util';
import { ConsentsService } from '../consents/consents.service';
import { requestContextStorage } from '../../shared/middleware/request-context.middleware';
import { TrackWorkerProcess } from '../../infra/queue/worker-job-tracker';

type DocumentImportQueueJobData = {
  documentId: string;
  companyId: string;
  requestedByUserId?: string;
};

type DocumentImportDeadLetterPayload = {
  originalQueue: string;
  originalJobId: string | undefined;
  originalJobName: string;
  attemptsMade: number;
  documentId?: string;
  companyId?: string;
  data: unknown;
  error: {
    message: string;
    stack?: string;
  };
  failedAt: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const parseDocumentImportJobData = (
  data: unknown,
): DocumentImportQueueJobData | null => {
  if (!isRecord(data)) {
    return null;
  }

  const documentId = data.documentId;
  const companyId = data.companyId;
  const requestedByUserId = data.requestedByUserId;

  if (typeof documentId !== 'string' || typeof companyId !== 'string') {
    return null;
  }

  return {
    documentId,
    companyId,
    requestedByUserId:
      typeof requestedByUserId === 'string' ? requestedByUserId : undefined,
  };
};

const DOCUMENT_IMPORT_TIMEOUT_MS = 120_000;

@Processor('document-import', {
  concurrency: getDocumentImportQueueConcurrency(),
})
export class DocumentImportProcessor extends WorkerHost {
  private readonly logger = new Logger(DocumentImportProcessor.name);

  constructor(
    private readonly documentImportService: DocumentImportService,
    private readonly metricsService: MetricsService,
    private readonly tenantService: TenantService,
    private readonly consentsService: ConsentsService,
    @InjectQueue('document-import-dlq')
    private readonly documentImportDlq: Queue,
  ) {
    super();
  }

  @TrackWorkerProcess('document-import')
  async process(job: Job<unknown, unknown, string>) {
    const start = Date.now();
    const jobData = parseDocumentImportJobData(job.data);

    if (!jobData) {
      throw new Error(
        `Payload invalido para job de importacao ${job.id ?? 'sem-id'}.`,
      );
    }

    this.logger.log({
      event: 'document_import_job_started',
      jobId: job.id,
      documentId: jobData.documentId,
      companyId: jobData.companyId,
      attemptsMade: job.attemptsMade,
    });

    try {
      const result = await withJobTimeout(
        () =>
          this.tenantService.run(
            {
              companyId: jobData.companyId,
              isSuperAdmin: false,
              siteScope: 'all',
            },
            async () => {
              const requestContext = new Map<string, unknown>([
                [
                  'requestId',
                  `queue:document-import:${job.id ?? jobData.documentId}`,
                ],
                ['companyId', jobData.companyId],
              ]);
              if (jobData.requestedByUserId) {
                requestContext.set('userId', jobData.requestedByUserId);
              }

              return requestContextStorage.run(requestContext, async () => {
                const allowExternalAi = await this.resolveExternalAiEligibility(
                  jobData.requestedByUserId,
                );
                return this.documentImportService.processQueuedDocument(
                  jobData.documentId,
                  { allowExternalAi },
                );
              });
            },
          ),
        DOCUMENT_IMPORT_TIMEOUT_MS,
        { jobName: job.name, jobId: job.id, logger: this.logger },
      );

      this.metricsService.recordQueueJob(
        'document-import',
        job.name,
        Date.now() - start,
        'success',
        jobData.companyId,
      );

      this.logger.log({
        event: 'document_import_job_completed',
        jobId: job.id,
        documentId: jobData.documentId,
        companyId: jobData.companyId,
        durationMs: Date.now() - start,
        status: result.status,
      });

      return {
        documentId: result.documentId,
        status: result.status,
      };
    } catch (error) {
      this.metricsService.recordQueueJob(
        'document-import',
        job.name,
        Date.now() - start,
        'error',
        jobData.companyId,
      );
      await this.handleFailure(job, jobData, error);
      throw error;
    }
  }

  private isAiFeatureEnabled(): boolean {
    const raw = (process.env.FEATURE_AI_ENABLED || '').trim().toLowerCase();
    return raw === '' || raw === 'true';
  }

  /**
   * Jobs podem aguardar na fila depois do aceite original. Revalidamos o
   * consentimento imediatamente antes de qualquer chamada externa e caímos
   * no parser local se a identidade não existir ou o aceite tiver mudado.
   */
  private async resolveExternalAiEligibility(
    requestedByUserId?: string,
  ): Promise<boolean> {
    if (!this.isAiFeatureEnabled()) {
      return false;
    }

    if (!requestedByUserId) {
      this.logger.warn({
        event: 'document_import_ai_skipped',
        reason: 'requester_missing',
      });
      return false;
    }

    try {
      const hasActiveConsent = await this.consentsService.hasActiveConsent(
        requestedByUserId,
        'ai_processing',
      );
      if (!hasActiveConsent) {
        this.logger.warn({
          event: 'document_import_ai_skipped',
          reason: 'consent_missing_or_stale',
        });
      }
      return hasActiveConsent;
    } catch (error) {
      this.logger.warn({
        event: 'document_import_ai_skipped',
        reason: 'consent_verification_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  private async handleFailure(
    job: Job<unknown, unknown, string>,
    jobData: DocumentImportQueueJobData | null,
    error: unknown,
  ) {
    if (!(error instanceof Error)) {
      return;
    }

    const maxAttempts = job.opts.attempts ?? 1;
    const attemptsAfterFailure = job.attemptsMade + 1;
    const isFinal = attemptsAfterFailure >= maxAttempts;

    this.logger.error(
      `[Job ${job.id}] Falhou${isFinal ? ' definitivamente' : ''}. Tipo: ${job.name}. Erro: ${error.message}`,
      error.stack,
    );

    if (!isFinal) {
      return;
    }

    captureException(error, {
      tags: { queue: 'document-import', jobName: job.name },
      extra: {
        jobId: job.id,
        documentId: jobData?.documentId,
        companyId: jobData?.companyId,
        attemptsMade: attemptsAfterFailure,
      },
    });

    if (jobData) {
      await this.documentImportService.markAsDeadLetter(
        jobData.documentId,
        jobData.companyId,
        error.message,
      );
    }

    try {
      const deadLetterPayload: DocumentImportDeadLetterPayload = {
        originalQueue: 'document-import',
        originalJobId: job.id,
        originalJobName: job.name,
        attemptsMade: attemptsAfterFailure,
        documentId: jobData?.documentId,
        companyId: jobData?.companyId,
        data: job.data,
        error: {
          message: error.message,
          stack: error.stack,
        },
        failedAt: new Date().toISOString(),
      };

      await this.documentImportDlq.add('dead-letter', deadLetterPayload, {
        attempts: 1,
        backoff: undefined,
        removeOnComplete: 5000,
        removeOnFail: 5000,
      });
    } catch (dlqError) {
      this.logger.error(
        `[Job ${job.id}] Falha ao publicar no DLQ: ${
          dlqError instanceof Error ? dlqError.message : String(dlqError)
        }`,
        dlqError instanceof Error ? dlqError.stack : undefined,
      );
    }
  }
}
