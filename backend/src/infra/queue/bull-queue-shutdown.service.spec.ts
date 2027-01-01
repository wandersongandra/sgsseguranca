import { BullQueueShutdownService } from './bull-queue-shutdown.service';

describe('BullQueueShutdownService', () => {
  it('espera jobs ativos terminarem antes de fechar as filas', async () => {
    const queue = {
      getJobCounts: jest
        .fn()
        .mockResolvedValueOnce({ active: 1 })
        .mockResolvedValueOnce({ active: 0 }),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const moduleRef = {
      get: jest.fn().mockReturnValue(queue),
    };
    const service = new BullQueueShutdownService(moduleRef as never);

    const shutdown = service.onModuleDestroy();
    await new Promise<void>((resolve) => setTimeout(resolve, 550));
    await shutdown;

    expect(queue.getJobCounts).toHaveBeenCalledWith('active');
    expect(queue.close).toHaveBeenCalledTimes(1);
  });
});
