import { Injectable } from '@nestjs/common';

export type WorkerJobInfo = {
  queue: string;
  jobId?: string;
  jobName?: string;
};

type ActiveWorkerJob = WorkerJobInfo & { token: number };

const activeJobs = new Map<number, ActiveWorkerJob>();
let nextToken = 0;

const getJobInfo = (job: unknown): Pick<WorkerJobInfo, 'jobId' | 'jobName'> => {
  if (typeof job !== 'object' || job === null) {
    return {};
  }

  const candidate = job as { id?: unknown; name?: unknown };
  return {
    ...(typeof candidate.id === 'string' ? { jobId: candidate.id } : {}),
    ...(typeof candidate.name === 'string' ? { jobName: candidate.name } : {}),
  };
};

export function trackWorkerProcess<T>(
  queue: string,
  job: unknown,
  process: () => Promise<T> | T,
): Promise<T> {
  const token = ++nextToken;
  activeJobs.set(token, { token, queue, ...getJobInfo(job) });

  return Promise.resolve()
    .then(process)
    .finally(() => {
      activeJobs.delete(token);
    });
}

export function TrackWorkerProcess(queue: string): MethodDecorator {
  return (
    _target: object,
    _propertyName: string | symbol,
    descriptor: PropertyDescriptor,
  ) => {
    const originalMethod = descriptor.value as (...args: unknown[]) => unknown;

    descriptor.value = function (this: unknown, ...args: unknown[]) {
      return trackWorkerProcess(queue, args[0], () => {
        const result: unknown = Reflect.apply(originalMethod, this, args);
        return result;
      });
    };

    return descriptor;
  };
}

@Injectable()
export class WorkerJobTracker {
  get activeCount(): number {
    return activeJobs.size;
  }

  getActiveJobs(): WorkerJobInfo[] {
    return [...activeJobs.values()].map(({ token: _token, ...job }) => job);
  }

  async waitForIdle(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;

    while (activeJobs.size > 0 && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, Math.min(100, Math.max(10, deadline - Date.now())));
      });
    }

    return activeJobs.size === 0;
  }
}
