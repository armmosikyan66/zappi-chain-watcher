import type { Network } from './address.js';
import type { NormalizedTx } from './feed-message.js';
import { matchesListenSet, type ListenRow } from './listen.js';
import { matchTransaction } from './matcher.js';
import type { Store, WatchedAddress } from './store.js';
import { buildLiveTransactionPayload, enqueueLiveDeliveries } from './webhooks.js';

export type LiveHandleResult = {
  newFor: string[];
};

// Store a live sighting and enqueue the signed webhook when this is the first
// live notify for (id, status, address). REST backfill never calls this, so
// historical REST rows stay silent. A live sighting of a pair REST already
// stored still enqueues once, then marks the row live. Private live rows are
// stored with is_private and never enqueued; Nest catch-up remains the backstop.
export function handleLiveTransaction(opts: {
  store: Store;
  tx: NormalizedTx;
  watchedMap: Map<string, WatchedAddress>;
  listenSet: ListenRow[];
  network: Network;
}): LiveHandleResult {
  const { store, tx, watchedMap, listenSet, network } = opts;
  if (!matchesListenSet(tx.type, tx.tokenAddress, listenSet)) return { newFor: [] };
  const matches = matchTransaction(tx, watchedMap, network);
  if (matches.length === 0) return { newFor: [] };

  const newFor: string[] = [];
  for (const match of matches) {
    const inserted = store.insertTx({
      id: tx.id,
      status: tx.status,
      addressId: match.addressId,
      direction: match.direction,
      type: tx.type,
      amountSats: tx.amountSats,
      tokenAddress: tx.tokenAddress,
      tokenAmount: tx.tokenAmount,
      tokenDecimals: tx.tokenAddress
        ? (store.getToken(tx.tokenAddress)?.decimals ?? null)
        : null,
      valueUsd: null,
      fromIdentifier: tx.fromIdentifier,
      toIdentifier: tx.toIdentifier,
      bitcoinTxid: tx.bitcoinTxid,
      txTime: tx.updatedAt ?? tx.processedAt,
      source: 'live',
      isPrivate: tx.isPrivate,
    });
    const watched = store.getWatched(match.canonical);
    if (!watched) continue;
    if (inserted) newFor.push(watched.display);

    let shouldNotify = inserted;
    let restRow = false;
    if (!inserted) {
      const existing = store.getTx(tx.id, tx.status, match.addressId);
      // REST won the first-register race: same (id, status, address) is stored
      // with source=rest. Enqueue the live payload once, then mark the row live.
      if (existing?.source === 'rest') {
        shouldNotify = true;
        restRow = true;
      }
    }
    // Private live sightings stay in SQLite and do not enqueue a webhook.
    if (tx.isPrivate) shouldNotify = false;
    if (shouldNotify && store.listWebhooks().length > 0) {
      enqueueLiveDeliveries(
        store,
        buildLiveTransactionPayload({
          network,
          address: watched.display,
          direction: match.direction,
          tx,
        }),
        {
          txId: tx.id,
          status: tx.status,
          address: watched.display,
        },
      );
    }
    if (restRow) store.markTxLive(tx.id, tx.status, match.addressId);
    if (tx.isPrivate) store.markTxPrivate(tx.id, tx.status, match.addressId);
  }
  return { newFor };
}
