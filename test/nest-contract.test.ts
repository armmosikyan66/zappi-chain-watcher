import request from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { createStore, type Store } from '../src/store.js';
import { registerAddress, unregisterAddress } from '../src/addresses.js';
import { buildApp, startServer, type AppDeps } from '../src/server.js';
import {
  defaultListenSet,
  MAINNET_USDB_TOKEN_IDENTIFIER,
  type ListenEntry,
  type ListenRow,
} from '../src/listen.js';

const API_KEY = 'test-key-test-key-1234';
const USDB = MAINNET_USDB_TOKEN_IDENTIFIER;
const ADDRESS =
  'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn';
const WEBHOOK_URL = 'https://api-dev.zappi.money/api/webhooks/watcher';
const WEBHOOK_SECRET = 'nest-watcher-secret';

function json(
  base: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request.request(
      `${base}${path}`,
      {
        method,
        headers: {
          'x-api-key': API_KEY,
          ...(payload
            ? {
                'content-type': 'application/json',
                'content-length': String(Buffer.byteLength(payload)),
              }
            : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

// Same parsers Nest develop 08d2426a uses in watcher-address.client.ts.
function parseListenSet(body: unknown): Array<{ type: string; tokenAddress: string | null }> {
  const rows = Array.isArray(body)
    ? body
    : body &&
        typeof body === 'object' &&
        Array.isArray((body as { listen?: unknown }).listen)
      ? (body as { listen: unknown[] }).listen
      : [];
  const out: Array<{ type: string; tokenAddress: string | null }> = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const type = (row as { type?: unknown }).type;
    if (typeof type !== 'string' || !type.trim()) continue;
    const tokenAddress = (row as { tokenAddress?: unknown }).tokenAddress;
    out.push({
      type: type.trim(),
      tokenAddress:
        typeof tokenAddress === 'string' && tokenAddress.trim()
          ? tokenAddress.trim().toLowerCase()
          : null,
    });
  }
  return out;
}

function parseWatchedAddresses(
  body: unknown,
): Array<{ address: string; label: string | null }> {
  const rows = Array.isArray(body)
    ? body
    : body &&
        typeof body === 'object' &&
        Array.isArray((body as { addresses?: unknown }).addresses)
      ? (body as { addresses: unknown[] }).addresses
      : [];
  const out: Array<{ address: string; label: string | null }> = [];
  for (const row of rows) {
    if (typeof row === 'string' && row.trim()) {
      out.push({ address: row.trim(), label: null });
      continue;
    }
    if (!row || typeof row !== 'object') continue;
    const address = (row as { address?: unknown }).address;
    if (typeof address !== 'string' || !address.trim()) continue;
    const label = (row as { label?: unknown }).label;
    out.push({
      address: address.trim(),
      label: typeof label === 'string' ? label : null,
    });
  }
  return out;
}

describe('Nest watcher contract', () => {
  let store: Store;
  let server: Server;
  let base = '';

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'watcher-nest-contract-'));
    store = createStore(join(dir, 'test.db'), { usdbTokenId: USDB });
    let listenSet: ListenRow[] = store.listEnabledListen();
    const reload = (): void => {
      listenSet = store.listEnabledListen();
    };
    const deps: AppDeps = {
      store,
      network: 'MAINNET',
      apiKey: API_KEY,
      feed: { isConnected: () => true, lastMessageAt: () => Date.now() },
      silenceMs: 60000,
      addAddress: (address, label) =>
        registerAddress({
          store,
          network: 'MAINNET',
          address,
          label,
          backfill: async () => ({ fetched: 0, inserted: 0, pages: 0 }),
        }),
      removeAddress: (address) => unregisterAddress(store, 'MAINNET', address),
      sendTestWebhook: async () => true,
      listAddresses: () =>
        store.listWatched().map((w) => ({
          id: w.id,
          address: w.address,
          display: w.display,
          label: w.label,
          createdAt: w.createdAt,
          txCount: 0,
          lastTxAt: null,
        })),
      listTransactions: () => [],
      addWebhook: (url, secret) => store.addWebhook(url, secret),
      removeWebhook: (id) => store.removeWebhook(id),
      listWebhooks: () => store.listWebhooks(),
      listListen: () => listenSet,
      replaceListen: (entries: ListenEntry[]) => {
        const rows = store.replaceListen(entries);
        reload();
        return rows;
      },
      enableListen: (entry: ListenEntry) => {
        const row = store.enableListen(entry);
        reload();
        return row;
      },
      disableListen: (f: { type: string; tokenAddress: string | null }) => {
        const changed = store.disableListen(f);
        if (changed > 0) reload();
        return changed;
      },
    };
    const app = buildApp(deps);
    server = startServer(app, 0);
    const addr = (server as unknown as { address: () => { port: number } }).address();
    const port = typeof addr === 'object' && addr ? addr.port : 3100;
    base = `http://127.0.0.1:${port}`;
    await new Promise((r) => setTimeout(r, 50));
  });

  afterAll(() => {
    server.close();
    store.close();
  });

  it('accepts Nest PUT /api/listen { listen } and GET returns listen Nest can parse', async () => {
    const nestBody = {
      listen: defaultListenSet(USDB).map((row) =>
        row.tokenAddress
          ? { type: row.type, tokenAddress: row.tokenAddress }
          : { type: row.type },
      ),
    };
    const put = await json(base, 'PUT', '/api/listen', nestBody);
    expect(put.status).toBe(200);
    const putParsed = parseListenSet(JSON.parse(put.body));
    expect(putParsed).toEqual(
      expect.arrayContaining([
        { type: 'spark_to_spark', tokenAddress: null },
        { type: 'token_transfer', tokenAddress: USDB },
        { type: 'token_multi_transfer', tokenAddress: USDB },
      ]),
    );

    const listed = await json(base, 'GET', '/api/listen');
    expect(listed.status).toBe(200);
    const body = JSON.parse(listed.body) as { listen?: unknown };
    expect(Array.isArray(body.listen)).toBe(true);
    expect(parseListenSet(body)).toHaveLength(3);
  });

  it('GET /api/addresses returns addresses Nest can parse after Nest POST', async () => {
    const posted = await json(base, 'POST', '/api/addresses', {
      address: ADDRESS,
      label: 'main:1',
    });
    expect(posted.status).toBe(201);

    const listed = await json(base, 'GET', '/api/addresses');
    expect(listed.status).toBe(200);
    const parsed = parseWatchedAddresses(JSON.parse(listed.body));
    expect(parsed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ address: ADDRESS, label: 'main:1' }),
      ]),
    );

    const removed = await json(
      base,
      'DELETE',
      `/api/addresses/${encodeURIComponent(ADDRESS)}`,
    );
    expect(removed.status).toBe(200);
    const after = parseWatchedAddresses(
      JSON.parse((await json(base, 'GET', '/api/addresses')).body),
    );
    expect(after).toEqual([]);
  });

  it('accepts Nest POST /api/webhooks { url, secret }', async () => {
    const posted = await json(base, 'POST', '/api/webhooks', {
      url: WEBHOOK_URL,
      secret: WEBHOOK_SECRET,
    });
    expect(posted.status).toBe(201);
    const body = JSON.parse(posted.body) as {
      id?: number;
      url?: string;
      createdAt?: string;
      secret?: string;
    };
    expect(body.url).toBe(WEBHOOK_URL);
    expect(body.id).toEqual(expect.any(Number));
    expect(body.createdAt).toEqual(expect.any(String));
    expect(body).not.toHaveProperty('secret');
    expect(posted.body).not.toContain(WEBHOOK_SECRET);
    expect(store.listWebhooks().some((w) => w.url === WEBHOOK_URL)).toBe(true);
    expect(store.getWebhook(body.id!)?.secret).toBe(WEBHOOK_SECRET);

    const listed = await json(base, 'GET', '/api/webhooks');
    expect(listed.status).toBe(200);
    const listedBody = JSON.parse(listed.body) as {
      webhooks?: Array<Record<string, unknown>>;
      data?: Array<Record<string, unknown>>;
    };
    expect(listedBody.webhooks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: body.id, url: WEBHOOK_URL }),
      ]),
    );
    for (const row of [...(listedBody.webhooks ?? []), ...(listedBody.data ?? [])]) {
      expect(row).not.toHaveProperty('secret');
      expect(Object.keys(row).sort()).toEqual(['createdAt', 'id', 'url']);
    }
    expect(listed.body).not.toContain(WEBHOOK_SECRET);

    const again = await json(base, 'POST', '/api/webhooks', {
      url: WEBHOOK_URL,
      secret: WEBHOOK_SECRET,
    });
    expect(again.status).toBe(201);
    expect(JSON.parse(again.body)).not.toHaveProperty('secret');
    expect(store.listWebhooks().filter((w) => w.url === WEBHOOK_URL)).toHaveLength(1);

    const rotatedSecret = 'nest-watcher-rotated';
    const rotated = await json(base, 'POST', '/api/webhooks', {
      url: WEBHOOK_URL,
      secret: rotatedSecret,
    });
    expect(rotated.status).toBe(201);
    expect(JSON.parse(rotated.body)).not.toHaveProperty('secret');
    expect(rotated.body).not.toContain(rotatedSecret);
    expect(store.getWebhook(body.id!)?.secret).toBe(rotatedSecret);
  });
});
