import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { ModuleRef } from '@nestjs/core';
import type { Queue } from 'bullmq';
import { APP_QUEUE_NAMES, type AppQueueName } from './queue-names';

type ClosableQueue = Pick<Queue, 'close'> & {
  close?: () => Promise<void>;
  getJobCounts?: (...types: string[]) => Promise<Record<string, number>>;
};

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T | void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(), timeoutMs);
    void promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

@Injectable()
export class BullQueueShutdownService
  implements OnModuleDestroy, BeforeApplicationShutdown
{
  private readonly logger = new Logger(BullQueueShutdownService.name);
  private shutdownPromise?: Promise<void>;

  constructor(private readonly moduleRef: ModuleRef) {}

  onModuleDestroy(): Promise<void> {
    return this.shutdown();
  }

  beforeApplicationShutdown(): Promise<void> {
    return this.shutdown();
  }

  private shutdown(): Promise<void> {
    if (!this.shutdownPromise) {
      this.shutdownPromise = this.closeQueues();
    }

    return this.shutdownPromise;
  }

  private async closeQueues(): Promise<void> {
    const queues = APP_QUEUE_NAMES.map((queueName) =>
      this.resolveQueue(queueName),
    ).filter((queue): queue is ClosableQueue => queue !== null);

    await this.waitForActiveJobs(queues);

    await Promise.all(
      [...new Set(queues)].map(async (queue) => {
        if (typeof queue.close !== 'function') {
          return;
        }

        try {
          await withTimeout(queue.close(), 1500);
        } catch {
          // noop
        }
      }),
    );
  }

  private async waitForActiveJobs(queues: ClosableQueue[]): Promise<void> {
    const configured = Number(process.env.WORKER_SHUTDOWN_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(configured)
      ? Math.min(Math.max(Math.floor(configured), 5_000), 10 * 60_000)
      : 120_000;
    const deadline = Date.now() + timeoutMs;
    const uniqueQueues = [...new Set(queues)];

    while (Date.now() < deadline) {
      const activeCounts = await Promise.all(
        uniqueQueues.map(async (queue) => {
          if (typeof queue.getJobCounts !== 'function') return 0;
          try {
            const counts = await queue.getJobCounts('active');
            return counts.active ?? 0;
          } catch {
            return 0;
          }
        }),
      );
      const active = activeCounts.reduce((total, count) => total + count, 0);
      if (active === 0) return;

      await new Promise<void>((resolve) => {
        setTimeout(resolve, Math.min(500, Math.max(50, deadline - Date.now())));
      });
    }

    const activeCounts = await Promise.all(
      uniqueQueues.map(async (queue) => {
        try {
          const counts = await queue.getJobCounts?.('active');
          return counts?.active ?? 0;
        } catch {
          return 0;
        }
      }),
    );
    const active = activeCounts.reduce((total, count) => total + count, 0);
    if (active > 0) {
      this.logger.warn({
        event: 'worker_shutdown_active_jobs_left',
        active,
        timeoutMs,
      });
    }
  }

  private resolveQueue(queueName: AppQueueName) {
    try {
      return this.moduleRef.get<ClosableQueue>(getQueueToken(queueName), {
        strict: false,
      });
    } catch {
      return null;
    }
  }
}
