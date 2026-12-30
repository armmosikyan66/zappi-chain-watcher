import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalKey } from '../src/address.js';
import { registerAddress } from '../src/addresses.js';
import { backfillAddress } from '../src/backfill.js';
import type { NormalizedTx } from '../src/feed-message.js';
import { handleLiveTransaction } from '../src/live.js';
import { createStore, type Store, type TxInsert } from '../src/store.js';

const A_SPARK = 'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn';
const FROM_SPARK = 'spark1pgss9x7djspfv7s4c5q2k8l0m3n6p9r2t5v8w1y4a7c0e3g6j9l2n5q8';

function tmpStore() {
  const dir = mkdtempSync(join(tmpdir(), 'watcher-live-'));
  return createStore(join(dir, 'test.db'));
}

function restTx(over: Partial<TxInsert> & { addressId: number }): TxInsert {
  return {
    id: 'tx-race',
    status: 'confirmed',
    direction: 'incoming',
    type: 'spark_to_spark',
    amountSats: '1000',
    tokenAddress: null,
    tokenAmount: null,
    tokenDecimals: null,
    valueUsd: null,
    fromIdentifier: FROM_SPARK,
    toIdentifier: A_SPARK,
    bitcoinTxid: null,
    txTime: '2026-12-30T12:00:00Z',
    source: 'rest',
    ...over,
  };
}

function liveTx(over: Partial<NormalizedTx> = {}): NormalizedTx {
  return {
    id: 'tx-race',
    network: 'MAINNET',
    type: 'spark_to_spark',
    status: 'confirmed',
    amountSats: '1000',
    tokenAmount: null,
    tokenAddress: null,
    fromIdentifier: FROM_SPARK,
    fromPubkey: null,
    toIdentifier: A_SPARK,
    toPubkey: null,
    bitcoinTxid: null,
    isPrivate: false,
    tokenIoDetails: null,
    updatedAt: '2026-12-30T12:00:01Z',
    processedAt: '2026-12-30T12:00:02Z',
    ...over,
  };
}

function watch(store: Store) {
  const canonical = canonicalKey(A_SPARK, null, 'MAINNET')!;
  return store.addWatched({
    canonical,
    address: A_SPARK,
    display: A_SPARK,
    label: null,
  });
}

function sight(store: Store, tx: NormalizedTx) {
  return handleLiveTransaction({
    store,
    tx,
    watchedMap: store.watchedMap(),
    listenSet: store.listEnabledListen(),
    network: 'MAINNET',
  });
}

describe('live after REST', () => {
  it('keeps REST-only history silent', () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const w = watch(store);
      store.insertTx(restTx({ addressId: w.id, id: 'hist-1' }));
      store.insertTx(restTx({ addressId: w.id, id: 'hist-2', status: 'sent' }));
      expect(store.listOutbox()).toHaveLength(0);
      expect(store.getTx('hist-1', 'confirmed', w.id)?.source).toBe('rest');
    } finally {
      store.close();
    }
  });

  it('enqueues once when live sees the same pair REST already stored', () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const w = watch(store);
      expect(store.insertTx(restTx({ addressId: w.id }))).toBe(true);
      expect(store.listOutbox()).toHaveLength(0);

      sight(store, liveTx());
      const first = store.listOutbox();
      expect(first).toHaveLength(1);
      expect(first[0]!.txId).toBe('tx-race');
      expect(first[0]!.status).toBe('confirmed');
      expect(first[0]!.address).toBe(A_SPARK);
      expect(store.getTx('tx-race', 'confirmed', w.id)?.source).toBe('live');

      sight(store, liveTx());
      expect(store.listOutbox()).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('covers the first-register race: watch, REST backfill, then live', async () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const fetchFn = (async () =>
        new Response(
          JSON.stringify({
            meta: { totalItems: 2 },
            data: [
              {
                id: 'tx-race',
                type: 'spark_transfer',
                direction: 'incoming',
                status: 'confirmed',
                counterparty: { identifier: FROM_SPARK },
                amountSats: 1000,
                createdAt: '2026-12-30T12:00:00Z',
              },
              {
                id: 'hist-old',
                type: 'spark_transfer',
                direction: 'incoming',
                status: 'confirmed',
                counterparty: { identifier: FROM_SPARK },
                amountSats: 50,
                createdAt: '2026-12-01T00:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch;

      const registered = await registerAddress({
        store,
        network: 'MAINNET',
        address: A_SPARK,
        label: 'main:1',
        backfill: (addressId, display) =>
          backfillAddress(store, addressId, display, {
            apiUrl: 'https://api.sparkscan.io',
            network: 'MAINNET',
            pageSize: 100,
            maxPages: 1,
            delayMs: 0,
            fetchFn,
          }),
      });
      expect(registered.ok).toBe(true);
      if (!registered.ok) return;
      expect(registered.backfill.inserted).toBe(2);
      expect(store.listOutbox()).toHaveLength(0);
      expect(store.getTx('tx-race', 'confirmed', registered.watched.id)?.source).toBe(
        'rest',
      );

      sight(store, liveTx());
      expect(store.listOutbox()).toHaveLength(1);
      expect(store.listOutbox()[0]!.txId).toBe('tx-race');
      expect(store.getTx('hist-old', 'confirmed', registered.watched.id)?.source).toBe(
        'rest',
      );
      expect(store.listOutbox().some((row) => row.txId === 'hist-old')).toBe(false);

      sight(store, liveTx());
      expect(store.listOutbox()).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('still notifies a later status even after REST stored the earlier one', () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const w = watch(store);
      store.insertTx(restTx({ addressId: w.id, status: 'sent' }));
      sight(store, liveTx({ status: 'confirmed' }));
      const rows = store.listOutbox();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.status).toBe('confirmed');
    } finally {
      store.close();
    }
  });

  it('notifies when live sees a transfer REST skipped for missing status', async () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const w = watch(store);
      const fetchFn = (async () =>
        new Response(
          JSON.stringify({
            meta: { totalItems: 1 },
            data: [
              {
                id: 'tx-race',
                type: 'spark_transfer',
                direction: 'incoming',
                counterparty: { identifier: FROM_SPARK },
                amountSats: 1000,
                createdAt: '2026-12-30T12:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch;

      const result = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io',
        network: 'MAINNET',
        pageSize: 100,
        maxPages: 1,
        delayMs: 0,
        fetchFn,
      });
      expect(result.inserted).toBe(0);
      expect(store.getTx('tx-race', 'confirmed', w.id)).toBeNull();
      expect(store.listOutbox()).toHaveLength(0);

      sight(store, liveTx());
      const rows = store.listOutbox();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.txId).toBe('tx-race');
      expect(rows[0]!.status).toBe('confirmed');
      expect(store.getTx('tx-race', 'confirmed', w.id)?.source).toBe('live');
    } finally {
      store.close();
    }
  });
});

describe('private live sightings', () => {
  it('stores a private live row and leaves the outbox empty', () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const w = watch(store);
      sight(store, liveTx({ id: 'tx-private', isPrivate: true }));
      const stored = store.getTx('tx-private', 'confirmed', w.id);
      expect(stored?.source).toBe('live');
      expect(stored?.isPrivate).toBe(true);
      expect(store.listOutbox()).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it('still webhooks a non-private live sighting', () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const w = watch(store);
      sight(store, liveTx({ id: 'tx-public', isPrivate: false }));
      const stored = store.getTx('tx-public', 'confirmed', w.id);
      expect(stored?.source).toBe('live');
      expect(stored?.isPrivate).toBe(false);
      const outbox = store.listOutbox();
      expect(outbox).toHaveLength(1);
      expect(outbox[0]!.txId).toBe('tx-public');
      expect(outbox[0]!.status).toBe('confirmed');
      expect(outbox[0]!.address).toBe(A_SPARK);
    } finally {
      store.close();
    }
  });

  it('does not webhook a private live sighting of a REST-stored pair', () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const w = watch(store);
      expect(store.insertTx(restTx({ addressId: w.id, id: 'tx-private-rest' }))).toBe(
        true,
      );
      sight(store, liveTx({ id: 'tx-private-rest', isPrivate: true }));
      const stored = store.getTx('tx-private-rest', 'confirmed', w.id);
      expect(stored?.source).toBe('live');
      expect(stored?.isPrivate).toBe(true);
      expect(store.listOutbox()).toHaveLength(0);
    } finally {
      store.close();
    }
  });
});
