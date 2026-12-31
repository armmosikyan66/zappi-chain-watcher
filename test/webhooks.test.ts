import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../src/store.js';
import {
  buildLiveTransactionPayload,
  classifyWebhookStatus,
  deliverWebhook,
  enqueueLiveDeliveries,
  OUTBOX_401_RETRY_MS,
  processOutbox,
  signPayload,
  verifySignature,
} from '../src/webhooks.js';
import type { NormalizedTx } from '../src/feed-message.js';
import { canonicalKey } from '../src/address.js';

const payload = {
  v: 1 as const,
  kind: 'transaction' as const,
  network: 'MAINNET',
  address: 'spark1test',
  direction: 'incoming' as const,
  transaction: { id: 'tx-1', type: 'spark_to_spark', status: 'sent' },
  deliveredAt: '2026-12-28T08:00:00.000Z',
};

const webhookUrlPolicy = {
  allowLocalHttp: false,
  lookup: async () => ['1.1.1.1'],
};

const A_SPARK = 'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn';

function tmpDb() {
  return join(mkdtempSync(join(tmpdir(), 'wh-')), 't.db');
}

function tmpStore() {
  return createStore(tmpDb());
}

describe('live payload', () => {
  it('keeps v:1 watched address, direction, and transaction hint fields', () => {
    const tx: NormalizedTx = {
      id: 'tx-usdb',
      network: 'MAINNET',
      type: 'token_transfer',
      status: 'confirmed',
      amountSats: null,
      tokenAmount: '1000000',
      tokenAddress: 'btkn1usdb',
      fromIdentifier: 'sp1from',
      fromPubkey: null,
      toIdentifier: 'spark1to',
      toPubkey: null,
      bitcoinTxid: null,
      isPrivate: false,
      tokenIoDetails: null,
      updatedAt: '2026-12-28T08:01:15.516473Z',
      processedAt: '2026-12-28T08:01:16.140837Z',
    };
    const built = buildLiveTransactionPayload({
      network: 'MAINNET',
      address: 'spark1watched',
      direction: 'incoming',
      tx,
      deliveredAt: '2026-12-28T08:01:16.200Z',
    });
    expect(built).toEqual({
      v: 1,
      kind: 'transaction',
      network: 'MAINNET',
      address: 'spark1watched',
      direction: 'incoming',
      transaction: {
        id: 'tx-usdb',
        type: 'token_transfer',
        status: 'confirmed',
        amountSats: null,
        tokenAddress: 'btkn1usdb',
        tokenAmount: '1000000',
        from: 'sp1from',
        to: 'spark1to',
        bitcoinTxid: null,
        updatedAt: '2026-12-28T08:01:15.516473Z',
        processedAt: '2026-12-28T08:01:16.140837Z',
      },
      deliveredAt: '2026-12-28T08:01:16.200Z',
    });
  });
});

describe('signature', () => {
  it('signs timestamp plus raw body and verifies', () => {
    const sig = signPayload('secret-secret-secret', '1700000000', '{"a":1}');
    expect(sig.startsWith('sha256=')).toBe(true);
    expect(verifySignature('secret-secret-secret', '1700000000', '{"a":1}', sig)).toBe(true);
  });

  it('rejects a wrong secret, timestamp, or tampered body', () => {
    const sig = signPayload('secret-secret-secret', '1700000000', '{"a":1}');
    expect(verifySignature('wrong-wrong-wrong-12', '1700000000', '{"a":1}', sig)).toBe(false);
    expect(verifySignature('secret-secret-secret', '1700000001', '{"a":1}', sig)).toBe(false);
    expect(verifySignature('secret-secret-secret', '1700000000', '{"a":2}', sig)).toBe(false);
    expect(verifySignature('secret-secret-secret', '1700000000', '{"a":1}', 'sha256=deadbeef')).toBe(false);
  });
});

describe('classifyWebhookStatus', () => {
  it('delivers 2xx, drops 400, retries 401, 503 and 5xx', () => {
    expect(classifyWebhookStatus(200)).toBe('delivered');
    expect(classifyWebhookStatus(204)).toBe('delivered');
    expect(classifyWebhookStatus(400)).toBe('dropped');
    expect(classifyWebhookStatus(401)).toBe('retry');
    expect(classifyWebhookStatus(503)).toBe('retry');
    expect(classifyWebhookStatus(500)).toBe('retry');
  });
});

describe('deliverWebhook', () => {
  it('posts a signed payload and logs the delivery', async () => {
    const store = tmpStore();
    const seen: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      seen.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body),
      });
      expect(init?.redirect).toBe('manual');
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;

    try {
      const created = store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const hook = store.getWebhook(created.id);
      expect(hook?.secret).toBe('topsecret-topsecret');
      const ok = await deliverWebhook(hook!, payload, {
        store,
        timeoutMs: 1000,
        attempts: 1,
        fetchFn,
        webhookUrlPolicy,
      });
      expect(ok).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0]!.url).toBe('https://receiver.example/hook');
      const timestamp = seen[0]!.headers['x-watcher-timestamp'];
      expect(timestamp).toMatch(/^\d+$/);
      expect(seen[0]!.headers['x-watcher-event']).toBe('transaction');
      expect(seen[0]!.headers['x-watcher-network']).toBe('MAINNET');
      expect(seen[0]!.headers['x-watcher-signature']).toBe(
        signPayload('topsecret-topsecret', timestamp!, seen[0]!.body),
      );
      expect(JSON.parse(seen[0]!.body).transaction.id).toBe('tx-1');
    } finally {
      store.close();
    }
  });

  it('does not follow a redirect on a test POST', async () => {
    const store = tmpStore();
    let calls = 0;
    try {
      const created = store.addWebhook(
        'https://receiver.example/hook',
        'topsecret-topsecret',
      );
      const hook = store.getWebhook(created.id);
      const ok = await deliverWebhook(hook!, payload, {
        store,
        timeoutMs: 1000,
        attempts: 1,
        webhookUrlPolicy,
        fetchFn: (async (_url: string, init?: RequestInit) => {
          calls += 1;
          expect(init?.redirect).toBe('manual');
          return new Response('', {
            status: 302,
            headers: { location: 'http://127.0.0.1/latest/meta-data' },
          });
        }) as unknown as typeof fetch,
      });
      expect(ok).toBe(false);
      expect(calls).toBe(1);
    } finally {
      store.close();
    }
  });
});

describe('webhook outbox', () => {
  it('enqueues one delivery per live id/status/address and ignores duplicates', () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      expect(
        enqueueLiveDeliveries(store, payload, {
          txId: 'tx-1',
          status: 'sent',
          address: 'spark1test',
        }),
      ).toBe(1);
      expect(
        enqueueLiveDeliveries(store, payload, {
          txId: 'tx-1',
          status: 'sent',
          address: 'spark1test',
        }),
      ).toBe(0);
      expect(
        enqueueLiveDeliveries(
          store,
          { ...payload, transaction: { ...payload.transaction, status: 'confirmed' } },
          { txId: 'tx-1', status: 'confirmed', address: 'spark1test' },
        ),
      ).toBe(1);
      expect(store.listOutbox('pending')).toHaveLength(2);
    } finally {
      store.close();
    }
  });

  it('does not enqueue when REST backfill inserts a row', () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      const canonical = canonicalKey(A_SPARK, null, 'MAINNET')!;
      const w = store.addWatched({
        canonical,
        address: A_SPARK,
        display: A_SPARK,
        label: null,
      });
      store.insertTx({
        id: 'rest-1',
        status: 'confirmed',
        addressId: w.id,
        direction: 'incoming',
        type: 'spark_to_spark',
        amountSats: '1',
        tokenAddress: null,
        tokenAmount: null,
        tokenDecimals: null,
        valueUsd: null,
        fromIdentifier: null,
        toIdentifier: null,
        bitcoinTxid: null,
        txTime: null,
        source: 'rest',
      });
      expect(store.listOutbox()).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it('marks 2xx delivered, keeps 401 pending, and drops 400', async () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-ok',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async () => new Response('ok', { status: 200 })) as unknown as typeof fetch,
      });
      expect(store.listOutbox('delivered')).toHaveLength(1);

      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-401',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async () => new Response('no', { status: 401 })) as unknown as typeof fetch,
      });
      const pending401 = store.listOutbox('pending');
      expect(pending401).toHaveLength(1);
      expect(pending401[0]!.txId).toBe('tx-401');
      expect(pending401[0]!.attempts).toBe(1);
      expect(pending401[0]!.lastError).toBe('HTTP 401');
      expect(store.listDueOutbox(new Date().toISOString())).toHaveLength(0);

      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-400',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async () => new Response('bad', { status: 400 })) as unknown as typeof fetch,
      });
      expect(store.listOutbox('dropped')).toHaveLength(1);
      expect(store.listOutbox('dropped')[0]!.lastError).toBe('HTTP 400');
      expect(store.listOutbox('pending')).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('drops a 401 after the retry cap so a wrong secret cannot pin the outbox', async () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-401-cap',
        status: 'sent',
        address: 'spark1test',
      });
      const later = () => new Date(Date.now() + OUTBOX_401_RETRY_MS + 1000);
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        now: later,
        fetchFn: (async () => new Response('no', { status: 401 })) as unknown as typeof fetch,
      });
      expect(store.listOutbox('dropped')).toHaveLength(1);
      expect(store.listOutbox('dropped')[0]!.lastError).toBe('HTTP 401');
      expect(store.listOutbox('pending')).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it('signs the next delivery with a re-POSTed secret', async () => {
    const store = tmpStore();
    const seen: Array<{ headers: Record<string, string>; body: string }> = [];
    try {
      store.addWebhook('https://receiver.example/hook', 'oldsecret-oldsecret');
      const rotated = store.addWebhook(
        'https://receiver.example/hook',
        'newsecret-newsecret',
      );
      expect(rotated).not.toHaveProperty('secret');
      expect(store.getWebhook(rotated.id)?.secret).toBe('newsecret-newsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-rotate',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async (_url: string, init?: RequestInit) => {
          seen.push({
            headers: (init?.headers ?? {}) as Record<string, string>,
            body: String(init?.body),
          });
          return new Response('ok', { status: 200 });
        }) as unknown as typeof fetch,
      });
      expect(seen).toHaveLength(1);
      const timestamp = seen[0]!.headers['x-watcher-timestamp']!;
      expect(seen[0]!.headers['x-watcher-signature']).toBe(
        signPayload('newsecret-newsecret', timestamp, seen[0]!.body),
      );
      expect(seen[0]!.headers['x-watcher-signature']).not.toBe(
        signPayload('oldsecret-oldsecret', timestamp, seen[0]!.body),
      );
      expect(store.listOutbox('delivered')).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('requeues a dropped 401 row after the webhook secret changes', async () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'oldsecret-oldsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-401-requeue',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        now: () => new Date(Date.now() + OUTBOX_401_RETRY_MS + 1000),
        fetchFn: (async () => new Response('no', { status: 401 })) as unknown as typeof fetch,
      });
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-400-stay',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async () => new Response('bad', { status: 400 })) as unknown as typeof fetch,
      });
      expect(store.listOutbox('dropped')).toHaveLength(2);

      store.addWebhook('https://receiver.example/hook', 'oldsecret-oldsecret');
      expect(
        store.listOutbox('dropped').filter((row) => row.lastError === 'HTTP 401'),
      ).toHaveLength(1);

      store.addWebhook('https://receiver.example/hook', 'newsecret-newsecret');
      const pending = store.listOutbox('pending');
      expect(pending).toHaveLength(1);
      expect(pending[0]!.txId).toBe('tx-401-requeue');
      expect(pending[0]!.lastError).toBe('HTTP 401');
      expect(store.listOutbox('dropped')).toHaveLength(1);
      expect(store.listOutbox('dropped')[0]!.lastError).toBe('HTTP 400');
    } finally {
      store.close();
    }
  });

  it('retries 503 and 5xx and keeps the row pending', async () => {
    const store = tmpStore();
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-503',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async () => new Response('later', { status: 503 })) as unknown as typeof fetch,
      });
      const pending = store.listOutbox('pending');
      expect(pending).toHaveLength(1);
      expect(pending[0]!.attempts).toBe(1);
      expect(pending[0]!.lastError).toBe('HTTP 503');
      expect(store.listDueOutbox(new Date().toISOString())).toHaveLength(0);

      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-500',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch,
      });
      expect(store.listOutbox('pending')).toHaveLength(2);
      expect(
        store.listOutbox('pending').some((row) => row.lastError === 'HTTP 500'),
      ).toBe(true);
    } finally {
      store.close();
    }
  });

  it('sends a fresh timestamped HMAC on outbox delivery', async () => {
    const store = tmpStore();
    const seen: Array<{ headers: Record<string, string>; body: string }> = [];
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-hmac',
        status: 'sent',
        address: 'spark1test',
      });
      const before = Math.floor(Date.now() / 1000);
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async (_url: string, init?: RequestInit) => {
          seen.push({
            headers: (init?.headers ?? {}) as Record<string, string>,
            body: String(init?.body),
          });
          expect(init?.redirect).toBe('manual');
          return new Response('ok', { status: 200 });
        }) as unknown as typeof fetch,
      });
      const after = Math.floor(Date.now() / 1000);
      expect(seen).toHaveLength(1);
      const timestamp = seen[0]!.headers['x-watcher-timestamp']!;
      expect(Number(timestamp)).toBeGreaterThanOrEqual(before);
      expect(Number(timestamp)).toBeLessThanOrEqual(after);
      expect(seen[0]!.headers['x-watcher-event']).toBe('transaction');
      expect(seen[0]!.headers['x-watcher-network']).toBe('MAINNET');
      expect(seen[0]!.headers['x-watcher-signature']).toBe(
        signPayload('topsecret-topsecret', timestamp, seen[0]!.body),
      );
      expect(store.listOutbox('delivered')).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('resumes pending rows after restart', async () => {
    const path = tmpDb();
    const first = createStore(path);
    first.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
    enqueueLiveDeliveries(first, payload, {
      txId: 'tx-restart',
      status: 'sent',
      address: 'spark1test',
    });
    expect(first.listOutbox('pending')).toHaveLength(1);
    first.close();

    const second = createStore(path);
    try {
      expect(second.listOutbox('pending')).toHaveLength(1);
      await processOutbox({
        store: second,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async () => new Response('ok', { status: 200 })) as unknown as typeof fetch,
      });
      expect(second.listOutbox('delivered')).toHaveLength(1);
      expect(second.listOutbox('pending')).toHaveLength(0);
    } finally {
      second.close();
    }
  });

  it('does not follow redirects and treats 3xx as a failed delivery', async () => {
    const store = tmpStore();
    let calls = 0;
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-302',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy,
        fetchFn: (async (_url: string, init?: RequestInit) => {
          calls += 1;
          expect(init?.redirect).toBe('manual');
          return new Response('', {
            status: 302,
            headers: { location: 'http://127.0.0.1/latest/meta-data' },
          });
        }) as unknown as typeof fetch,
      });
      expect(calls).toBe(1);
      expect(store.listOutbox('pending')).toHaveLength(1);
      expect(store.listOutbox('pending')[0]!.lastError).toBe('HTTP 302');
    } finally {
      store.close();
    }
  });

  it('re-checks DNS at send time and drops a rebound private address', async () => {
    const store = tmpStore();
    let fetched = 0;
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-rebind',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy: {
          allowLocalHttp: false,
          lookup: async () => ['127.0.0.1'],
        },
        fetchFn: (async () => {
          fetched += 1;
          return new Response('ok', { status: 200 });
        }) as unknown as typeof fetch,
      });
      expect(fetched).toBe(0);
      expect(store.listOutbox('dropped')).toHaveLength(1);
      expect(store.listOutbox('dropped')[0]!.lastError).toBe('webhook url is not allowed');
    } finally {
      store.close();
    }
  });

  it('connects to the address checked and ignores a later private lookup', async () => {
    const seen: Array<{ host: string | undefined; url: string | undefined }> = [];
    const server = createServer((req, res) => {
      seen.push({ host: req.headers.host, url: req.url });
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (server.address() as { port: number }).port;
    const store = tmpStore();
    let lookups = 0;
    try {
      store.addWebhook(`http://localhost:${port}/hook`, 'topsecret-topsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-pin',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy: {
          allowLocalHttp: true,
          lookup: async () => {
            lookups += 1;
            return lookups === 1 ? ['127.0.0.1'] : ['10.0.0.1'];
          },
        },
      });
      expect(lookups).toBe(1);
      expect(seen).toHaveLength(1);
      expect(seen[0]!.host).toBe(`localhost:${port}`);
      expect(seen[0]!.url).toBe('/hook');
      expect(store.listOutbox('delivered')).toHaveLength(1);
    } finally {
      store.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it('does not follow redirects on the pinned connect path', async () => {
    let calls = 0;
    const server = createServer((_req, res) => {
      calls += 1;
      res.writeHead(302, { location: 'http://127.0.0.1/latest/meta-data' });
      res.end();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (server.address() as { port: number }).port;
    const store = tmpStore();
    try {
      store.addWebhook(`http://127.0.0.1:${port}/hook`, 'topsecret-topsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-pin-302',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy: { allowLocalHttp: true },
      });
      expect(calls).toBe(1);
      expect(store.listOutbox('pending')).toHaveLength(1);
      expect(store.listOutbox('pending')[0]!.lastError).toBe('HTTP 302');
    } finally {
      store.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it('drops a delivery whose URL is outside the allowlist', async () => {
    const store = tmpStore();
    let fetched = 0;
    try {
      store.addWebhook('https://receiver.example/hook', 'topsecret-topsecret');
      enqueueLiveDeliveries(store, payload, {
        txId: 'tx-allowlist',
        status: 'sent',
        address: 'spark1test',
      });
      await processOutbox({
        store,
        timeoutMs: 1000,
        webhookUrlPolicy: {
          allowLocalHttp: false,
          allowlist: ['https://api-dev.zappi.money/api/webhooks/watcher'],
          lookup: async () => ['1.1.1.1'],
        },
        fetchFn: (async () => {
          fetched += 1;
          return new Response('ok', { status: 200 });
        }) as unknown as typeof fetch,
      });
      expect(fetched).toBe(0);
      expect(store.listOutbox('dropped')).toHaveLength(1);
      expect(store.listOutbox('dropped')[0]!.lastError).toBe('webhook url is not allowed');
    } finally {
      store.close();
    }
  });

  it('does not POST a test payload to a loopback URL', async () => {
    const store = tmpStore();
    let fetched = 0;
    try {
      const created = store.addWebhook('https://127.0.0.1/hook', 'topsecret-topsecret');
      const hook = store.getWebhook(created.id);
      expect(hook?.secret).toBe('topsecret-topsecret');
      const ok = await deliverWebhook(hook!, payload, {
        store,
        timeoutMs: 1000,
        attempts: 1,
        webhookUrlPolicy,
        fetchFn: (async () => {
          fetched += 1;
          return new Response('ok', { status: 200 });
        }) as unknown as typeof fetch,
      });
      expect(ok).toBe(false);
      expect(fetched).toBe(0);
    } finally {
      store.close();
    }
  });
});
