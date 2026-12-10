import { toAddressVariants, type Network } from './address.js';
import type { AddressDb } from './db.js';
import type { WatcherHint } from './jobs.js';
import { createRetryStage } from './retry-stage.js';

function hintAddresses(hint: WatcherHint, network: Network) {
  return {
    from: toAddressVariants(hint.fromIdentifier, hint.fromPubkey, network),
    to: toAddressVariants(hint.toIdentifier, hint.toPubkey, network),
  };
}

// Keeps hints where the sender or the receiver is a Zappi main wallet or active pot.
// One DB query for the whole batch. Hints with no usable address are dropped.
export async function filterZappiHints(
  hints: WatcherHint[],
  db: AddressDb,
  network: Network,
): Promise<WatcherHint[]> {
  const sides = hints.map((hint) => hintAddresses(hint, network));
  const lookup = [...new Set(sides.flatMap((s) => [...s.from, ...s.to]))];
  const known = await db.findZappiAddresses(lookup);
  return hints.filter((_, i) => {
    const side = sides[i]!;
    return [...side.from, ...side.to].some((address) => known.has(address));
  });
}

export type MatchStageOptions = {
  db: AddressDb;
  network: Network;
  send: (hints: WatcherHint[]) => Promise<void>;
  dbRetryMs: number;
  onFatal: (error: Error) => void;
  onMatched?: (matched: number, total: number) => void;
  retryEveryMs?: number;
};

export type MatchStage = {
  // Takes a batch from the batcher. Batches are checked in order; if the DB is down they wait.
  push: (hints: WatcherHint[]) => Promise<void>;
  pendingCount: () => number;
  close: () => Promise<void>;
};

export function createMatchStage(options: MatchStageOptions): MatchStage {
  const stage = createRetryStage<WatcherHint[]>({
    name: 'Database',
    run: async (hints) => {
      const matched = await filterZappiHints(
        hints,
        options.db,
        options.network,
      );
      options.onMatched?.(matched.length, hints.length);
      if (matched.length > 0) await options.send(matched);
    },
    giveUpMs: options.dbRetryMs,
    onFatal: options.onFatal,
    ...(options.retryEveryMs !== undefined && {
      retryEveryMs: options.retryEveryMs,
    }),
  });

  return {
    push(hints) {
      if (hints.length > 0) stage.push(hints);
      return Promise.resolve();
    },
    pendingCount: stage.pendingCount,
    close: stage.close,
  };
}
