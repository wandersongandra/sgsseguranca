import { DelayedError } from 'bullmq';
import { TrackWorkerProcess, WorkerJobTracker } from './worker-job-tracker';

class DelayedWorker {
  @TrackWorkerProcess('pdf-generation')
  process(job: { id: string; name: string }): Promise<void> {
    expect(job.id).toBe('job-1');
    return Promise.reject(new DelayedError());
  }
}

describe('WorkerJobTracker', () => {
  it('removes a job when process ends with BullMQ DelayedError', async () => {
    const worker = new DelayedWorker();
    const tracker = new WorkerJobTracker();

    await expect(
      worker.process({ id: 'job-1', name: 'generate' }),
    ).rejects.toBeInstanceOf(DelayedError);

    expect(tracker.activeCount).toBe(0);
    await expect(tracker.waitForIdle(50)).resolves.toBe(true);
  });
});
