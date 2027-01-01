import { Logger } from '@nestjs/common';
import { WorkerHost } from '@nestjs/bullmq';
import type { DiscoveryService } from '@nestjs/core';
import { WorkerShutdownService } from './worker-shutdown.service';

type Handler = (...args: unknown[]) => void;

class TestProcessor extends WorkerHost {
  process(): Promise<void> {
    return Promise.resolve();
  }
}

interface FakeWorker {
  name: string;
  pause: jest.Mock;
  close: jest.Mock;
  on: jest.Mock;
  emit: (event: string, ...args: unknown[]) => void;
}

function createFakeWorker(name: string): FakeWorker {
  const handlers = new Map<string, Handler[]>();
  const worker: FakeWorker = {
    name,
    pause: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
    on: jest.fn((event: string, handler: Handler) => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return worker;
    }),
    emit: (event: string, ...args: unknown[]) => {
      for (const handler of handlers.get(event) ?? []) {
        handler(...args);
      }
    },
  };
  return worker;
}

function createProcessor(worker: FakeWorker): WorkerHost {
  const processor = new TestProcessor();
  Object.defineProperty(processor, 'worker', {
    configurable: true,
    get: () => worker,
  });
  return processor;
}

function setup(workers: FakeWorker[]) {
  const processors = workers.map(createProcessor);
  const discovery = {
    getProviders: jest.fn(() => [
      ...processors.map((instance) => ({ instance })),
      { instance: { notAProcessor: true } },
    ]),
  };
  const service = new WorkerShutdownService(
    discovery as unknown as DiscoveryService,
  );
  service.onModuleInit();
  return { service, discovery };
}

describe('WorkerShutdownService', () => {
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('pauses every consumer, stops taking new jobs and waits for active jobs to finish', async () => {
    const mail = createFakeWorker('mail');
    const pdf = createFakeWorker('pdf-generation');
    const { service } = setup([mail, pdf]);

    const job = { queueName: 'mail', id: '1', name: 'send' };
    mail.emit('active', job);

    const draining = service.drain(500);

    await Promise.resolve();
    expect(mail.pause).toHaveBeenCalledWith(true);
    expect(pdf.pause).toHaveBeenCalledWith(true);
    expect(service.getActiveJobs()).toEqual([
      { queue: 'mail', jobId: '1', jobName: 'send' },
    ]);

    mail.emit('completed', job);
    await draining;

    expect(mail.close).not.toHaveBeenCalled();
    expect(pdf.close).not.toHaveBeenCalled();
    expect(service.getActiveJobs()).toEqual([]);
  });

  it('logs the jobs still active at the timeout and force-closes the consumers', async () => {
    const mail = createFakeWorker('mail');
    const { service } = setup([mail]);

    const job = { queueName: 'mail', id: '7', name: 'send-document' };
    mail.emit('active', job);

    await service.drain(40);

    expect(mail.close).toHaveBeenCalledWith(true);
    expect(service.getActiveJobs()).toEqual([
      { queue: 'mail', jobId: '7', jobName: 'send-document' },
    ]);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'worker_shutdown_timeout',
        activeCount: 1,
      }),
    );
  });

  it('does nothing when there is no consumer worker registered', async () => {
    const { service } = setup([]);
    await expect(service.drain(10)).resolves.toBeUndefined();
    expect(service.getActiveJobs()).toEqual([]);
  });
});
