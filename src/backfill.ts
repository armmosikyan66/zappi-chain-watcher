import { z } from 'zod';
import type { Network } from './address.js';
import type { Store, Direction, TxInsert } from './store.js';
import { matchesListenSet } from './listen.js';

// Sparkscan REST types (different from live-feed names, see README).
// Map them onto the live-feed names so UI filters work across both sources.
const REST_TO_LIVE_TYPE: Record<string, string> = {
  spark_transfer: 'spark_to_spark',
  bitcoin_deposit: 'bitcoin_to_spark',
  bitcoin_withdrawal: 'spark_to_bitcoin',
  lightning_payment: 'lightning_payment', // disambiguated by direction below
  token_transfer: 'token_transfer',
  token_multi_transfer: 'token_multi_transfer',
  token_mint: 'token_mint',
  token_burn: 'token_burn',
  token_create: 'token_create',
};

const text = z.string().nullish();
// REST returns amountSats as a number (e.g. 720) while the live feed uses strings.
const numOrText = z.union([z.string(), z.number()]).nullish();

const restTxSchema = z.object({
  id: z.string(),
  type: z.string(),
  direction: z.string().nullish(),
  status: z.string().nullish(),
  counterparty: z
    .object({
      type: text,
      identifier: text,
      pubkey: text,
    })
    .nullish(),
  from: z
    .object({ type: text, identifier: text, pubkey: text })
    .nullish(),
  to: z
    .object({ type: text, identifier: text, pubkey: text })
    .nullish(),
  amountSats: numOrText,
  tokenAddress: text,
  tokenAmount: numOrText,
  // Token transfers carry full metadata inline (tokenAddress/ticker/decimals).
  tokenMetadata: z
    .object({
      tokenIdentifier: text,
      tokenAddress: text,
      name: text,
      ticker: text,
      decimals: numOrText,
    })
    .nullish(),
  valueUsd: z.number().nullish(),
  createdAt: text,
  updatedAt: text,
});

type RestTx = z.infer<typeof restTxSchema>;

export type BackfillOptions = {
  apiUrl: string;
  network: Network;
  pageSize: number;
  maxPages: number;
  delayMs: number;
  fetchFn?: typeof fetch;
  onProgress?: (fetched: number) => void;
};

export type BackfillResult = { fetched: number; inserted: number; pages: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function restTypeToLive(type: string, direction: string | null): string {
  const base = REST_TO_LIVE_TYPE[type] ?? type;
  if (base === 'lightning_payment') {
    return direction === 'incoming' ? 'lightning_to_spark' : 'spark_to_lightning';
  }
  return base;
}

const REST_DIRECTIONS = new Set<Direction>(['incoming', 'outgoing', 'internal']);

// Sparkscan sometimes omits these. Inventing incoming/confirmed would occupy
// the live (id, status, address) key and hide a later live sighting.
function restDirection(value: string | null | undefined): Direction | null {
  if (value === null || value === undefined) return null;
  return REST_DIRECTIONS.has(value as Direction) ? (value as Direction) : null;
}

function restStatus(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const status = value.trim();
  return status.length > 0 ? status : null;
}

async function getJson(
  url: string,
  fetchFn: typeof fetch,
): Promise<{ status: number; json: unknown } | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchFn(url, {
        headers: { 'user-agent': 'spark-address-watcher/1.0' },
      });
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after') ?? '5');
        await sleep(Number.isFinite(retryAfter) ? retryAfter * 1000 : 5000);
        continue;
      }
      if (!res.ok) return { status: res.status, json: null };
      return { status: res.status, json: await res.json() };
    } catch {
      // Network hiccup: one retry after a short wait.
      if (attempt === 1) return null;
      await sleep(1500);
    }
  }
  return null;
}

// Fetch transaction history for one address from the Sparkscan REST API and
// insert it into the store as source='rest'. Never throws: returns what worked.
export async function backfillAddress(
  store: Store,
  addressId: number,
  displayAddress: string,
  options: BackfillOptions,
): Promise<BackfillResult> {
  const fetchFn = options.fetchFn ?? fetch;
  let fetched = 0;
  let inserted = 0;
  let pages = 0;

  for (let page = 0; page < options.maxPages; page++) {
    const offset = page * options.pageSize;
    const url = `${options.apiUrl}/v1/address/${encodeURIComponent(displayAddress)}/transactions?network=${options.network}&limit=${options.pageSize}&offset=${offset}`;
    const res = await getJson(url, fetchFn);
    if (!res || res.json === null) break;

    const parsed = z
      .object({
        meta: z.object({ totalItems: z.number() }).nullish(),
        data: z.array(restTxSchema),
      })
      .safeParse(res.json);
    if (!parsed.success) break;

    const items = parsed.data.data;
    if (items.length === 0) break;
    pages += 1;
    fetched += items.length;
    options.onProgress?.(fetched);

    for (const item of items) {
      if (insertRestTx(store, addressId, displayAddress, item)) inserted += 1;
    }

    if (items.length < options.pageSize) break;
    if (parsed.data.meta?.totalItems !== undefined && offset + items.length >= parsed.data.meta.totalItems) break;
    if (options.delayMs > 0) await sleep(options.delayMs);
  }

  return { fetched, inserted, pages };
}

function insertRestTx(
  store: Store,
  addressId: number,
  displayAddress: string,
  item: RestTx,
): boolean {
  const parsed = restTxSchema.safeParse(item);
  if (!parsed.success) return false;
  const tx = parsed.data;
  const direction = restDirection(tx.direction);
  const status = restStatus(tx.status);
  if (direction === null || status === null) return false;
  const type = restTypeToLive(tx.type, direction);

  // Token metadata rides along in the REST row: cache it and use its address.
  const meta = tx.tokenMetadata ?? null;
  const tokenAddress = (tx.tokenAddress ?? meta?.tokenAddress ?? null) || null;
  if (!matchesListenSet(type, tokenAddress, store.listEnabledListen())) {
    return false;
  }
  const decimals =
    meta?.decimals === null || meta?.decimals === undefined
      ? null
      : Number(meta.decimals);
  if (meta && tokenAddress) {
    store.cacheToken({
      tokenAddress,
      ticker: meta.ticker ?? null,
      name: meta.name ?? null,
      decimals: Number.isFinite(decimals) ? decimals : null,
    });
  }

  // Backfill rows: the watched address is one side, the counterparty the other.
  const isLightning = type === 'lightning_to_spark' || type === 'spark_to_lightning';
  const counterparty = tx.counterparty?.identifier ?? null;
  const fromIdentifier = direction === 'incoming'
    ? counterparty ?? (isLightning ? 'Lightning Network' : null)
    : displayAddress;
  const toIdentifier = direction === 'incoming'
    ? displayAddress
    : counterparty ?? (type === 'spark_to_bitcoin' ? 'Bitcoin' : null);

  const toStr = (v: string | number | null | undefined): string | null =>
    v === null || v === undefined ? null : String(v);

  const insert: TxInsert = {
    id: tx.id,
    status,
    addressId,
    direction,
    type,
    amountSats: toStr(tx.amountSats),
    tokenAddress,
    tokenAmount: toStr(tx.tokenAmount),
    tokenDecimals: Number.isFinite(decimals) ? decimals : null,
    valueUsd: tx.valueUsd ?? null,
    fromIdentifier,
    toIdentifier,
    bitcoinTxid: null,
    txTime: tx.createdAt ?? tx.updatedAt ?? null,
    source: 'rest',
  };
  return store.insertTx(insert);
}

// Best-effort token metadata lookup for decimals/ticker (used by the UI to
// format token amounts). Any failure is silent; the cache just stays empty.
export async function cacheTokenMetadata(
  store: Store,
  tokenAddress: string,
  apiUrl: string,
  network: Network,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  if (store.getToken(tokenAddress)) return;
  const res = await getJson(
    `${apiUrl}/v1/tokens/${encodeURIComponent(tokenAddress)}?network=${network}&limit=1`,
    fetchFn,
  );
  if (!res || res.json === null) return;
  const scan = (node: unknown, depth: number): { ticker: string | null; name: string | null; decimals: number | null } | null => {
    if (depth > 3 || node === null || typeof node !== 'object') return null;
    const obj = node as Record<string, unknown>;
    const ticker = typeof obj.ticker === 'string' ? obj.ticker : null;
    const name = typeof obj.name === 'string' ? obj.name : null;
    const dec = obj.decimals;
    const decimals =
      typeof dec === 'number' && Number.isFinite(dec) ? dec
      : typeof dec === 'string' && /^\d+$/.test(dec) ? Number(dec)
      : null;
    if (ticker || name || decimals !== null) return { ticker, name, decimals };
    for (const value of Object.values(obj)) {
      const found = scan(value, depth + 1);
      if (found) return found;
    }
    return null;
  };
  const meta = scan(res.json, 0);
  if (meta) store.cacheToken({ tokenAddress, ...meta });
}
