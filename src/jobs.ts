// Job contract shared with Nest. Copy this file as-is into zappi-nest.
// The BullMQ queue that sends these jobs lives in queue.ts.

export const WATCHER_HINTS_QUEUE = 'watcher-hints';

export type WatcherHint = {
  id: string; // transfer id (UUID) or token tx hash
  type: 'spark_to_spark' | 'token_transfer' | 'token_multi_transfer';
  status: string; // as seen; Nest re-reads Spark for the truth
  fromPubkey: string | null;
  toPubkey: string | null;
  fromIdentifier: string | null; // sp1...
  toIdentifier: string | null; // sp1...
  tokenAddress: string | null;
};

export type WatcherHintsJob = { v: 1; hints: WatcherHint[] };

export const HINT_JOB_OPTIONS = {
  removeOnComplete: true,
  removeOnFail: { age: 86400 },
  attempts: 5,
  backoff: { type: 'exponential', delay: 1000 },
} as const;
