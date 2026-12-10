import type { WatcherHint } from './jobs.js';

export type BatcherOptions = {
  batchMs: number;
  batchMax: number;
  onFlush: (hints: WatcherHint[]) => Promise<void>;
  dedupeLimit?: number;
};

export type Batcher = {
  add: (hint: WatcherHint) => void;
  flush: () => Promise<void>;
  stop: () => void;
};

// Remembers the last `limit` keys and skips repeats. Oldest keys are forgotten first.
export function createSeenKeys(limit: number) {
  const keys = new Set<string>();
  return {
    isNew(key: string): boolean {
      if (keys.has(key)) return false;
      keys.add(key);
      if (keys.size > limit) {
        const oldest = keys.values().next().value;
        if (oldest !== undefined) keys.delete(oldest);
      }
      return true;
    },
  };
}

// Dedupe by id + status, and flush a batch every batchMs or at batchMax hints.
export function createBatcher(options: BatcherOptions): Batcher {
  const seen = createSeenKeys(options.dedupeLimit ?? 10_000);
  let buffer: WatcherHint[] = [];

  const flush = (): Promise<void> => {
    if (buffer.length === 0) return Promise.resolve();
    const batch = buffer;
    buffer = [];
    return options.onFlush(batch);
  };

  const timer = setInterval(() => void flush(), options.batchMs);
  timer.unref();

  return {
    add(hint) {
      if (!seen.isNew(`${hint.id}:${hint.status}`)) return;
      buffer.push(hint);
      if (buffer.length >= options.batchMax) void flush();
    },
    flush,
    stop() {
      clearInterval(timer);
    },
  };
}
