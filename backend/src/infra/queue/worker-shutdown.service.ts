import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { WorkerHost } from '@nestjs/bullmq';
import type { Job, Worker } from 'bullmq';

/**
 * Tempo máximo que o worker espera os jobs ativos terminarem depois do
 * SIGTERM, antes de registrar o que sobrou e fechar à força.
 * Precisa ficar abaixo do `stop_grace_period` do worker no
 * `deploy/compose.yml` (90 s).
 */
export const WORKER_SHUTDOWN_TIMEOUT_MS = 60_000;

export const WORKER_SHUTDOWN_POLL_INTERVAL_MS = 200;

interface ActiveJobInfo {
  queue: string;
  jobId: string | undefined;
  jobName: string | undefined;
}

function activeJobKey(job: Job): string {
  return `${job.queueName}:${job.id ?? job.name}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Shutdown ordenado do worker.
 *
 * Antes, no SIGTERM, o worker só chamava `app.close()`: continuava aceitando
 * jobs novos até o fechamento de cada consumidor e não tinha limite de tempo
 * (o Docker matava o processo 10 s depois, sem `stop_grace_period`).
 *
 * Agora, neste ordem:
 * 1. pausa todos os consumidores (para de pegar jobs novos);
 * 2. espera os jobs ativos terminarem até `timeoutMs`
 *    (padrão `WORKER_SHUTDOWN_TIMEOUT_MS`);
 * 3. esgotado o prazo, registra em log os jobs que ficaram ativos e fecha os
 *    consumidores à força — o job interrompido volta para a fila como stalled
 *    e é reprocessado pelo próximo worker (os processadores são idempotentes).
 */
@Injectable()
export class WorkerShutdownService implements OnModuleInit {
  private readonly logger = new Logger(WorkerShutdownService.name);
  private processors: WorkerHost[] = [];
  private readonly activeJobs = new Map<string, ActiveJobInfo>();

  constructor(private readonly discovery: DiscoveryService) {}

  onModuleInit(): void {
    this.processors = this.discovery
      .getProviders()
      .map(({ instance }: { instance: unknown }) => instance)
      .filter(
        (instance): instance is WorkerHost => instance instanceof WorkerHost,
      );

    for (const processor of this.processors) {
      const worker = processor.worker;
      if (!worker) {
        continue;
      }
      worker.on('active', (job: Job) => {
        this.activeJobs.set(activeJobKey(job), {
          queue: job.queueName,
          jobId: job.id,
          jobName: job.name,
        });
      });
      for (const event of ['completed', 'failed', 'error'] as const) {
        worker.on(event, (...args: unknown[]) => {
          const job = args[0] as Job | undefined;
          if (job && typeof job === 'object' && 'queueName' in job) {
            this.activeJobs.delete(activeJobKey(job));
          }
        });
      }
    }
  }

  /** Jobs ativos neste momento (para testes e observabilidade). */
  getActiveJobs(): ActiveJobInfo[] {
    return [...this.activeJobs.values()];
  }

  private getWorkers(): Worker[] {
    return this.processors
      .map((processor) => processor.worker)
      .filter((worker): worker is Worker => Boolean(worker));
  }

  /**
   * Para de pegar jobs novos, espera os ativos terminarem por até
   * `timeoutMs` e, esgotado o prazo, registra os que ficaram e fecha os
   * consumidores à força.
   */
  async drain(timeoutMs: number = WORKER_SHUTDOWN_TIMEOUT_MS): Promise<void> {
    const workers = this.getWorkers();
    if (workers.length === 0) {
      return;
    }

    await Promise.all(
      workers.map(async (worker) => {
        try {
          await worker.pause(true);
        } catch (error) {
          this.logger.warn({
            event: 'worker_shutdown_pause_failed',
            queue: worker.name,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }),
    );

    const deadline = Date.now() + timeoutMs;
    while (this.activeJobs.size > 0 && Date.now() < deadline) {
      await delay(
        Math.min(
          WORKER_SHUTDOWN_POLL_INTERVAL_MS,
          Math.max(1, deadline - Date.now()),
        ),
      );
    }

    if (this.activeJobs.size === 0) {
      this.logger.log({
        event: 'worker_shutdown_drained',
        timeoutMs,
      });
      return;
    }

    const left = this.getActiveJobs();
    this.logger.warn({
      event: 'worker_shutdown_timeout',
      timeoutMs,
      activeCount: left.length,
      activeJobs: left,
    });

    await Promise.all(
      workers.map(async (worker) => {
        try {
          await worker.close(true);
        } catch (error) {
          this.logger.warn({
            event: 'worker_shutdown_force_close_failed',
            queue: worker.name,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }),
    );
  }
}
