import request from 'node:http';
import express from 'express';
import { buildApp, startServer, timingSafeEq, type AppDeps } from '../src/server.js';
import type { Server } from 'node:http';

const deps: AppDeps = {
  store: {
    addWatched: () => ({
      id: 1, canonical: 'c', address: 'a', display: 'a', label: null, createdAt: '',
    }),
    removeWatched: () => true,
    removeWatchedByAddress: () => true,
    listWatched: () => [],
    getWatched: () => null,
    watchedMap: () => new Map(),
    insertTx: () => true,
    getTx: () => null,
    markTxLive: () => false,
    markTxPrivate: () => false,
    listTransactions: () => [],
    countTransactions: () => 0,
    lastTxAt: () => null,
    addWebhook: () => ({ id: 1, url: 'u', createdAt: '' }),
    removeWebhook: () => true,
    listWebhooks: () => [{ id: 1, url: 'u', createdAt: '' }],
    logDelivery: () => {},
    enqueueOutbox: () => true,
    listDueOutbox: () => [],
    listOutbox: () => [],
    markOutboxDelivered: () => {},
    markOutboxDropped: () => {},
    markOutboxRetry: () => {},
    getWebhook: () => null,
    cacheToken: () => {},
    getToken: () => null,
    applyTokenDecimals: () => {},
    stats: () => ({ watched: 0, txs: 0, liveTxs: 0, webhooks: 1 }),
    listListen: () => [],
    listEnabledListen: () => [],
    enableListen: (entry) => ({ ...entry, enabled: true }),
    disableListen: () => 0,
    replaceListen: () => [],
    close: () => {},
  },
  network: 'MAINNET',
  apiKey: 'test-key-test-key-1234',
  feed: { isConnected: () => true, lastMessageAt: () => Date.now() },
  silenceMs: 60000,
  addAddress: async (address: string) => {
    // Mirror main.ts validation so the API test can exercise the 400 path.
    if (!/^(sp|spark)(rt)?1[0-9a-z]+$/i.test(address)) {
      return { ok: false as const, error: 'not a valid Spark address for this network' };
    }
    return {
      ok: true as const,
      watched: { id: 1, address, display: address, label: null },
      backfill: { fetched: 0, inserted: 0, pages: 0 },
    };
  },
  removeAddress: () => false,
  sendTestWebhook: async () => true,
  listAddresses: () => [],
  listTransactions: () => [],
  addWebhook: () => ({ id: 1, url: 'u', createdAt: '' }),
  removeWebhook: () => true,
  listWebhooks: () => [{ id: 1, url: 'u', createdAt: '' }],
  listListen: () => [],
  replaceListen: () => [],
  enableListen: (entry) => ({ ...entry, enabled: true }),
  disableListen: () => 0,
};

let server: Server;
let base = '';

beforeAll(async () => {
  const app = buildApp(deps);
  server = startServer(app, 0);
  const addr = (server as unknown as { address: () => { port: number } }).address();
  const port = typeof addr === 'object' && addr ? addr.port : 3100;
  base = `http://127.0.0.1:${port}`;
  await new Promise((r) => setTimeout(r, 50));
});

afterAll(() => server.close());

const get = (path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; body: string }>((resolve) => {
    const req = request.get(`${base}${path}`, { headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.end();
  });

describe('http surface', () => {
  it('healthz is open and reports feed state', async () => {
    const res = await get('/healthz');
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('ok');
    expect(body.watched).toBe(0);
  });

  it('requires an API key on /api/*', async () => {
    const res = await get('/api/stats');
    expect(res.status).toBe(401);
    const ok = await get('/api/stats', { 'x-api-key': 'test-key-test-key-1234' });
    expect(ok.status).toBe(200);
    const bearer = await get('/api/stats', { authorization: 'Bearer test-key-test-key-1234' });
    expect(bearer.status).toBe(200);
  });

  it('rejects API keys whose length differs from the configured key', async () => {
    const short = await get('/api/stats', { 'x-api-key': 'short' });
    expect(short.status).toBe(401);
    const long = await get('/api/stats', {
      'x-api-key': 'test-key-test-key-1234-and-then-some-more',
    });
    expect(long.status).toBe(401);
    const sameLen = await get('/api/stats', { 'x-api-key': 'xxxx-key-test-key-1234' });
    expect(sameLen.status).toBe(401);
  });

  it('rejects a bad address add with 400', async () => {
    const req = request.request(
      `${base}/api/addresses`,
      { method: 'POST', headers: { 'x-api-key': 'test-key-test-key-1234', 'content-type': 'application/json' } },
      (res) => {},
    );
    const result = await new Promise<{ status: number; body: string }>((resolve) => {
      req.on('response', (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      });
      req.end(JSON.stringify({ address: 'definitely-not-spark' }));
    });
    expect(result.status).toBe(400);
    expect(JSON.parse(result.body).error).toContain('not a valid Spark address');
  });

  it('validates webhook url and body', async () => {
    const post = (payload: string) =>
      new Promise<{ status: number }>((resolve) => {
        const req = request.request(
          `${base}/api/webhooks`,
          { method: 'POST', headers: { 'x-api-key': 'test-key-test-key-1234', 'content-type': 'application/json' } },
          () => {},
        );
        req.on('response', (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
        });
        req.end(payload);
      });
    expect((await post(JSON.stringify({ url: 'ftp://x', secret: 'sixteen-chars-ok' }))).status).toBe(400);
    expect((await post(JSON.stringify({ url: 'https://example.com/hook' }))).status).toBe(400);
    expect((await post(JSON.stringify({ url: 'https://example.com/hook', secret: 'short' }))).status).toBe(400);
    expect((await post(JSON.stringify({ url: 'https://example.com/hook', secret: 'sixteen-chars-ok' }))).status).toBe(201);
  });

  it('rejects loopback, private, metadata, and http webhook URLs', async () => {
    const post = (payload: string) =>
      new Promise<{ status: number }>((resolve) => {
        const req = request.request(
          `${base}/api/webhooks`,
          { method: 'POST', headers: { 'x-api-key': 'test-key-test-key-1234', 'content-type': 'application/json' } },
          () => {},
        );
        req.on('response', (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
        });
        req.end(payload);
      });
    const secret = 'sixteen-chars-ok';
    const blocked = [
      'http://example.com/hook',
      'https://127.0.0.1/hook',
      'https://localhost/hook',
      'https://[::1]/hook',
      'https://10.0.0.1/hook',
      'https://192.168.1.9/hook',
      'https://172.16.0.4/hook',
      'https://169.254.169.254/latest/meta-data',
      'https://100.64.0.1/hook',
      'http://127.0.0.1/hook',
    ];
    for (const url of blocked) {
      expect((await post(JSON.stringify({ url, secret }))).status).toBe(400);
    }
  });
});

describe('webhook allowlist', () => {
  let allowed: Server;
  let allowedBase = '';
  const nestUrl = 'https://api-dev.zappi.money/api/webhooks/watcher';

  beforeAll(async () => {
    const app = buildApp({
      ...deps,
      webhookUrlPolicy: {
        allowLocalHttp: false,
        allowlist: [nestUrl],
      },
    });
    allowed = startServer(app, 0);
    const addr = (allowed as unknown as { address: () => { port: number } }).address();
    const port = typeof addr === 'object' && addr ? addr.port : 3100;
    allowedBase = `http://127.0.0.1:${port}`;
    await new Promise((r) => setTimeout(r, 50));
  });

  afterAll(() => allowed.close());

  const post = (payload: string) =>
    new Promise<{ status: number }>((resolve) => {
      const req = request.request(
        `${allowedBase}/api/webhooks`,
        {
          method: 'POST',
          headers: { 'x-api-key': 'test-key-test-key-1234', 'content-type': 'application/json' },
        },
        () => {},
      );
      req.on('response', (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
      });
      req.end(payload);
    });

  it('accepts the Nest HTTPS URL and rejects a URL outside the allowlist', async () => {
    const secret = 'sixteen-chars-ok';
    expect((await post(JSON.stringify({ url: nestUrl, secret }))).status).toBe(201);
    expect(
      (await post(JSON.stringify({ url: 'https://example.com/hook', secret }))).status,
    ).toBe(400);
  });
});

describe('express import', () => {
  it('buildApp returns an express app', () => {
    expect(typeof (buildApp(deps) as unknown as express.Express).listen).toBe('function');
  });
});

describe('timingSafeEq', () => {
  it('matches equal strings and rejects different lengths without throwing', () => {
    expect(timingSafeEq('test-key-test-key-1234', 'test-key-test-key-1234')).toBe(true);
    expect(timingSafeEq('short', 'test-key-test-key-1234')).toBe(false);
    expect(timingSafeEq('test-key-test-key-1234-extra', 'test-key-test-key-1234')).toBe(false);
    expect(timingSafeEq('', 'test-key-test-key-1234')).toBe(false);
  });
});

describe('mini UI key storage', () => {
  it('does not persist the API key in browser storage', async () => {
    const res = await get('/');
    expect(res.status).toBe(200);
    expect(res.body).toContain("try { localStorage.removeItem('watcher_api_key'); }");
    expect(res.body).not.toMatch(/localStorage\.(get|set)Item/);
    expect(res.body).not.toMatch(/sessionStorage/);
    expect(res.body).toContain('kept for this page only');
    expect(res.body).not.toContain('stored in localStorage only');
  });
});

describe('api auth failure limit', () => {
  let limited: Server;
  let limitedBase = '';

  beforeAll(async () => {
    const app = buildApp({
      ...deps,
      authFailLimit: { maxFailures: 3, windowMs: 60_000 },
    });
    limited = startServer(app, 0);
    const addr = (limited as unknown as { address: () => { port: number } }).address();
    const port = typeof addr === 'object' && addr ? addr.port : 3100;
    limitedBase = `http://127.0.0.1:${port}`;
    await new Promise((r) => setTimeout(r, 50));
  });

  afterAll(() => limited.close());

  const limitedGet = (path: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: string }>((resolve) => {
      const req = request.get(`${limitedBase}${path}`, { headers }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      });
      req.end();
    });

  it('rejects repeated bad API keys and still allows a valid key and /healthz', async () => {
    const bad = { 'x-api-key': 'wrong-key-wrong-key-xxxx' };
    expect((await limitedGet('/api/stats', bad)).status).toBe(401);
    expect((await limitedGet('/api/stats', bad)).status).toBe(401);
    expect((await limitedGet('/api/stats', bad)).status).toBe(401);
    const blocked = await limitedGet('/api/stats', bad);
    expect(blocked.status).toBe(429);
    expect(JSON.parse(blocked.body).error).toBe('too many requests');
    expect(blocked.body).not.toContain('wrong-key-wrong-key-xxxx');
    expect(blocked.body).not.toContain(deps.apiKey);

    const ok = await limitedGet('/api/stats', { 'x-api-key': deps.apiKey });
    expect(ok.status).toBe(200);

    const health = await limitedGet('/healthz');
    expect(health.status).toBe(200);
    expect(JSON.parse(health.body).status).toBe('ok');
  });
});
