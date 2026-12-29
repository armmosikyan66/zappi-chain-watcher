import { loadConfig, type Config } from './config.js';
import { createStore, type Store, type StoredTx } from './store.js';
import { matchesListenSet, type ListenEntry, type ListenRow } from './listen.js';
import { type Network } from './address.js';
import { registerAddress, unregisterAddress } from './addresses.js';
import { startFirehose, type Firehose } from './firehose.js';
import { normalizeFeedMessage, type NormalizedTx } from './feed-message.js';
import { matchTransaction } from './matcher.js';
import { backfillAddress, cacheTokenMetadata } from './backfill.js';
import { buildApp, startServer } from './server.js';
import {
  buildLiveTransactionPayload,
  enqueueLiveDeliveries,
  startOutboxWorker,
  type WebhookPayload,
} from './webhooks.js';
import type { Server } from 'node:http';

const debug = (config: Config) => config.debug;

function shorten(value: string | null): string {
  if (!value) return '-';
  return value.length <= 18 ? value : `${value.slice(0, 10)}…${value.slice(-6)}`;
}

function describeTx(tx: NormalizedTx, addresses: string[]): string {
  const time = new Date().toISOString().slice(11, 19);
  const from = shorten(tx.fromIdentifier ?? tx.fromPubkey);
  const to = shorten(tx.toIdentifier ?? tx.toPubkey);
  const amount = tx.amountSats ? `${tx.amountSats} sat` : tx.tokenAmount ? `token` : '';
  return `${time} ${tx.type} ${tx.status} ${amount} ${from} -> ${to} [${addresses.join(', ')}]`;
}

// Enrich stored rows with cached token ticker so the UI can format amounts.
function enrich(rows: StoredTx[], store: Store): Array<Record<string, unknown>> {
  return rows.map((r) => {
    const meta = r.tokenAddress ? store.getToken(r.tokenAddress) : null;
    return {
      ...r,
      tokenTicker: meta?.ticker ?? null,
      tokenName: meta?.name ?? null,
    };
  });
}

function main(): void {
  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }

  const network: Network = config.network;
  const store = createStore(config.dbPath, { usdbTokenId: config.usdbTokenId });
  let watchedMap = store.watchedMap();
  const reloadWatched = (): void => {
    watchedMap = store.watchedMap();
  };
  // In-memory listen set. Reloaded on every listen write so a type can be
  // added or removed without restart. Live rows are matched against this set.
  let listenSet: ListenRow[] = store.listEnabledListen();
  const reloadListen = (): void => {
    listenSet = store.listEnabledListen();
  };

  let stopping = false;
  const outboxWorker = startOutboxWorker({
    store,
    timeoutMs: config.webhookTimeoutMs,
  });

  // ---- live feed pipeline ----
  const onLiveTransaction = (tx: NormalizedTx): void => {
    if (!matchesListenSet(tx.type, tx.tokenAddress, listenSet)) return;
    const matches = matchTransaction(tx, watchedMap, network);
    if (matches.length === 0) return;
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
      });
      const watched = store.getWatched(match.canonical);
      if (!watched) continue;
      if (inserted) newFor.push(watched.display);
      // Notify only on first sight of an id:status pair for that address.
      // REST backfill never reaches this path, so source=rest stays silent.
      if (inserted && store.listWebhooks().length > 0) {
        const payload: WebhookPayload = buildLiveTransactionPayload({
          network: config.network,
          address: watched.display,
          direction: match.direction,
          tx,
        });
        enqueueLiveDeliveries(store, payload, {
          txId: tx.id,
          status: tx.status,
          address: watched.display,
        });
      }
    }
    if (debug(config) && newFor.length > 0) console.log(describeTx(tx, newFor));
  };

  const firehose: Firehose = startFirehose({
    url: config.wsUrl,
    network: config.network,
    silenceMs: config.silenceMs,
    onSilent: (error) => console.error(`feed silent, reconnecting (${error.message})`),
    onError: (error) => {
      if (debug(config)) console.error('feed error:', error);
    },
    onMessage: (message) => {
      const tx = normalizeFeedMessage(message);
      if (!tx) return;
      onLiveTransaction(tx);
    },
  });

  // ---- app-level operations used by the API ----
  const addAddress = async (
    address: string,
    label: string | null,
  ) => {
    const result = await registerAddress({
      store,
      network,
      address,
      label,
      backfill: (addressId, display) =>
        backfillAddress(store, addressId, display, {
          apiUrl: config.apiUrl,
          network,
          pageSize: config.backfillPageSize,
          maxPages: config.backfillMaxPages,
          delayMs: config.backfillDelayMs,
        }),
      afterBackfill: async (addressId) => {
        // Cache token metadata for backfilled token transfers so amounts render nicely.
        const tokenAddresses = new Set(
          store
            .listTransactions({ addressId, limit: 500, offset: 0 })
            .map((r) => r.tokenAddress)
            .filter((t): t is string => Boolean(t)),
        );
        for (const tokenAddress of tokenAddresses) {
          if (store.getToken(tokenAddress)) continue;
          await cacheTokenMetadata(store, tokenAddress, config.apiUrl, network);
          const meta = store.getToken(tokenAddress);
          if (meta?.decimals !== null && meta?.decimals !== undefined) {
            store.applyTokenDecimals(tokenAddress, meta.decimals);
          }
        }
      },
    });
    if (result.ok) {
      reloadWatched();
      if (debug(config)) {
        console.log(
          `watching ${result.watched.display} (id=${result.watched.id}); backfilled ${result.backfill.inserted} txs`,
        );
      }
    }
    return result;
  };

  const removeAddress = (address: string): boolean => {
    const removed = unregisterAddress(store, network, address);
    if (removed) reloadWatched();
    return removed;
  };

  const listAddresses = () =>
    store.listWatched().map((w) => ({
      id: w.id,
      address: w.address,
      display: w.display,
      label: w.label,
      createdAt: w.createdAt,
      txCount: store.countTransactions(w.id),
      lastTxAt: store.lastTxAt(w.id),
    }));

  const listTransactions = (f: {
    addressId?: number;
    direction?: 'incoming' | 'outgoing' | 'internal';
    type?: string;
    limit: number;
    offset: number;
  }) => enrich(store.listTransactions(f), store);

  const sendTestWebhook = async (webhookId: number): Promise<boolean> => {
    const webhook = store.listWebhooks().find((w) => w.id === webhookId);
    if (!webhook) return false;
    const { deliverWebhook } = await import('./webhooks.js');
    const payload: WebhookPayload = {
      v: 1,
      kind: 'test',
      network: config.network,
      address: 'spark1test…',
      direction: 'incoming',
      transaction: {
        id: 'test-00000000-0000-0000-0000-000000000000',
        type: 'spark_to_spark',
        status: 'sent',
        amountSats: '10000',
        tokenAddress: null,
        tokenAmount: null,
        from: 'sp1test…',
        to: 'spark1test…',
        bitcoinTxid: null,
        updatedAt: new Date().toISOString(),
        processedAt: new Date().toISOString(),
      },
      deliveredAt: new Date().toISOString(),
    };
    return deliverWebhook(webhook, payload, {
      store,
      timeoutMs: config.webhookTimeoutMs,
      attempts: 1,
    });
  };

  const app = buildApp({
    store,
    network: config.network,
    apiKey: config.apiKey,
    feed: firehose,
    silenceMs: config.silenceMs,
    addAddress,
    removeAddress,
    listAddresses,
    listTransactions,
    addWebhook: (url, secret) => store.addWebhook(url, secret),
    removeWebhook: (id) => store.removeWebhook(id),
    listWebhooks: () => store.listWebhooks(),
    sendTestWebhook,
    listListen: () => listenSet,
    replaceListen: (entries: ListenEntry[]) => {
      const rows = store.replaceListen(entries);
      reloadListen();
      return rows;
    },
    enableListen: (entry: ListenEntry) => {
      const row = store.enableListen(entry);
      reloadListen();
      return row;
    },
    disableListen: (f: { type: string; tokenAddress: string | null }) => {
      const changed = store.disableListen(f);
      if (changed > 0) reloadListen();
      return changed;
    },
  });
  const server: Server = startServer(app, config.port);

  console.log(
    `spark-address-watcher on :${config.port} — feed /transaction/network/${config.network}, db ${config.dbPath}`,
  );

  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    firehose.stop();
    outboxWorker.stop();
    server.close();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
