import { normalizeAddress, type Network } from './address.js';
import type { BackfillResult } from './backfill.js';
import type { Store, WatchedAddress } from './store.js';

export type RegisterResult =
  | {
      ok: true;
      watched: {
        id: number;
        address: string;
        display: string;
        label: string | null;
      };
      backfill: BackfillResult;
    }
  | { ok: false; error: string };

const SKIPPED_BACKFILL: BackfillResult = { fetched: 0, inserted: 0, pages: 0 };

function publicWatched(w: WatchedAddress) {
  return {
    id: w.id,
    address: w.address,
    display: w.display,
    label: w.label,
  };
}

// First register may REST-backfill. A second POST for the same canonical
// address (sp1 or spark1) updates the label and skips backfill.
export async function registerAddress(opts: {
  store: Store;
  network: Network;
  address: string;
  label: string | null;
  backfill: (addressId: number, display: string) => Promise<BackfillResult>;
  afterBackfill?: (addressId: number) => Promise<void>;
}): Promise<RegisterResult> {
  const normalized = normalizeAddress(opts.address, opts.network);
  if (!normalized) {
    return { ok: false, error: 'not a valid Spark address for this network' };
  }

  const existing = opts.store.getWatched(normalized.canonical);
  const watched = opts.store.addWatched({
    canonical: normalized.canonical,
    address: opts.address,
    display: normalized.spark1,
    label: opts.label,
  });

  if (existing) {
    return {
      ok: true,
      watched: publicWatched(watched),
      backfill: SKIPPED_BACKFILL,
    };
  }

  const backfill = await opts.backfill(watched.id, normalized.spark1);
  if (opts.afterBackfill) await opts.afterBackfill(watched.id);
  return {
    ok: true,
    watched: publicWatched(watched),
    backfill,
  };
}

// Unwatch by canonical key so DELETE accepts either sp1 or spark1.
export function unregisterAddress(
  store: Store,
  network: Network,
  address: string,
): boolean {
  const normalized = normalizeAddress(address, network);
  if (normalized) {
    const watched = store.getWatched(normalized.canonical);
    if (watched) return store.removeWatched(watched.id);
  }
  return store.removeWatchedByAddress(address);
}
