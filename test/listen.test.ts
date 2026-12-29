import request from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { createStore, type Store } from '../src/store.js';
import { buildApp, startServer, type AppDeps } from '../src/server.js';
import {
  defaultListenSet,
  MAINNET_USDB_TOKEN_IDENTIFIER,
  type ListenEntry,
  type ListenRow,
} from '../src/listen.js';

const API_KEY = 'test-key-test-key-1234';
const USDB = MAINNET_USDB_TOKEN_IDENTIFIER;

function json(
  base: string,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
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
          ...headers,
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

function wireListen(store: Store): {
  deps: Pick<
    AppDeps,
    'listListen' | 'replaceListen' | 'enableListen' | 'disableListen'
  >;
  snapshot: () => ListenRow[];
} {
  let listenSet: ListenRow[] = store.listEnabledListen();
  const reload = (): void => {
    listenSet = store.listEnabledListen();
  };
  return {
    snapshot: () => listenSet,
    deps: {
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
    },
  };
}

describe('listen API', () => {
  let store: Store;
  let server: Server;
  let base = '';
  let snapshot: () => ListenRow[];

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'watcher-listen-'));
    store = createStore(join(dir, 'test.db'), { usdbTokenId: USDB });
    const wired = wireListen(store);
    snapshot = wired.snapshot;
    const deps: AppDeps = {
      store,
      network: 'MAINNET',
      apiKey: API_KEY,
      feed: { isConnected: () => true, lastMessageAt: () => Date.now() },
      silenceMs: 60000,
      addAddress: async () => ({ ok: false as const, error: 'unused' }),
      removeAddress: () => false,
      sendTestWebhook: async () => true,
      listAddresses: () => [],
      listTransactions: () => [],
      addWebhook: () => ({ id: 1, url: 'u', secret: null, createdAt: '' }),
      removeWebhook: () => true,
      listWebhooks: () => [],
      ...wired.deps,
    };
    const app = buildApp(deps);
    server = startServer(app, 0);
    const addr = (server as unknown as { address: () => { port: number } }).address();
    const port = typeof addr === 'object' && addr ? addr.port : 3100;
    base = `http://127.0.0.1:${port}`;
    await new Promise((r) => setTimeout(r, 50));
  });

  beforeEach(async () => {
    await json(base, 'PUT', '/api/listen', { data: defaultListenSet(USDB) });
  });

  afterAll(() => {
    server.close();
    store.close();
  });

  it('requires an API key', async () => {
    const res = await json(base, 'GET', '/api/listen', undefined, { 'x-api-key': '' });
    expect(res.status).toBe(401);
  });

  it('seeds spark_to_spark and USDB token types on first boot', async () => {
    const res = await json(base, 'GET', '/api/listen');
    expect(res.status).toBe(200);
    const data = JSON.parse(res.body).data as ListenRow[];
    const expected = defaultListenSet(USDB).map((e) => ({ ...e, enabled: true }));
    expect(data).toEqual(expect.arrayContaining(expected));
    expect(data).toHaveLength(3);
    expect(data.some((r) => r.type === 'token_transfer' && r.tokenAddress === null)).toBe(
      false,
    );
    expect(snapshot()).toEqual(data);
  });

  it('does not re-seed after the table already has rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'watcher-listen-reopen-'));
    const path = join(dir, 'test.db');
    const first = createStore(path, { usdbTokenId: USDB });
    first.disableListen({ type: 'spark_to_spark', tokenAddress: null });
    first.close();
    const second = createStore(path, { usdbTokenId: USDB });
    try {
      const enabled = second.listEnabledListen();
      expect(enabled.some((r) => r.type === 'spark_to_spark')).toBe(false);
      expect(second.listListen()).toHaveLength(3);
    } finally {
      second.close();
    }
  });

  it('enables a type without restart and reloads the in-memory set', async () => {
    const posted = await json(base, 'POST', '/api/listen', {
      type: 'lightning_to_spark',
    });
    expect(posted.status).toBe(201);
    expect(JSON.parse(posted.body)).toMatchObject({
      type: 'lightning_to_spark',
      tokenAddress: null,
      enabled: true,
    });

    const listed = await json(base, 'GET', '/api/listen');
    const data = JSON.parse(listed.body).data as ListenRow[];
    expect(data.some((r) => r.type === 'lightning_to_spark')).toBe(true);
    expect(snapshot().some((r) => r.type === 'lightning_to_spark')).toBe(true);
  });

  it('disables a type without restart', async () => {
    const posted = await json(base, 'POST', '/api/listen', {
      type: 'lightning_to_spark',
    });
    expect(posted.status).toBe(201);

    const deleted = await json(base, 'DELETE', '/api/listen', {
      type: 'lightning_to_spark',
    });
    expect(deleted.status).toBe(200);

    const listed = await json(base, 'GET', '/api/listen');
    const data = JSON.parse(listed.body).data as ListenRow[];
    expect(data.some((r) => r.type === 'lightning_to_spark')).toBe(false);
    expect(snapshot().some((r) => r.type === 'lightning_to_spark')).toBe(false);
  });

  it('rejects a token type with no tokenAddress', async () => {
    const res = await json(base, 'POST', '/api/listen', { type: 'token_transfer' });
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/tokenAddress/);
  });

  it('PUT replaces the enabled set', async () => {
    const put = await json(base, 'PUT', '/api/listen', {
      data: [{ type: 'spark_to_spark' }],
    });
    expect(put.status).toBe(200);
    const data = JSON.parse(put.body).data as ListenRow[];
    expect(data).toEqual([
      { type: 'spark_to_spark', tokenAddress: null, enabled: true },
    ]);
    expect(snapshot()).toEqual(data);
  });

  it('disables one type plus tokenAddress', async () => {
    await json(base, 'POST', '/api/listen', {
      type: 'token_transfer',
      tokenAddress: USDB,
    });
    const deleted = await json(
      base,
      'DELETE',
      `/api/listen?type=token_transfer&tokenAddress=${encodeURIComponent(USDB)}`,
    );
    expect(deleted.status).toBe(200);
    const listed = await json(base, 'GET', '/api/listen');
    const data = JSON.parse(listed.body).data as ListenRow[];
    expect(
      data.some((r) => r.type === 'token_transfer' && r.tokenAddress === USDB),
    ).toBe(false);
  });
});
