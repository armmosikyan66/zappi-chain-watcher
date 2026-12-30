import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backfillAddress } from '../src/backfill.js';
import { createStore } from '../src/store.js';
import { canonicalKey } from '../src/address.js';
import { MAINNET_USDB_TOKEN_IDENTIFIER } from '../src/listen.js';

const A_SPARK = 'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn';

function restTx(over: Record<string, unknown>) {
  return {
    id: over.id as string,
    type: 'spark_transfer',
    direction: 'incoming',
    status: 'confirmed',
    counterparty: { type: 'spark', identifier: 'sp1counterparty' },
    amountSats: 720, // REST returns numbers, not strings
    valueUsd: 0.34,
    createdAt: '2025-09-18T04:39:57.746Z',
    updatedAt: '2025-09-18T04:42:16.599Z',
    ...over,
  };
}

function mockFetch(pages: Array<{ meta: { totalItems: number }; data: unknown[] }>, urls: string[] = []) {
  return (async (url: string) => {
    urls.push(url);
    const idx = urls.length - 1;
    if (idx >= pages.length) {
      return new Response(JSON.stringify({ meta: { totalItems: 0 }, data: [] }), { status: 200 });
    }
    return new Response(JSON.stringify(pages[idx]), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('backfillAddress', () => {
  it('paginates, inserts rest txs and maps REST type names to live names', async () => {
    const store = createStore(join(mkdtempSync(join(tmpdir(), 'bf-')), 't.db'));
    const urls: string[] = [];
    try {
      const canonical = canonicalKey(A_SPARK, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SPARK, display: A_SPARK, label: null });

      const page1 = {
        meta: { totalItems: 4 },
        data: [
          restTx({ id: 'r1', type: 'spark_transfer', direction: 'outgoing' }),
          restTx({ id: 'r2', type: 'lightning_payment', direction: 'incoming' }),
          restTx({ id: 'r3', type: 'lightning_payment', direction: 'outgoing' }),
        ],
      };
      const page2 = {
        meta: { totalItems: 4 },
        data: [
          restTx({
            id: 'r4',
            type: 'token_transfer',
            tokenAmount: '5000000',
            tokenMetadata: {
              tokenIdentifier: 'tok1',
              tokenAddress: 'btkn1usdb',
              ticker: 'USDB',
              name: 'USD Bilayer',
              decimals: 6,
            },
          }),
        ],
      };

      const result = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io',
        network: 'MAINNET',
        pageSize: 3,
        maxPages: 5,
        delayMs: 0,
        fetchFn: mockFetch([page1, page2], urls),
      });

      expect(result.fetched).toBe(4);
      expect(result.inserted).toBe(1);
      expect(result.pages).toBe(2);
      expect(urls[0]).toContain('/v1/address/spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn/transactions?network=MAINNET&limit=3&offset=0');
      expect(urls[1]).toContain('offset=3');

      const rows = store.listTransactions({ addressId: w.id, limit: 10, offset: 0 });
      expect(rows).toHaveLength(1);
      const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
      expect(byId['r1']?.type).toBe('spark_to_spark');
      expect(byId['r1']?.direction).toBe('outgoing');
      // Outgoing: watched address is the sender, counterparty the receiver.
      expect(byId['r1']?.fromIdentifier).toBe(A_SPARK);
      expect(byId['r1']?.toIdentifier).toBe('sp1counterparty');
      expect(byId['r2']).toBeUndefined();
      expect(byId['r3']).toBeUndefined();
      expect(byId['r4']).toBeUndefined();
      expect(byId['r1']?.valueUsd).toBeCloseTo(0.34);
    } finally {
      store.close();
    }
  });

  it('keeps USDB token rows and drops Lightning while those types are off', async () => {
    const store = createStore(join(mkdtempSync(join(tmpdir(), 'bf-scope-')), 't.db'));
    try {
      const canonical = canonicalKey(A_SPARK, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SPARK, display: A_SPARK, label: null });
      const page = {
        meta: { totalItems: 4 },
        data: [
          restTx({ id: 'btc', type: 'spark_transfer' }),
          restTx({ id: 'ln', type: 'lightning_payment', direction: 'incoming' }),
          restTx({
            id: 'usdb',
            type: 'token_transfer',
            tokenAmount: '5000000',
            tokenMetadata: {
              tokenIdentifier: 'tok1',
              tokenAddress: MAINNET_USDB_TOKEN_IDENTIFIER,
              ticker: 'USDB',
              name: 'USD Bilayer',
              decimals: 6,
            },
          }),
          restTx({
            id: 'other',
            type: 'token_transfer',
            tokenAmount: '1',
            tokenAddress: 'btkn1other',
          }),
        ],
      };
      const result = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io',
        network: 'MAINNET',
        pageSize: 10,
        maxPages: 1,
        delayMs: 0,
        fetchFn: mockFetch([page]),
      });
      expect(result.inserted).toBe(2);
      const ids = store.listTransactions({ addressId: w.id, limit: 10, offset: 0 }).map((r) => r.id);
      expect(ids.sort()).toEqual(['btc', 'usdb']);
    } finally {
      store.close();
    }
  });

  it('stores a newly enabled type on the next backfill without restart', async () => {
    const store = createStore(join(mkdtempSync(join(tmpdir(), 'bf-enable-')), 't.db'));
    try {
      const canonical = canonicalKey(A_SPARK, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SPARK, display: A_SPARK, label: null });
      store.enableListen({ type: 'lightning_to_spark', tokenAddress: null });
      const page = {
        meta: { totalItems: 1 },
        data: [restTx({ id: 'ln', type: 'lightning_payment', direction: 'incoming' })],
      };
      const result = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io',
        network: 'MAINNET',
        pageSize: 10,
        maxPages: 1,
        delayMs: 0,
        fetchFn: mockFetch([page]),
      });
      expect(result.inserted).toBe(1);
      expect(store.listTransactions({ addressId: w.id, limit: 1, offset: 0 })[0]?.type).toBe(
        'lightning_to_spark',
      );
    } finally {
      store.close();
    }
  });

  it('stops when a page is short and when maxPages is reached', async () => {
    const store = createStore(join(mkdtempSync(join(tmpdir(), 'bf2-')), 't.db'));
    try {
      const canonical = canonicalKey(A_SPARK, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SPARK, display: A_SPARK, label: null });

      const one = { meta: { totalItems: 1 }, data: [restTx({ id: 'only' })] };
      const urls: string[] = [];
      const r1 = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io', network: 'MAINNET',
        pageSize: 10, maxPages: 5, delayMs: 0,
        fetchFn: mockFetch([one, { meta: { totalItems: 1 }, data: [] }], urls),
      });
      expect(r1.pages).toBe(1);
      expect(urls).toHaveLength(1);

      const urls2: string[] = [];
      const full = {
        meta: { totalItems: 30 },
        data: Array.from({ length: 10 }, (_, i) => restTx({ id: `p${i}` })),
      };
      const r2 = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io', network: 'MAINNET',
        pageSize: 10, maxPages: 2, delayMs: 0,
        fetchFn: mockFetch([full, full], urls2),
      });
      expect(r2.pages).toBe(2);
      expect(r2.fetched).toBe(20);
    } finally {
      store.close();
    }
  });

  it('skips REST rows that omit status or direction instead of inventing defaults', async () => {
    const store = createStore(join(mkdtempSync(join(tmpdir(), 'bf-omit-')), 't.db'));
    try {
      const canonical = canonicalKey(A_SPARK, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SPARK, display: A_SPARK, label: null });
      const page = {
        meta: { totalItems: 7 },
        data: [
          restTx({ id: 'kept', status: 'sent', direction: 'outgoing' }),
          restTx({ id: 'no-status', status: undefined }),
          restTx({ id: 'null-status', status: null }),
          restTx({ id: 'blank-status', status: '  ' }),
          restTx({ id: 'no-direction', direction: undefined }),
          restTx({ id: 'null-direction', direction: null }),
          restTx({ id: 'unknown-direction', direction: 'sideways' }),
        ],
      };
      const result = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io',
        network: 'MAINNET',
        pageSize: 10,
        maxPages: 1,
        delayMs: 0,
        fetchFn: mockFetch([page]),
      });
      expect(result.fetched).toBe(7);
      expect(result.inserted).toBe(1);
      const rows = store.listTransactions({ addressId: w.id, limit: 10, offset: 0 });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe('kept');
      expect(rows[0]?.status).toBe('sent');
      expect(rows[0]?.direction).toBe('outgoing');
    } finally {
      store.close();
    }
  });

  it('lets a later live sighting insert after REST skipped a row with missing status', async () => {
    const store = createStore(join(mkdtempSync(join(tmpdir(), 'bf-live-')), 't.db'));
    try {
      const canonical = canonicalKey(A_SPARK, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SPARK, display: A_SPARK, label: null });
      const page = {
        meta: { totalItems: 1 },
        data: [restTx({ id: 'live-later', status: undefined, direction: undefined })],
      };
      const result = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io',
        network: 'MAINNET',
        pageSize: 10,
        maxPages: 1,
        delayMs: 0,
        fetchFn: mockFetch([page]),
      });
      expect(result.inserted).toBe(0);
      expect(store.listTransactions({ addressId: w.id, limit: 10, offset: 0 })).toHaveLength(0);

      expect(
        store.insertTx({
          id: 'live-later',
          status: 'confirmed',
          addressId: w.id,
          direction: 'incoming',
          type: 'spark_to_spark',
          amountSats: '720',
          tokenAddress: null,
          tokenAmount: null,
          tokenDecimals: null,
          valueUsd: null,
          fromIdentifier: 'sp1counterparty',
          toIdentifier: A_SPARK,
          bitcoinTxid: null,
          txTime: '2025-09-18T04:39:57.746Z',
          source: 'live',
        }),
      ).toBe(true);
      const rows = store.listTransactions({ addressId: w.id, limit: 10, offset: 0 });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.source).toBe('live');
      expect(rows[0]?.status).toBe('confirmed');
    } finally {
      store.close();
    }
  });

  it('gives up quietly on network errors and HTTP errors', async () => {
    const store = createStore(join(mkdtempSync(join(tmpdir(), 'bf3-')), 't.db'));
    try {
      const canonical = canonicalKey(A_SPARK, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SPARK, display: A_SPARK, label: null });
      const failing = (async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch;
      const r = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io', network: 'MAINNET',
        pageSize: 10, maxPages: 2, delayMs: 0, fetchFn: failing,
      });
      expect(r.fetched).toBe(0);
      const httpFail = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
      const r2 = await backfillAddress(store, w.id, A_SPARK, {
        apiUrl: 'https://api.sparkscan.io', network: 'MAINNET',
        pageSize: 10, maxPages: 2, delayMs: 0, fetchFn: httpFail,
      });
      expect(r2.fetched).toBe(0);
    } finally {
      store.close();
    }
  });
});
