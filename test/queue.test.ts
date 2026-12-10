import { jest } from '@jest/globals';
import { createHintsQueue } from '../src/queue.js';
import type { WatcherHint, WatcherHintsJob } from '../src/jobs.js';

const hint = (id: string): WatcherHint => ({
  id,
  type: 'spark_to_spark',
  status: 'confirmed',
  fromPubkey: null,
  toPubkey: null,
  fromIdentifier: null,
  toIdentifier: null,
  tokenAddress: null,
});

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('hints queue', () => {
  it('holds batches while Redis is down and sends them in order when it is back', async () => {
    let up = false;
    const sent: string[] = [];
    const fatal = jest.fn();
    const q = createHintsQueue({
      redisUrl: 'redis://unused',
      redisRetryMs: 30000,
      onFatal: fatal,
      addJob: (job: WatcherHintsJob) => {
        if (!up) return Promise.reject(new Error('down'));
        sent.push(job.hints[0]!.id);
        return Promise.resolve();
      },
    });

    await q.send([hint('a')]);
    await q.send([hint('b')]);
    await jest.advanceTimersByTimeAsync(10000);
    expect(sent).toEqual([]);
    expect(q.pendingCount()).toBe(2);

    up = true;
    await jest.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual(['a', 'b']);
    expect(q.pendingCount()).toBe(0);
    expect(fatal).not.toHaveBeenCalled();
  });

  it('gives up after redisRetryMs', async () => {
    const fatal = jest.fn();
    const q = createHintsQueue({
      redisUrl: 'redis://unused',
      redisRetryMs: 30000,
      onFatal: fatal,
      addJob: () => Promise.reject(new Error('down')),
    });
    await q.send([hint('a')]);

    await jest.advanceTimersByTimeAsync(29000);
    expect(fatal).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(2000);
    expect(fatal).toHaveBeenCalledTimes(1);
  });

  it('sends job data { v: 1, hints }', async () => {
    const jobs: WatcherHintsJob[] = [];
    const q = createHintsQueue({
      redisUrl: 'redis://unused',
      redisRetryMs: 30000,
      onFatal: jest.fn(),
      addJob: (job) => {
        jobs.push(job);
        return Promise.resolve();
      },
    });
    await q.send([hint('a')]);
    await jest.advanceTimersByTimeAsync(0);
    expect(jobs).toEqual([{ v: 1, hints: [hint('a')] }]);
  });
});
