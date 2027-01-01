import { WorkerHost } from '@nestjs/bullmq';
import type { DiscoveryService } from '@nestjs/core';
import { WorkerJobTracker } from './worker-job-tracker';
import { WorkerShutdownService } from './worker-shutdown.service';

class TestWorkerHost extends WorkerHost {
  process(): Promise<void> {
    return Promise.resolve();
  }
}

describe('WorkerShutdownService', () => {
  const createService = (drained: boolean) => {
    const worker = {
      pause: jest.fn().mockResolvedValue(undefined),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const processor = new TestWorkerHost();
    Object.defineProperty(processor, '_worker', {
      configurable: true,
      value: worker,
    });
    const discovery = {
      getProviders: jest.fn().mockReturnValue([{ instance: processor }]),
    } as unknown as DiscoveryService;
    const waitForIdle = jest.fn().mockResolvedValue(drained);
    const tracker = {
      waitForIdle,
      getActiveJobs: jest
        .fn()
        .mockReturnValue([{ queue: 'mail', jobId: 'job-1', jobName: 'send' }]),
    } as unknown as WorkerJobTracker;

    const service = new WorkerShutdownService(discovery, tracker);
    service.onModuleInit();
    return { service, worker, tracker, waitForIdle };
  };

  it('pauses workers and lets app.close perform the graceful close after drain', async () => {
    const { service, worker, waitForIdle } = createService(true);

    await service.drain(60_000);

    expect(worker.pause).toHaveBeenCalledWith(true);
    expect(waitForIdle).toHaveBeenCalledWith(60_000);
    expect(worker.close).not.toHaveBeenCalled();
  });

  it('force-closes once when the real process tracker does not drain', async () => {
    const { service, worker } = createService(false);

    await service.drain(40);

    expect(worker.close).toHaveBeenCalledTimes(1);
    expect(worker.close).toHaveBeenCalledWith(true);
  });
});
