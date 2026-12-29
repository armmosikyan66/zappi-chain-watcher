import { canonicalKey, toAddressVariants, type Network } from './address.js';
import { collectIoIdentifiers, type NormalizedTx } from './feed-message.js';
import type { Direction, WatchedAddress } from './store.js';

export type TxMatch = {
  addressId: number;
  canonical: string;
  direction: Direction;
};

function matchKey(
  identifier: string | null,
  pubkey: string | null,
  network: Network,
): string | null {
  return canonicalKey(identifier, pubkey, network);
}

// Classify one normalized transaction against the watched set.
// direction is per watched address: incoming (receiver), outgoing (sender),
// internal (the same watched address is both sender and receiver).
// When watched A pays watched B, emit A outgoing and B incoming.
// Returns one entry per watched address involved ([] when unrelated).
export function matchTransaction(
  tx: NormalizedTx,
  watched: Map<string, WatchedAddress>,
  network: Network,
): TxMatch[] {
  const fromKey = matchKey(tx.fromIdentifier, tx.fromPubkey, network);
  const toKey = matchKey(tx.toIdentifier, tx.toPubkey, network);

  // token_io_details is undocumented; collect any Spark-looking identifiers
  // so multi-transfers still match watched addresses.
  const ioKeys = collectIoIdentifiers(tx.tokenIoDetails)
    .map((id) => matchKey(id, null, network))
    .filter((k): k is string => k !== null);

  const hits = new Map<number, TxMatch>();
  const add = (key: string | null, direction: Direction): void => {
    if (!key) return;
    const w = watched.get(key);
    if (!w) return;
    const prev = hits.get(w.id);
    if (prev && prev.direction !== direction) {
      prev.direction = 'internal';
    } else if (!prev) {
      hits.set(w.id, { addressId: w.id, canonical: w.canonical, direction });
    }
  };

  add(fromKey, 'outgoing');
  add(toKey, 'incoming');
  for (const key of ioKeys) add(key, 'incoming');

  return [...hits.values()];
}

// All live-feed type names are kept (user scope: all tx types). This helper
// exists for the UI to label rows; unknown future types pass through as-is.
export const KNOWN_TYPES = [
  'spark_to_spark',
  'token_transfer',
  'token_multi_transfer',
  'lightning_to_spark',
  'spark_to_lightning',
  'bitcoin_to_spark',
  'spark_to_bitcoin',
  'token_mint',
  'token_burn',
  'token_create',
] as const;

// Human label per type for the UI.
export function typeLabel(type: string): string {
  const labels: Record<string, string> = {
    spark_to_spark: 'Spark → Spark (sats)',
    token_transfer: 'Token transfer',
    token_multi_transfer: 'Token multi-transfer',
    lightning_to_spark: 'Lightning → Spark',
    spark_to_lightning: 'Spark → Lightning',
    bitcoin_to_spark: 'BTC deposit (L1 → Spark)',
    spark_to_bitcoin: 'BTC withdrawal (Spark → L1)',
    token_mint: 'Token mint',
    token_burn: 'Token burn',
    token_create: 'Token create',
  };
  return labels[type] ?? type;
}

export { toAddressVariants };
