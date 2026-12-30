import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  defaultListenSet,
  MAINNET_USDB_TOKEN_IDENTIFIER,
  type ListenEntry,
  type ListenRow,
} from './listen.js';

export type WatchedAddress = {
  id: number;
  // Canonical key (network + bech32m words) — the same address under sp1/spark1.
  canonical: string;
  // The form the user registered (as entered).
  address: string;
  // Normalized display form (spark1...).
  display: string;
  label: string | null;
  createdAt: string;
};

export type Direction = 'incoming' | 'outgoing' | 'internal';

export type StoredTx = {
  id: string;
  status: string;
  addressId: number;
  address: string;
  direction: Direction;
  type: string;
  amountSats: string | null;
  tokenAddress: string | null;
  tokenAmount: string | null;
  tokenDecimals: number | null;
  valueUsd: number | null;
  fromIdentifier: string | null;
  toIdentifier: string | null;
  bitcoinTxid: string | null;
  txTime: string | null;
  source: 'live' | 'rest';
  isPrivate: boolean;
  seenAt: string;
};

export type PublicWebhook = {
  id: number;
  url: string;
  createdAt: string;
};

export type Webhook = PublicWebhook & {
  secret: string | null;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS watched (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  canonical TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL,
  display TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT NOT NULL,
  status TEXT NOT NULL,
  address_id INTEGER NOT NULL REFERENCES watched(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('incoming','outgoing','internal')),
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
  source TEXT NOT NULL CHECK (source IN ('live','rest')),
  is_private INTEGER NOT NULL DEFAULT 0,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (id, status, address_id)
);
CREATE INDEX IF NOT EXISTS idx_tx_address_time ON transactions(address_id, tx_time DESC);
CREATE INDEX IF NOT EXISTS idx_tx_source ON transactions(source);
CREATE TABLE IF NOT EXISTS webhooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL UNIQUE,
  secret TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  tx_id TEXT NOT NULL,
  ok INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  token_address TEXT PRIMARY KEY,
  ticker TEXT,
  name TEXT,
  decimals INTEGER,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS listen (
  type TEXT NOT NULL,
  token_address TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  PRIMARY KEY (type, token_address)
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  tx_id TEXT NOT NULL,
  status TEXT NOT NULL,
  address TEXT NOT NULL,
  payload TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','delivered','dropped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (webhook_id, tx_id, status, address)
);
CREATE INDEX IF NOT EXISTS idx_outbox_due ON outbox(state, next_attempt_at);
`;

export type TxInsert = {
  id: string;
  status: string;
  addressId: number;
  direction: Direction;
  type: string;
  amountSats: string | null;
  tokenAddress: string | null;
  tokenAmount: string | null;
  tokenDecimals: number | null;
  valueUsd: number | null;
  fromIdentifier: string | null;
  toIdentifier: string | null;
  bitcoinTxid: string | null;
  txTime: string | null;
  source: 'live' | 'rest';
  isPrivate?: boolean;
};

export type OutboxRow = {
  id: number;
  webhookId: number;
  txId: string;
  status: string;
  address: string;
  payload: string;
  state: 'pending' | 'delivered' | 'dropped';
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Store = {
  // Watched addresses.
  addWatched: (w: { canonical: string; address: string; display: string; label: string | null }) => WatchedAddress;
  removeWatched: (id: number) => boolean;
  removeWatchedByAddress: (address: string) => boolean;
  listWatched: () => WatchedAddress[];
  getWatched: (canonical: string) => WatchedAddress | null;
  // canonical -> WatchedAddress map for the live matcher.
  watchedMap: () => Map<string, WatchedAddress>;
  // Transactions. Returns true when the row was new.
  insertTx: (tx: TxInsert) => boolean;
  getTx: (id: string, status: string, addressId: number) => StoredTx | null;
  // Promote a REST row after a live sighting so later live duplicates stay quiet.
  markTxLive: (id: string, status: string, addressId: number) => boolean;
  // Record that a live sighting of this row was private.
  markTxPrivate: (id: string, status: string, addressId: number) => boolean;
  listTransactions: (f: {
    addressId?: number;
    direction?: Direction;
    type?: string;
    limit: number;
    offset: number;
  }) => StoredTx[];
  countTransactions: (addressId?: number) => number;
  lastTxAt: (addressId: number) => string | null;
  // Webhooks.
  addWebhook: (url: string, secret: string | null) => PublicWebhook;
  removeWebhook: (id: number) => boolean;
  listWebhooks: () => PublicWebhook[];
  logDelivery: (d: { webhookId: number; txId: string; ok: boolean; attempts: number; lastError: string | null }) => void;
  enqueueOutbox: (row: {
    webhookId: number;
    txId: string;
    status: string;
    address: string;
    payload: string;
  }) => boolean;
  listDueOutbox: (nowIso?: string) => OutboxRow[];
  listOutbox: (state?: OutboxRow['state']) => OutboxRow[];
  markOutboxDelivered: (id: number) => void;
  markOutboxDropped: (id: number, error: string) => void;
  markOutboxRetry: (id: number, error: string, nextAttemptAt: string) => void;
  getWebhook: (id: number) => Webhook | null;
  // Token metadata cache.
  cacheToken: (t: { tokenAddress: string; ticker: string | null; name: string | null; decimals: number | null }) => void;
  getToken: (tokenAddress: string) => { ticker: string | null; name: string | null; decimals: number | null } | null;
  // Backfill decimals into stored token transactions once metadata is known.
  applyTokenDecimals: (tokenAddress: string, decimals: number) => void;
  stats: () => { watched: number; txs: number; liveTxs: number; webhooks: number };
  // Listen set. token_address '' in SQLite is exposed as null.
  listListen: (enabledOnly?: boolean) => ListenRow[];
  listEnabledListen: () => ListenRow[];
  enableListen: (entry: ListenEntry) => ListenRow;
  disableListen: (f: { type: string; tokenAddress: string | null }) => number;
  replaceListen: (entries: ListenEntry[]) => ListenRow[];
  close: () => void;
};

export type StoreOptions = {
  usdbTokenId?: string;
};

export function createStore(dbPath: string, opts: StoreOptions = {}): Store {
  if (dbPath.includes('/')) mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  const txColumns = db.pragma('table_info(transactions)') as Array<{ name: string }>;
  if (!txColumns.some((column) => column.name === 'is_private')) {
    db.exec(
      'ALTER TABLE transactions ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0',
    );
  }

  const now = () => new Date().toISOString();

  const insertWatched = db.prepare(
    `INSERT INTO watched (canonical, address, display, label, created_at)
     VALUES (@canonical, @address, @display, @label, @created_at)
     ON CONFLICT(canonical) DO UPDATE SET label = COALESCE(@label, label)`,
  );
  const getWatchedStmt = db.prepare('SELECT * FROM watched WHERE canonical = ?');
  const listWatchedStmt = db.prepare('SELECT * FROM watched ORDER BY created_at DESC');
  const deleteWatchedStmt = db.prepare('DELETE FROM watched WHERE id = ?');
  const deleteWatchedByAddressStmt = db.prepare(
    'DELETE FROM watched WHERE address = ? OR display = ?',
  );

  const insertTxStmt = db.prepare(
    `INSERT OR IGNORE INTO transactions
       (id, status, address_id, direction, type, amount_sats, token_address,
        token_amount, token_decimals, value_usd, from_identifier, to_identifier,
        bitcoin_txid, tx_time, source, is_private, seen_at)
     VALUES
       (@id, @status, @addressId, @direction, @type, @amountSats, @tokenAddress,
        @tokenAmount, @tokenDecimals, @valueUsd, @fromIdentifier, @toIdentifier,
        @bitcoinTxid, @txTime, @source, @isPrivate, @seenAt)`,
  );
  const getTxStmt = db.prepare(
    `SELECT t.*, w.address AS address FROM transactions t
     JOIN watched w ON w.id = t.address_id
     WHERE t.id = ? AND t.status = ? AND t.address_id = ?`,
  );
  const markTxLiveStmt = db.prepare(
    `UPDATE transactions SET source = 'live'
     WHERE id = ? AND status = ? AND address_id = ? AND source = 'rest'`,
  );
  const markTxPrivateStmt = db.prepare(
    `UPDATE transactions SET is_private = 1
     WHERE id = ? AND status = ? AND address_id = ?`,
  );

  const insertWebhookStmt = db.prepare(
    `INSERT INTO webhooks (url, secret, created_at) VALUES (?, ?, ?)
     ON CONFLICT(url) DO UPDATE SET secret = CASE
       WHEN excluded.secret IS NOT NULL AND length(excluded.secret) >= 16
         THEN excluded.secret
       ELSE webhooks.secret
     END`,
  );
  const getWebhookByUrlStmt = db.prepare('SELECT * FROM webhooks WHERE url = ?');
  const requeueDropped401Stmt = db.prepare(
    `UPDATE outbox
     SET state = 'pending', attempts = 0, next_attempt_at = ?, updated_at = ?
     WHERE webhook_id = ? AND state = 'dropped' AND last_error = 'HTTP 401'`,
  );
  const deleteWebhookStmt = db.prepare('DELETE FROM webhooks WHERE id = ?');
  const listWebhooksStmt = db.prepare('SELECT * FROM webhooks ORDER BY created_at DESC');
  const insertDeliveryStmt = db.prepare(
    `INSERT INTO deliveries (webhook_id, tx_id, ok, attempts, last_error, created_at)
     VALUES (@webhookId, @txId, @ok, @attempts, @lastError, @createdAt)`,
  );
  const insertOutboxStmt = db.prepare(
    `INSERT OR IGNORE INTO outbox
       (webhook_id, tx_id, status, address, payload, state, attempts, next_attempt_at, last_error, created_at, updated_at)
     VALUES
       (@webhookId, @txId, @status, @address, @payload, 'pending', 0, @now, NULL, @now, @now)`,
  );
  const listDueOutboxStmt = db.prepare(
    `SELECT * FROM outbox
     WHERE state = 'pending' AND next_attempt_at <= ?
     ORDER BY id ASC`,
  );
  const listOutboxStmt = db.prepare('SELECT * FROM outbox ORDER BY id ASC');
  const listOutboxByStateStmt = db.prepare(
    'SELECT * FROM outbox WHERE state = ? ORDER BY id ASC',
  );
  const markOutboxDeliveredStmt = db.prepare(
    `UPDATE outbox SET state = 'delivered', last_error = NULL, updated_at = ? WHERE id = ?`,
  );
  const markOutboxDroppedStmt = db.prepare(
    `UPDATE outbox SET state = 'dropped', last_error = ?, updated_at = ? WHERE id = ?`,
  );
  const markOutboxRetryStmt = db.prepare(
    `UPDATE outbox
     SET attempts = attempts + 1, last_error = ?, next_attempt_at = ?, updated_at = ?
     WHERE id = ?`,
  );
  const getWebhookStmt = db.prepare('SELECT * FROM webhooks WHERE id = ?');

  const rowToOutbox = (r: Record<string, unknown>): OutboxRow => ({
    id: r.id as number,
    webhookId: r.webhook_id as number,
    txId: r.tx_id as string,
    status: r.status as string,
    address: r.address as string,
    payload: r.payload as string,
    state: r.state as OutboxRow['state'],
    attempts: r.attempts as number,
    nextAttemptAt: r.next_attempt_at as string,
    lastError: (r.last_error as string | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  });
  const rowToPublicWebhook = (r: Record<string, unknown>): PublicWebhook => ({
    id: r.id as number,
    url: r.url as string,
    createdAt: r.created_at as string,
  });
  const rowToWebhook = (r: Record<string, unknown>): Webhook => ({
    ...rowToPublicWebhook(r),
    secret: (r.secret as string | null) ?? null,
  });

  const upsertTokenStmt = db.prepare(
    `INSERT INTO tokens (token_address, ticker, name, decimals, updated_at)
     VALUES (@tokenAddress, @ticker, @name, @decimals, @updatedAt)
     ON CONFLICT(token_address) DO UPDATE SET
       ticker = COALESCE(@ticker, ticker),
       name = COALESCE(@name, name),
       decimals = COALESCE(@decimals, decimals),
       updated_at = @updatedAt`,
  );
  const getTokenStmt = db.prepare('SELECT ticker, name, decimals FROM tokens WHERE token_address = ?');

  const tokenKey = (tokenAddress: string | null): string => tokenAddress ?? '';
  const rowToListen = (r: Record<string, unknown>): ListenRow => ({
    type: r.type as string,
    tokenAddress: (r.token_address as string) === '' ? null : (r.token_address as string),
    enabled: (r.enabled as number) === 1,
  });
  const listListenStmt = db.prepare(
    'SELECT type, token_address, enabled FROM listen ORDER BY type, token_address',
  );
  const listEnabledListenStmt = db.prepare(
    'SELECT type, token_address, enabled FROM listen WHERE enabled = 1 ORDER BY type, token_address',
  );
  const upsertListenStmt = db.prepare(
    `INSERT INTO listen (type, token_address, enabled, created_at)
     VALUES (@type, @tokenAddress, 1, @createdAt)
     ON CONFLICT(type, token_address) DO UPDATE SET enabled = 1`,
  );
  const disableListenTypeStmt = db.prepare(
    'UPDATE listen SET enabled = 0 WHERE type = ? AND enabled = 1',
  );
  const disableListenPairStmt = db.prepare(
    'UPDATE listen SET enabled = 0 WHERE type = ? AND token_address = ? AND enabled = 1',
  );
  const disableAllListenStmt = db.prepare('UPDATE listen SET enabled = 0 WHERE enabled = 1');
  const countListenStmt = db.prepare('SELECT COUNT(*) AS n FROM listen');

  const seedListenIfEmpty = (): void => {
    const n = (countListenStmt.get() as { n: number }).n;
    if (n > 0) return;
    const usdb = opts.usdbTokenId ?? MAINNET_USDB_TOKEN_IDENTIFIER;
    const insert = db.transaction(() => {
      for (const entry of defaultListenSet(usdb)) {
        upsertListenStmt.run({
          type: entry.type,
          tokenAddress: tokenKey(entry.tokenAddress),
          createdAt: now(),
        });
      }
    });
    insert();
  };
  seedListenIfEmpty();

  const rowToWatched = (r: Record<string, unknown>): WatchedAddress => ({
    id: r.id as number,
    canonical: r.canonical as string,
    address: r.address as string,
    display: r.display as string,
    label: (r.label as string | null) ?? null,
    createdAt: r.created_at as string,
  });

  const rowToTx = (r: Record<string, unknown>): StoredTx => ({
    id: r.id as string,
    status: r.status as string,
    addressId: r.address_id as number,
    address: (r.address as string) ?? '',
    direction: r.direction as Direction,
    type: r.type as string,
    amountSats: (r.amount_sats as string | null) ?? null,
    tokenAddress: (r.token_address as string | null) ?? null,
    tokenAmount: (r.token_amount as string | null) ?? null,
    tokenDecimals: (r.token_decimals as number | null) ?? null,
    valueUsd: (r.value_usd as number | null) ?? null,
    fromIdentifier: (r.from_identifier as string | null) ?? null,
    toIdentifier: (r.to_identifier as string | null) ?? null,
    bitcoinTxid: (r.bitcoin_txid as string | null) ?? null,
    txTime: (r.tx_time as string | null) ?? null,
    source: r.source as 'live' | 'rest',
    isPrivate: Number(r.is_private) === 1,
    seenAt: r.seen_at as string,
  });

  const store: Store = {
    addWatched(w) {
      const info = insertWatched.run({ ...w, created_at: now() });
      const row = getWatchedStmt.get(w.canonical) as Record<string, unknown>;
      void info;
      return rowToWatched(row);
    },
    removeWatched(id) {
      return deleteWatchedStmt.run(id).changes > 0;
    },
    removeWatchedByAddress(address) {
      const row = db
        .prepare('SELECT canonical FROM watched WHERE address = ? OR display = ?')
        .get(address, address) as { canonical: string } | undefined;
      if (!row) return false;
      return deleteWatchedByAddressStmt.run(address, address).changes > 0;
    },
    listWatched() {
      return (listWatchedStmt.all() as Record<string, unknown>[]).map(rowToWatched);
    },
    getWatched(canonical) {
      const row = getWatchedStmt.get(canonical) as Record<string, unknown> | undefined;
      return row ? rowToWatched(row) : null;
    },
    watchedMap() {
      const map = new Map<string, WatchedAddress>();
      for (const w of store.listWatched()) map.set(w.canonical, w);
      return map;
    },
    insertTx(tx) {
      return (
        insertTxStmt.run({
          ...tx,
          isPrivate: tx.isPrivate ? 1 : 0,
          seenAt: now(),
        }).changes > 0
      );
    },
    getTx(id, status, addressId) {
      const row = getTxStmt.get(id, status, addressId) as
        | Record<string, unknown>
        | undefined;
      return row ? rowToTx(row) : null;
    },
    markTxLive(id, status, addressId) {
      return markTxLiveStmt.run(id, status, addressId).changes > 0;
    },
    markTxPrivate(id, status, addressId) {
      return markTxPrivateStmt.run(id, status, addressId).changes > 0;
    },
    listTransactions(f) {
      const where: string[] = [];
      const params: Record<string, unknown> = {
        limit: f.limit,
        offset: f.offset,
      };
      if (f.addressId !== undefined) {
        where.push('address_id = @addressId');
        params.addressId = f.addressId;
      }
      if (f.direction !== undefined) {
        where.push('direction = @direction');
        params.direction = f.direction;
      }
      if (f.type !== undefined) {
        where.push('type = @type');
        params.type = f.type;
      }
      const sql = `
        SELECT t.*, w.address AS address FROM transactions t
        JOIN watched w ON w.id = t.address_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY COALESCE(t.tx_time, t.seen_at) DESC, t.seen_at DESC
        LIMIT @limit OFFSET @offset`;
      return (db.prepare(sql).all(params) as Record<string, unknown>[]).map(rowToTx);
    },
    countTransactions(addressId) {
      const sql =
        addressId !== undefined
          ? 'SELECT COUNT(*) AS n FROM transactions WHERE address_id = ?'
          : 'SELECT COUNT(*) AS n FROM transactions';
      const row = (addressId !== undefined
        ? db.prepare(sql).get(addressId)
        : db.prepare(sql).get()) as { n: number };
      return row.n;
    },
    lastTxAt(addressId) {
      const row = db
        .prepare(
          'SELECT MAX(COALESCE(tx_time, seen_at)) AS t FROM transactions WHERE address_id = ?',
        )
        .get(addressId) as { t: string | null };
      return row.t;
    },
    addWebhook(url, secret) {
      const existing = getWebhookByUrlStmt.get(url) as
        | Record<string, unknown>
        | undefined;
      const previousSecret = existing
        ? ((existing.secret as string | null) ?? null)
        : null;
      const ts = now();
      const apply = db.transaction(() => {
        insertWebhookStmt.run(url, secret, ts);
        const row = getWebhookByUrlStmt.get(url) as Record<string, unknown>;
        const storedSecret = (row.secret as string | null) ?? null;
        if (existing && storedSecret !== previousSecret) {
          requeueDropped401Stmt.run(ts, ts, row.id as number);
        }
        return row;
      });
      return rowToPublicWebhook(apply());
    },
    removeWebhook(id) {
      return deleteWebhookStmt.run(id).changes > 0;
    },
    listWebhooks() {
      return (listWebhooksStmt.all() as Record<string, unknown>[]).map(rowToPublicWebhook);
    },
    logDelivery(d) {
      insertDeliveryStmt.run({
        webhookId: d.webhookId,
        txId: d.txId,
        ok: d.ok ? 1 : 0,
        attempts: d.attempts,
        lastError: d.lastError,
        createdAt: now(),
      });
    },
    enqueueOutbox(row) {
      const ts = now();
      return (
        insertOutboxStmt.run({
          webhookId: row.webhookId,
          txId: row.txId,
          status: row.status,
          address: row.address,
          payload: row.payload,
          now: ts,
        }).changes > 0
      );
    },
    listDueOutbox(nowIso) {
      return (listDueOutboxStmt.all(nowIso ?? now()) as Record<string, unknown>[]).map(
        rowToOutbox,
      );
    },
    listOutbox(state) {
      const rows = (
        state ? listOutboxByStateStmt.all(state) : listOutboxStmt.all()
      ) as Record<string, unknown>[];
      return rows.map(rowToOutbox);
    },
    markOutboxDelivered(id) {
      markOutboxDeliveredStmt.run(now(), id);
    },
    markOutboxDropped(id, error) {
      markOutboxDroppedStmt.run(error, now(), id);
    },
    markOutboxRetry(id, error, nextAttemptAt) {
      markOutboxRetryStmt.run(error, nextAttemptAt, now(), id);
    },
    getWebhook(id) {
      const row = getWebhookStmt.get(id) as Record<string, unknown> | undefined;
      return row ? rowToWebhook(row) : null;
    },
    cacheToken(t) {
      upsertTokenStmt.run({ ...t, updatedAt: now() });
    },
    getToken(tokenAddress) {
      const row = getTokenStmt.get(tokenAddress) as
        | { ticker: string | null; name: string | null; decimals: number | null }
        | undefined;
      return row ?? null;
    },
    applyTokenDecimals(tokenAddress, decimals) {
      db.prepare(
        'UPDATE transactions SET token_decimals = ? WHERE token_address = ? AND token_decimals IS NULL',
      ).run(decimals, tokenAddress);
    },
    stats() {
      const one = (sql: string): number =>
        (db.prepare(sql).get() as { n: number }).n;
      return {
        watched: one('SELECT COUNT(*) AS n FROM watched'),
        txs: one('SELECT COUNT(*) AS n FROM transactions'),
        liveTxs: one("SELECT COUNT(*) AS n FROM transactions WHERE source = 'live'"),
        webhooks: one('SELECT COUNT(*) AS n FROM webhooks'),
      };
    },
    listListen(enabledOnly = false) {
      const stmt = enabledOnly ? listEnabledListenStmt : listListenStmt;
      return (stmt.all() as Record<string, unknown>[]).map(rowToListen);
    },
    listEnabledListen() {
      return store.listListen(true);
    },
    enableListen(entry) {
      upsertListenStmt.run({
        type: entry.type,
        tokenAddress: tokenKey(entry.tokenAddress),
        createdAt: now(),
      });
      return {
        type: entry.type,
        tokenAddress: entry.tokenAddress,
        enabled: true,
      };
    },
    disableListen(f) {
      if (f.tokenAddress === null) {
        return disableListenTypeStmt.run(f.type).changes;
      }
      return disableListenPairStmt.run(f.type, f.tokenAddress).changes;
    },
    replaceListen(entries) {
      const replace = db.transaction(() => {
        disableAllListenStmt.run();
        for (const entry of entries) {
          upsertListenStmt.run({
            type: entry.type,
            tokenAddress: tokenKey(entry.tokenAddress),
            createdAt: now(),
          });
        }
      });
      replace();
      return store.listEnabledListen();
    },
    close() {
      db.close();
    },
  };

  return store;
}
