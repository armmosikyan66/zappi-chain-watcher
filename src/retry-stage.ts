export type RetryStageOptions<T> = {
  name: string; // used in the fatal message, e.g. "Redis"
  run: (item: T) => Promise<void>;
  giveUpMs: number;
  onFatal: (error: Error) => void;
  retryEveryMs?: number;
};

export type RetryStage<T> = {
  push: (item: T) => void;
  pendingCount: () => number;
  close: () => Promise<void>;
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// Runs items one by one, in order. If run() throws, the item stays in memory and is retried.
// If it keeps failing for giveUpMs, onFatal is called once and the stage stops.
export function createRetryStage<T>(
  options: RetryStageOptions<T>,
): RetryStage<T> {
  const retryEveryMs = options.retryEveryMs ?? 1000;
  const pending: T[] = [];
  let failingSince: number | null = null;
  let draining: Promise<void> | null = null;
  let closed = false;
  let fatalSent = false;

  function markFailed(error: unknown): void {
    if (failingSince === null) failingSince = Date.now();
    if (Date.now() - failingSince >= options.giveUpMs && !fatalSent) {
      fatalSent = true;
      options.onFatal(
        new Error(
          `${options.name} unreachable for ${options.giveUpMs} ms: ${String(error)}`,
        ),
      );
    }
  }

  async function runPending(): Promise<void> {
    while (pending.length > 0 && !closed && !fatalSent) {
      try {
        await options.run(pending[0]!);
        pending.shift();
        failingSince = null;
      } catch (error) {
        markFailed(error);
        if (fatalSent) break;
        await sleep(retryEveryMs);
      }
    }
  }

  function drain(): void {
    draining ??= runPending().finally(() => {
      draining = null;
      // An item may have arrived after the loop ended; pick it up.
      if (pending.length > 0 && !closed && !fatalSent) drain();
    });
  }

  return {
    push(item) {
      pending.push(item);
      drain();
    },
    pendingCount: () => pending.length,
    async close() {
      // Give pending items a few seconds to get through, then stop.
      const deadline = Date.now() + 3000;
      while (pending.length > 0 && !fatalSent && Date.now() < deadline) {
        await sleep(100);
      }
      closed = true;
      if (draining) await draining;
    },
  };
}
