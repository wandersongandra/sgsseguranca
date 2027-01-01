import { BullQueueShutdownService } from './bull-queue-shutdown.service';

describe('BullQueueShutdownService', () => {
  it('fecha cada Queue uma única vez e mantém o shutdown idempotente', async () => {
    const queue = { close: jest.fn().mockResolvedValue(undefined) };
    const moduleRef = {
      get: jest.fn().mockReturnValue(queue),
    };
    const service = new BullQueueShutdownService(moduleRef as never);

    const firstShutdown = service.onModuleDestroy();
    const secondShutdown = service.beforeApplicationShutdown();
    expect(secondShutdown).toBe(firstShutdown);

    await firstShutdown;
    expect(queue.close).toHaveBeenCalledTimes(1);
  });
});
