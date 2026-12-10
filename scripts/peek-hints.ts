import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import {
  WATCHER_HINTS_QUEUE,
  type WatcherHint,
  type WatcherHintsJob,
} from '../src/jobs.js';

function shorten(value: string | null): string {
  if (!value) return '-';
  return value.length <= 18
    ? value
    : `${value.slice(0, 10)}…${value.slice(-6)}`;
}

function describeHint(hint: WatcherHint): string {
  const from = shorten(hint.fromIdentifier ?? hint.fromPubkey);
  const to = shorten(hint.toIdentifier ?? hint.toPubkey);
  const token = hint.tokenAddress ? ` token=${shorten(hint.tokenAddress)}` : '';
  return `  ${hint.type} ${hint.status} id=${shorten(hint.id)} ${from} -> ${to}${token}`;
}

async function main(): Promise<void> {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    console.error('REDIS_URL is not set');
    process.exit(1);
  }
  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  redis.on('error', () => {});
  const queue = new Queue<WatcherHintsJob>(WATCHER_HINTS_QUEUE, {
    connection: redis,
  });
  queue.on('error', () => {});

  try {
    const counts = await queue.getJobCounts(
      'waiting',
      'active',
      'delayed',
      'completed',
      'failed',
    );
    console.log(`queue "${WATCHER_HINTS_QUEUE}":`, counts);

    // getJobs only reads; it does not remove jobs.
    const jobs = await queue.getJobs(
      ['waiting', 'active', 'delayed', 'completed'],
      0,
      -1,
      true,
    );
    const hints = jobs.flatMap((job) => job.data.hints ?? []);
    console.log(`jobs: ${jobs.length}, hints total: ${hints.length}`);
    console.log('last 5 hints:');
    for (const hint of hints.slice(-5)) console.log(describeHint(hint));
  } finally {
    await queue.close();
    redis.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('peek failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
