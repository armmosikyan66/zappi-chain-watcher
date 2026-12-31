import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NormalizedTx } from './feed-message.js';
import type { Direction, OutboxRow, Store, Webhook } from './store.js';
import { postPinnedWebhook } from './webhook-post.js';
import {
  resolveSafeWebhookTarget,
  WebhookUrlRejected,
  type WebhookUrlPolicy,
} from './webhook-url.js';

export type WebhookPayload = {
  v: 1;
  kind: 'transaction' | 'test';
  network: string;
  address: string;
  direction: 'incoming' | 'outgoing' | 'internal';
  transaction: Record<string, unknown>;
  deliveredAt: string;
};

// Live hint Nest re-reads from Spark. Amounts are informational only.
export function buildLiveTransactionPayload(opts: {
  network: string;
  address: string;
  direction: Direction;
  tx: NormalizedTx;
  deliveredAt?: string;
}): WebhookPayload {
  return {
    v: 1,
    kind: 'transaction',
    network: opts.network,
    address: opts.address,
    direction: opts.direction,
    transaction: {
      id: opts.tx.id,
      type: opts.tx.type,
      status: opts.tx.status,
      amountSats: opts.tx.amountSats,
      tokenAddress: opts.tx.tokenAddress,
      tokenAmount: opts.tx.tokenAmount,
      from: opts.tx.fromIdentifier ?? opts.tx.fromPubkey,
      to: opts.tx.toIdentifier ?? opts.tx.toPubkey,
      bitcoinTxid: opts.tx.bitcoinTxid,
      updatedAt: opts.tx.updatedAt,
      processedAt: opts.tx.processedAt,
    },
    deliveredAt: opts.deliveredAt ?? new Date().toISOString(),
  };
}

// HMAC-SHA256(secret, timestamp + '.' + rawBody). Timestamp is unix seconds.
export function signPayload(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export function verifySignature(
  secret: string,
  timestamp: string,
  body: string,
  header: string,
): boolean {
  const expected = Buffer.from(signPayload(secret, timestamp, body));
  const got = Buffer.from(header);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

export function unixSeconds(now: Date = new Date()): string {
  return String(Math.floor(now.getTime() / 1000));
}

export type DispatcherOptions = {
  store: Store;
  timeoutMs: number;
  attempts: number;
  fetchFn?: typeof fetch;
  webhookUrlPolicy?: WebhookUrlPolicy;
  onDone?: (webhookId: number, txId: string, ok: boolean, error: string | null) => void;
};

type FetchFn = typeof fetch;

export type OutboxWorkerOptions = {
  store: Store;
  timeoutMs: number;
  fetchFn?: typeof fetch;
  webhookUrlPolicy?: WebhookUrlPolicy;
  intervalMs?: number;
  now?: () => Date;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function outboxBackoffMs(attempts: number): number {
  const exp = Math.min(6, Math.max(0, attempts));
  return Math.min(60_000, 1000 * 2 ** exp);
}

// 401 retries like 503 so a Nest timestamp-skew reject is not dropped.
// Cap the 401 window so a permanently wrong secret cannot pin the outbox.
export const OUTBOX_401_RETRY_MS = 24 * 60 * 60 * 1000;

export function classifyWebhookStatus(
  status: number,
): 'delivered' | 'dropped' | 'retry' {
  if (status >= 200 && status < 300) return 'delivered';
  if (status === 400) return 'dropped';
  return 'retry';
}

export function shouldDropUnauthorized(
  createdAt: string,
  now: Date,
): boolean {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return false;
  return now.getTime() - created >= OUTBOX_401_RETRY_MS;
}

const defaultWebhookUrlPolicy: WebhookUrlPolicy = { allowLocalHttp: false };

async function postOnce(
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number,
  fetchFn: FetchFn | undefined,
  policy: WebhookUrlPolicy,
): Promise<number> {
  const target = await resolveSafeWebhookTarget(url, policy);
  if (!fetchFn) {
    return postPinnedWebhook(target, body, headers, timeoutMs);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json', ...headers },
      signal: controller.signal,
      redirect: 'manual',
    });
    return res.status;
  } finally {
    clearTimeout(timer);
  }
}

function webhookHeaders(
  webhook: Webhook,
  payloadKind: string,
  network: string,
  body: string,
  timestamp: string,
): Record<string, string> | null {
  if (!webhook.secret) return null;
  return {
    'x-watcher-event': payloadKind,
    'x-watcher-network': network,
    'x-watcher-timestamp': timestamp,
    'x-watcher-signature': signPayload(webhook.secret, timestamp, body),
  };
}

// One-shot POST used by the test-webhook button. Live deliveries go through the outbox.
export async function deliverWebhook(
  webhook: Webhook,
  payload: WebhookPayload,
  options: DispatcherOptions,
): Promise<boolean> {
  const fetchFn = options.fetchFn;
  const policy = options.webhookUrlPolicy ?? defaultWebhookUrlPolicy;
  const body = JSON.stringify(payload);
  const headers = webhookHeaders(
    webhook,
    payload.kind,
    payload.network,
    body,
    unixSeconds(),
  );
  if (!headers) {
    options.store.logDelivery({
      webhookId: webhook.id,
      txId: String((payload.transaction as { id?: unknown }).id ?? ''),
      ok: false,
      attempts: 0,
      lastError: 'webhook secret required',
    });
    return false;
  }

  let lastError: string | null = null;
  for (let attempt = 1; attempt <= options.attempts; attempt++) {
    try {
      const status = await postOnce(
        webhook.url,
        body,
        headers,
        options.timeoutMs,
        fetchFn,
        policy,
      );
      if (status >= 200 && status < 300) {
        options.store.logDelivery({
          webhookId: webhook.id,
          txId: String((payload.transaction as { id?: unknown }).id ?? ''),
          ok: true,
          attempts: attempt,
          lastError: null,
        });
        options.onDone?.(webhook.id, String((payload.transaction as { id?: unknown }).id ?? ''), true, null);
        return true;
      }
      lastError = `HTTP ${status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < options.attempts) await sleep(1000 * attempt);
  }
  options.store.logDelivery({
    webhookId: webhook.id,
    txId: String((payload.transaction as { id?: unknown }).id ?? ''),
    ok: false,
    attempts: options.attempts,
    lastError,
  });
  options.onDone?.(webhook.id, String((payload.transaction as { id?: unknown }).id ?? ''), false, lastError);
  return false;
}

export function enqueueLiveDeliveries(
  store: Store,
  payload: WebhookPayload,
  meta: { txId: string; status: string; address: string },
): number {
  const body = JSON.stringify(payload);
  let enqueued = 0;
  for (const webhook of store.listWebhooks()) {
    if (
      store.enqueueOutbox({
        webhookId: webhook.id,
        txId: meta.txId,
        status: meta.status,
        address: meta.address,
        payload: body,
      })
    ) {
      enqueued += 1;
    }
  }
  return enqueued;
}

async function deliverOutboxRow(
  store: Store,
  row: OutboxRow,
  timeoutMs: number,
  fetchFn: FetchFn | undefined,
  now: () => Date,
  policy: WebhookUrlPolicy,
): Promise<void> {
  const webhook = store.getWebhook(row.webhookId);
  if (!webhook) {
    store.markOutboxDropped(row.id, 'webhook removed');
    store.logDelivery({
      webhookId: row.webhookId,
      txId: row.txId,
      ok: false,
      attempts: row.attempts + 1,
      lastError: 'webhook removed',
    });
    return;
  }

  let payload: WebhookPayload;
  try {
    payload = JSON.parse(row.payload) as WebhookPayload;
  } catch {
    store.markOutboxDropped(row.id, 'invalid payload');
    return;
  }

  const headers = webhookHeaders(
    webhook,
    payload.kind,
    payload.network,
    row.payload,
    unixSeconds(now()),
  );
  if (!headers) {
    store.markOutboxDropped(row.id, 'webhook secret required');
    store.logDelivery({
      webhookId: webhook.id,
      txId: row.txId,
      ok: false,
      attempts: row.attempts + 1,
      lastError: 'webhook secret required',
    });
    return;
  }
  try {
    const status = await postOnce(
      webhook.url,
      row.payload,
      headers,
      timeoutMs,
      fetchFn,
      policy,
    );
    const outcome = classifyWebhookStatus(status);
    if (outcome === 'delivered') {
      store.markOutboxDelivered(row.id);
      store.logDelivery({
        webhookId: webhook.id,
        txId: row.txId,
        ok: true,
        attempts: row.attempts + 1,
        lastError: null,
      });
      return;
    }
    const unauthorizedExpired =
      status === 401 && shouldDropUnauthorized(row.createdAt, now());
    if (outcome === 'dropped' || unauthorizedExpired) {
      const error = `HTTP ${status}`;
      store.markOutboxDropped(row.id, error);
      store.logDelivery({
        webhookId: webhook.id,
        txId: row.txId,
        ok: false,
        attempts: row.attempts + 1,
        lastError: error,
      });
      return;
    }
    const error = `HTTP ${status}`;
    const next = new Date(now().getTime() + outboxBackoffMs(row.attempts)).toISOString();
    store.markOutboxRetry(row.id, error, next);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof WebhookUrlRejected && !error.retryable) {
      store.markOutboxDropped(row.id, message);
      store.logDelivery({
        webhookId: webhook.id,
        txId: row.txId,
        ok: false,
        attempts: row.attempts + 1,
        lastError: message,
      });
      return;
    }
    const next = new Date(now().getTime() + outboxBackoffMs(row.attempts)).toISOString();
    store.markOutboxRetry(row.id, message, next);
  }
}

export async function processOutbox(options: OutboxWorkerOptions): Promise<number> {
  const fetchFn = options.fetchFn;
  const now = options.now ?? (() => new Date());
  const policy = options.webhookUrlPolicy ?? defaultWebhookUrlPolicy;
  const due = options.store.listDueOutbox(now().toISOString());
  for (const row of due) {
    await deliverOutboxRow(options.store, row, options.timeoutMs, fetchFn, now, policy);
  }
  return due.length;
}

export function startOutboxWorker(options: OutboxWorkerOptions): { stop: () => void } {
  const intervalMs = options.intervalMs ?? 1000;
  let stopped = false;
  let ticking = false;

  const tick = async (): Promise<void> => {
    if (stopped || ticking) return;
    ticking = true;
    try {
      await processOutbox(options);
    } catch {
      // Keep the worker alive; the next tick retries pending rows.
    } finally {
      ticking = false;
    }
  };

  void tick();
  const timer = setInterval(() => {
    void tick();
  }, intervalMs);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

// Fire-and-forget helper kept for tests that still exercise direct dispatch.
export function dispatchToAll(
  webhooks: Webhook[],
  payload: WebhookPayload,
  options: DispatcherOptions,
): void {
  for (const webhook of webhooks) {
    void deliverWebhook(webhook, payload, options).catch(() => {});
  }
}
