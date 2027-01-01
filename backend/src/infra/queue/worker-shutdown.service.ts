import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { WorkerHost } from '@nestjs/bullmq';
import { DiscoveryService } from '@nestjs/core';
import type { Worker } from 'bullmq';
import { WorkerJobTracker } from './worker-job-tracker';

export const WORKER_SHUTDOWN_TIMEOUT_MS = 60_000;

type ManagedWorker = Pick<Worker, 'pause' | 'close'>;

const isManagedWorker = (value: unknown): value is ManagedWorker => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as { pause?: unknown; close?: unknown };
  return (
    typeof candidate.pause === 'function' &&
    typeof candidate.close === 'function'
  );
};

@Injectable()
export class WorkerShutdownService implements OnModuleInit {
  private readonly logger = new Logger(WorkerShutdownService.name);
  private processors: WorkerHost[] = [];

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly workerJobTracker: WorkerJobTracker,
  ) {}

  onModuleInit(): void {
    this.processors = this.discovery
      .getProviders()
      .map(({ instance }: { instance: unknown }) => instance)
      .filter(
        (instance): instance is WorkerHost => instance instanceof WorkerHost,
      );
  }

  private getWorkers(): ManagedWorker[] {
    const workers: ManagedWorker[] = [];
    for (const processor of this.processors) {
      try {
        const worker: unknown = processor.worker as unknown;
        if (isManagedWorker(worker)) {
          workers.push(worker);
        }
      } catch {
        // A disabled or not-yet-registered queue has no worker to drain.
      }
    }
    return workers;
  }

  async drain(timeoutMs = WORKER_SHUTDOWN_TIMEOUT_MS): Promise<void> {
    const workers = this.getWorkers();
    if (workers.length === 0) {
      return;
    }

    const pauseResults = await Promise.allSettled(
      workers.map((worker) => worker.pause(true)),
    );
    const failedPauses = pauseResults.filter(
      (result) => result.status === 'rejected',
    );
    if (failedPauses.length > 0) {
      this.logger.warn({
        event: 'worker_shutdown_pause_failed',
        failedWorkers: failedPauses.length,
      });
    }

    const drained = await this.workerJobTracker.waitForIdle(timeoutMs);
    if (drained) {
      this.logger.log({
        event: 'worker_shutdown_drained',
        timeoutMs,
      });
      return;
    }

    const activeJobs = this.workerJobTracker.getActiveJobs();
    this.logger.warn({
      event: 'worker_shutdown_timeout',
      timeoutMs,
      activeCount: activeJobs.length,
      activeJobs,
    });

    // Force is selected once, here. Calling close(true) after close() would
    // return BullMQ's first close promise and would not force anything.
    await Promise.allSettled(workers.map((worker) => worker.close(true)));
  }
}
