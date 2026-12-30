import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createStore, type TxInsert } from '../src/store.js';
import { canonicalKey } from '../src/address.js';

const A_SPARK = 'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn';
const A_SP = 'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f';

function tmpStore() {
  const dir = mkdtempSync(join(tmpdir(), 'watcher-'));
  return createStore(join(dir, 'test.db'));
}

const tx = (over: Partial<TxInsert> = {}): TxInsert => ({
  id: 'tx1',
  status: 'sent',
  addressId: 1,
  direction: 'incoming',
  type: 'spark_to_spark',
  amountSats: '1000',
  tokenAddress: null,
  tokenAmount: null,
  tokenDecimals: null,
  valueUsd: null,
  fromIdentifier: null,
  toIdentifier: null,
  bitcoinTxid: null,
  txTime: '2026-12-28T08:01:16Z',
  source: 'live',
  ...over,
});

describe('store', () => {
  it('adds a watched address once and updates the label on re-add', () => {
    const store = tmpStore();
    try {
      const canonical = canonicalKey(A_SP, null, 'MAINNET')!;
      const w1 = store.addWatched({ canonical, address: A_SP, display: A_SPARK, label: null });
      expect(w1.id).toBe(1);
      const w2 = store.addWatched({ canonical, address: A_SPARK, display: A_SPARK, label: 'hot wallet' });
      expect(w2.id).toBe(1);
      expect(w2.label).toBe('hot wallet');
      expect(store.listWatched()).toHaveLength(1);
      expect(store.getWatched(canonical)?.display).toBe(A_SPARK);
    } finally {
      store.close();
    }
  });

  it('dedupes transactions by (id, status, address)', () => {
    const store = tmpStore();
    try {
      const canonical = canonicalKey(A_SP, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SP, display: A_SPARK, label: null });
      expect(store.insertTx(tx({ addressId: w.id }))).toBe(true);
      expect(store.insertTx(tx({ addressId: w.id }))).toBe(false); // same id+status
      expect(store.insertTx(tx({ addressId: w.id, status: 'confirmed' }))).toBe(true);
      expect(store.countTransactions(w.id)).toBe(2);
      expect(store.getTx('tx1', 'sent', w.id)?.source).toBe('live');
      expect(store.getTx('tx1', 'sent', w.id)?.isPrivate).toBe(false);
      expect(store.markTxLive('tx1', 'sent', w.id)).toBe(false);
    } finally {
      store.close();
    }
  });

  it('stores is_private on a live row and can mark an existing row private', () => {
    const store = tmpStore();
    try {
      const canonical = canonicalKey(A_SP, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SP, display: A_SPARK, label: null });
      expect(store.insertTx(tx({ addressId: w.id, isPrivate: true }))).toBe(true);
      expect(store.getTx('tx1', 'sent', w.id)?.isPrivate).toBe(true);
      expect(store.insertTx(tx({ id: 'tx2', addressId: w.id }))).toBe(true);
      expect(store.getTx('tx2', 'sent', w.id)?.isPrivate).toBe(false);
      expect(store.markTxPrivate('tx2', 'sent', w.id)).toBe(true);
      expect(store.getTx('tx2', 'sent', w.id)?.isPrivate).toBe(true);
    } finally {
      store.close();
    }
  });

  it('adds is_private to an existing transactions table', () => {
    const dir = mkdtempSync(join(tmpdir(), 'watcher-migrate-'));
    const dbPath = join(dir, 'legacy.db');
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE watched (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical TEXT NOT NULL UNIQUE,
        address TEXT NOT NULL,
        display TEXT NOT NULL,
        label TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE transactions (
        id TEXT NOT NULL,
        status TEXT NOT NULL,
        address_id INTEGER NOT NULL,
        direction TEXT NOT NULL,
        type TEXT NOT NULL,
        amount_sats TEXT,
        token_address TEXT,
        token_amount TEXT,
        token_decimals INTEGER,
        value_usd REAL,
        from_identifier TEXT,
        to_identifier TEXT,
        bitcoin_txid TEXT,
        tx_time TEXT,
        source TEXT NOT NULL,
        seen_at TEXT NOT NULL,
        PRIMARY KEY (id, status, address_id)
      );
    `);
    const canonical = canonicalKey(A_SP, null, 'MAINNET')!;
    legacy
      .prepare(
        `INSERT INTO watched (canonical, address, display, label, created_at)
         VALUES (?, ?, ?, NULL, ?)`,
      )
      .run(canonical, A_SP, A_SPARK, '2026-12-28T08:00:00Z');
    legacy
      .prepare(
        `INSERT INTO transactions
           (id, status, address_id, direction, type, source, seen_at)
         VALUES ('legacy-1', 'sent', 1, 'incoming', 'spark_to_spark', 'live', ?)`,
      )
      .run('2026-12-28T08:01:16Z');
    legacy.close();

    const store = createStore(dbPath);
    try {
      expect(store.getTx('legacy-1', 'sent', 1)?.isPrivate).toBe(false);
      expect(store.insertTx(tx({ id: 'tx-private', addressId: 1, isPrivate: true }))).toBe(
        true,
      );
      expect(store.getTx('tx-private', 'sent', 1)?.isPrivate).toBe(true);
    } finally {
      store.close();
    }
  });

  it('filters transactions by address/direction/type and orders by time', () => {
    const store = tmpStore();
    try {
      const canonical = canonicalKey(A_SP, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SP, display: A_SPARK, label: null });
      store.insertTx(tx({ id: 'a', addressId: w.id, txTime: '2026-12-01T00:00:00Z' }));
      store.insertTx(tx({ id: 'b', addressId: w.id, txTime: '2026-12-02T00:00:00Z', direction: 'outgoing' }));
      store.insertTx(tx({ id: 'c', addressId: w.id, txTime: null }));

      const rows = store.listTransactions({ addressId: w.id, limit: 10, offset: 0 });
      // c has no tx_time and falls back to seen_at (now), so it sorts first.
      expect(rows.map((r) => r.id)).toEqual(['c', 'b', 'a']);
      expect(rows[0]!.address).toBe(A_SP); // address as registered

      const out = store.listTransactions({ direction: 'outgoing', limit: 10, offset: 0 });
      expect(out.map((r) => r.id)).toEqual(['b']);
    } finally {
      store.close();
    }
  });

  it('removes a watched address and cascades its transactions', () => {
    const store = tmpStore();
    try {
      const canonical = canonicalKey(A_SP, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SP, display: A_SPARK, label: null });
      store.insertTx(tx({ addressId: w.id }));
      expect(store.removeWatchedByAddress(A_SP)).toBe(true);
      expect(store.removeWatchedByAddress(A_SPARK)).toBe(false);
      expect(store.listWatched()).toHaveLength(0);
      expect(store.countTransactions()).toBe(0);
    } finally {
      store.close();
    }
  });

  it('handles webhooks and delivery logs', () => {
    const store = tmpStore();
    try {
      const hook = store.addWebhook('https://example.com/hook', 's'.repeat(20));
      expect(hook.id).toBe(1);
      expect(hook).toEqual({
        id: 1,
        url: 'https://example.com/hook',
        createdAt: hook.createdAt,
      });
      expect(hook).not.toHaveProperty('secret');
      expect(store.getWebhook(1)?.secret).toBe('s'.repeat(20));
      const again = store.addWebhook('https://example.com/hook', null);
      expect(again.id).toBe(1); // upsert without a new secret keeps the stored one
      expect(again).not.toHaveProperty('secret');
      expect(store.getWebhook(1)?.secret).toBe('s'.repeat(20));
      const rotated = store.addWebhook('https://example.com/hook', 'n'.repeat(20));
      expect(rotated.id).toBe(1);
      expect(rotated).not.toHaveProperty('secret');
      expect(store.getWebhook(1)?.secret).toBe('n'.repeat(20));
      store.logDelivery({ webhookId: 1, txId: 'tx1', ok: false, attempts: 3, lastError: 'HTTP 500' });
      expect(store.listWebhooks()).toHaveLength(1);
      expect(store.listWebhooks()[0]).not.toHaveProperty('secret');
      expect(store.removeWebhook(1)).toBe(true);
      expect(store.removeWebhook(1)).toBe(false);
    } finally {
      store.close();
    }
  });

  it('caches token metadata and applies decimals to stored txs', () => {
    const store = tmpStore();
    try {
      const canonical = canonicalKey(A_SP, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SP, display: A_SPARK, label: null });
      store.insertTx(tx({ id: 'tok1', type: 'token_transfer', tokenAddress: 'btkn1usdb', tokenAmount: '1000000' }));
      expect(store.getToken('btkn1usdb')).toBeNull();
      store.cacheToken({ tokenAddress: 'btkn1usdb', ticker: 'USDB', name: 'USD Bilayer', decimals: 6 });
      expect(store.getToken('btkn1usdb')?.decimals).toBe(6);
      store.applyTokenDecimals('btkn1usdb', 6);
      expect(store.listTransactions({ addressId: w.id, limit: 1, offset: 0 })[0]!.tokenDecimals).toBe(6);
    } finally {
      store.close();
    }
  });

  it('stats reflect reality', () => {
    const store = tmpStore();
    try {
      const canonical = canonicalKey(A_SP, null, 'MAINNET')!;
      const w = store.addWatched({ canonical, address: A_SP, display: A_SPARK, label: null });
      store.insertTx(tx({ addressId: w.id, source: 'rest' }));
      store.addWebhook('https://example.com/h', null);
      expect(store.stats()).toEqual({ watched: 1, txs: 1, liveTxs: 0, webhooks: 1 });
      expect(store.markTxLive('tx1', 'sent', w.id)).toBe(true);
      expect(store.getTx('tx1', 'sent', w.id)?.source).toBe('live');
      expect(store.stats().liveTxs).toBe(1);
    } finally {
      store.close();
    }
  });
});
