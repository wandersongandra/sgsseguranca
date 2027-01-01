import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { Job, Queue, Worker } from 'bullmq';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

describeE2E('Redis/BullMQ idle connection', () => {
  it('processa um job adicionado depois de ocioso além do timeout comum', async () => {
    const timeoutMs = Math.max(
      Number(process.env.REDIS_COMMAND_TIMEOUT_MS || 3000),
      100,
    );
    const queueName = `redis-idle-${randomUUID()}`;
    const connection = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: null,
      // BullMQ must not inherit the timeout used by ordinary Redis clients.
      commandTimeout: undefined,
    });
    const queue = new Queue(queueName, { connection });
    const worker = new Worker(
      queueName,
      (job: Job<{ marker: string }>) => job.data.marker,
      { connection },
    );

    try {
      await Promise.all([queue.waitUntilReady(), worker.waitUntilReady()]);

      const completed = new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('BullMQ job did not complete after idle')),
          Math.max(timeoutMs * 3, 10_000),
        );
        worker.once('completed', (job, returnvalue) => {
          if (job.name !== 'idle-after-timeout') return;
          clearTimeout(timer);
          resolve(returnvalue);
        });
      });

      await wait(timeoutMs + 250);
      await queue.add('idle-after-timeout', { marker: 'processed' });

      await expect(completed).resolves.toBe('processed');
    } finally {
      await worker.close();
      await queue.obliterate({ force: true }).catch(() => undefined);
      await queue.close();
      await connection.quit().catch(() => connection.disconnect());
    }
  }, 30_000);
});
