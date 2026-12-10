import { jest } from '@jest/globals';
import { createBatcher } from '../src/batcher.js';
import type { WatcherHint } from '../src/jobs.js';

function hint(id: string, status = 'confirmed'): WatcherHint {
  return {
    id,
    type: 'spark_to_spark',
    status,
    fromPubkey: null,
    toPubkey: null,
    fromIdentifier: null,
    toIdentifier: null,
    tokenAddress: null,
  };
}

function setup() {
  const batches: WatcherHint[][] = [];
  const batcher = createBatcher({
    batchMs: 1000,
    batchMax: 100,
    onFlush: (hints) => {
      batches.push(hints);
      return Promise.resolve();
    },
  });
  return { batches, batcher };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('batcher', () => {
  it('skips the same id and status', () => {
    const { batches, batcher } = setup();
    batcher.add(hint('a'));
    batcher.add(hint('a'));
    batcher.add(hint('a'));
    jest.advanceTimersByTime(1000);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1);
  });

  it('lets a status change through', () => {
    const { batches, batcher } = setup();
    batcher.add(hint('a', 'pending'));
    batcher.add(hint('a', 'confirmed'));
    jest.advanceTimersByTime(1000);
    expect(batches[0]?.map((h) => h.status)).toEqual(['pending', 'confirmed']);
  });

  it('flushes by time after 1 s', () => {
    const { batches, batcher } = setup();
    batcher.add(hint('a'));
    jest.advanceTimersByTime(999);
    expect(batches).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(batches).toHaveLength(1);
  });

  it('flushes by size at 100 items', () => {
    const { batches, batcher } = setup();
    for (let i = 0; i < 99; i++) batcher.add(hint('id-' + i));
    expect(batches).toHaveLength(0);
    batcher.add(hint('id-99'));
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(100);
  });

  it('never flushes an empty batch', async () => {
    const { batches, batcher } = setup();
    jest.advanceTimersByTime(5000);
    await batcher.flush();
    expect(batches).toHaveLength(0);
  });

  it('flush() sends what is buffered (shutdown)', async () => {
    const { batches, batcher } = setup();
    batcher.add(hint('a'));
    await batcher.flush();
    expect(batches).toHaveLength(1);
  });
});
