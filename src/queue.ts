import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import {
  HINT_JOB_OPTIONS,
  WATCHER_HINTS_QUEUE,
  type WatcherHint,
  type WatcherHintsJob,
} from './jobs.js';
import { createRetryStage } from './retry-stage.js';

export type HintsQueue = {
  // Sends one batch as one job, or keeps it in memory and retries if Redis is down.
  send: (hints: WatcherHint[]) => Promise<void>;
  pendingCount: () => number;
  close: () => Promise<void>;
};

export type HintsQueueOptions = {
  redisUrl: string;
  redisRetryMs: number;
  onFatal: (error: Error) => void;
  retryEveryMs?: number;
  // For tests: replace the real Redis call.
  addJob?: (job: WatcherHintsJob) => Promise<void>;
};

export function createHintsQueue(options: HintsQueueOptions): HintsQueue {
  let redis: Redis | undefined;
  let queue: Queue<WatcherHintsJob> | undefined;

  let addJob = options.addJob;
  if (!addJob) {
    redis = new Redis(options.redisUrl, {
      maxRetriesPerRequest: null,
      enableOfflineQueue: false, // fail fast when Redis is down instead of waiting
    });
    redis.on('error', () => {}); // handled through failed add calls
    queue = new Queue<WatcherHintsJob>(WATCHER_HINTS_QUEUE, {
      connection: redis,
    });
    queue.on('error', () => {});
    const q = queue;
    addJob = async (job) => {
      await q.add('hints', job, HINT_JOB_OPTIONS);
    };
  }
  const sendJob = addJob;

  const stage = createRetryStage<WatcherHint[]>({
    name: 'Redis',
    run: (hints) => sendJob({ v: 1, hints }),
    giveUpMs: options.redisRetryMs,
    onFatal: options.onFatal,
    ...(options.retryEveryMs !== undefined && {
      retryEveryMs: options.retryEveryMs,
    }),
  });

  return {
    send(hints) {
      if (hints.length > 0) stage.push(hints);
      return Promise.resolve();
    },
    pendingCount: stage.pendingCount,
    async close() {
      await stage.close();
      if (queue) await queue.close();
      if (redis) redis.disconnect();
    },
  };
}
