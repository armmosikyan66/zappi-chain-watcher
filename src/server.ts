import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { Direction, Store } from './store.js';
import type { BackfillResult } from './backfill.js';
import {
  normalizeListenEntry,
  type ListenEntry,
  type ListenRow,
} from './listen.js';
import {
  assertSafeWebhookUrl,
  WebhookUrlRejected,
  type WebhookUrlPolicy,
} from './webhook-url.js';
import {
  clientKey,
  createAuthFailLimiter,
  DEFAULT_AUTH_FAIL_LIMIT,
  type AuthFailLimit,
} from './auth-limit.js';

const here = dirname(fileURLToPath(import.meta.url));

function uiIndexPath(): string {
  // dist/ui is copied next to dist by the build; in dev it lives in src/ui.
  const candidates = [
    join(here, 'ui', 'index.html'),
    join(here, '..', 'src', 'ui', 'index.html'),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  return candidates[0]!;
}

export type AppDeps = {
  store: Store;
  network: string;
  apiKey: string;
  feed: { isConnected: () => boolean; lastMessageAt: () => number | null };
  silenceMs: number;
  addAddress: (
    address: string,
    label: string | null,
  ) => Promise<{ ok: true; watched: { id: number; address: string; display: string; label: string | null }; backfill: BackfillResult } | { ok: false; error: string }>;
  removeAddress: (address: string) => boolean;
  sendTestWebhook: (webhookId: number) => Promise<boolean>;
  listAddresses: () => Array<{
    id: number;
    address: string;
    display: string;
    label: string | null;
    createdAt: string;
    txCount: number;
    lastTxAt: string | null;
  }>;
  listTransactions: (f: {
    addressId?: number;
    direction?: Direction;
    type?: string;
    limit: number;
    offset: number;
  }) => Array<Record<string, unknown>>;
  addWebhook: (url: string, secret: string | null) => { id: number; url: string; createdAt: string };
  removeWebhook: (id: number) => boolean;
  listWebhooks: () => Array<{ id: number; url: string; createdAt: string }>;
  listListen: () => ListenRow[];
  replaceListen: (entries: ListenEntry[]) => ListenRow[];
  enableListen: (entry: ListenEntry) => ListenRow;
  disableListen: (f: { type: string; tokenAddress: string | null }) => number;
  webhookUrlPolicy?: WebhookUrlPolicy;
  authFailLimit?: AuthFailLimit;
};

// Hash first so timingSafeEqual always compares 32 bytes. A length mismatch
// must not return early: that would leak the configured API_KEY length.
export function timingSafeEq(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

export function buildApp(deps: AppDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  const authFails = createAuthFailLimiter(deps.authFailLimit ?? DEFAULT_AUTH_FAIL_LIMIT);

  // API key for /api/*. Accepts X-API-Key or Authorization: Bearer <key>.
  // Failed keys are counted per client. The presented key is never logged.
  app.use('/api', (req, res, next) => {
    const client = clientKey(req.socket.remoteAddress);
    const header =
      (req.header('x-api-key') ?? '') ||
      (req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!header || !timingSafeEq(header, deps.apiKey)) {
      if (authFails.isLimited(client)) {
        res.status(429).json({ error: 'too many requests' });
        return;
      }
      authFails.recordFailure(client);
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    authFails.recordSuccess(client);
    next();
  });

  app.get('/healthz', (_req, res) => {
    const last = deps.feed.lastMessageAt();
    const ok =
      deps.feed.isConnected() && last !== null && Date.now() - last <= deps.silenceMs;
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'unhealthy',
      connected: deps.feed.isConnected(),
      lastMessageAt: last,
      watched: deps.store.stats().watched,
    });
  });

  app.get('/api/stats', (_req, res) => {
    res.json({
      ...deps.store.stats(),
      network: deps.network,
      feed: {
        connected: deps.feed.isConnected(),
        lastMessageAt: deps.feed.lastMessageAt(),
      },
    });
  });

  const addressBody = z.object({
    address: z.string().min(8),
    label: z.string().max(120).nullish(),
  });

  app.post('/api/addresses', async (req, res) => {
    const parsed = addressBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'bad request', issues: parsed.error.issues });
      return;
    }
    const result = await deps.addAddress(
      parsed.data.address,
      parsed.data.label ?? null,
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  app.get('/api/addresses', (_req, res) => {
    const addresses = deps.listAddresses();
    // Nest reads `addresses`. The mini UI still reads `data`.
    res.json({ addresses, data: addresses });
  });

  app.delete('/api/addresses/:address', (req, res) => {
    const removed = deps.removeAddress(req.params.address ?? '');
    if (!removed) {
      res.status(404).json({ error: 'not watched' });
      return;
    }
    res.json({ removed: true });
  });

  const txQuery = z.object({
    address: z.string().optional(),
    direction: z.enum(['incoming', 'outgoing', 'internal']).optional(),
    type: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
    offset: z.coerce.number().int().min(0).default(0),
  });

  app.get('/api/transactions', (req, res) => {
    const q = txQuery.safeParse(req.query);
    if (!q.success) {
      res.status(400).json({ error: 'bad query', issues: q.error.issues });
      return;
    }
    let addressId: number | undefined;
    if (q.data.address) {
      const w = deps.store.listWatched().find(
        (w) => w.address === q.data.address || w.display === q.data.address,
      );
      if (!w) {
        res.status(404).json({ error: 'address not watched' });
        return;
      }
      addressId = w.id;
    }
    res.json({
      data: deps.listTransactions({
        ...(addressId !== undefined ? { addressId } : {}),
        ...(q.data.direction !== undefined ? { direction: q.data.direction } : {}),
        ...(q.data.type !== undefined ? { type: q.data.type } : {}),
        limit: q.data.limit,
        offset: q.data.offset,
      }),
    });
  });

  const webhookBody = z.object({
    url: z.string().url(),
    secret: z.string().min(16).max(200),
  });
  const webhookUrlPolicy: WebhookUrlPolicy = deps.webhookUrlPolicy ?? {
    allowLocalHttp: false,
  };

  const publicWebhook = (w: { id: number; url: string; createdAt: string }) => ({
    id: w.id,
    url: w.url,
    createdAt: w.createdAt,
  });

  app.post('/api/webhooks', async (req, res) => {
    const parsed = webhookBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'bad request', issues: parsed.error.issues });
      return;
    }
    try {
      await assertSafeWebhookUrl(parsed.data.url, webhookUrlPolicy);
    } catch (error) {
      const message =
        error instanceof WebhookUrlRejected ? error.message : 'webhook url is not allowed';
      res.status(400).json({ error: message });
      return;
    }
    res.status(201).json(publicWebhook(deps.addWebhook(parsed.data.url, parsed.data.secret)));
  });

  app.get('/api/webhooks', (_req, res) => {
    const webhooks = deps.listWebhooks().map(publicWebhook);
    res.json({ webhooks, data: webhooks });
  });

  app.delete('/api/webhooks/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'bad id' });
      return;
    }
    if (!deps.removeWebhook(id)) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.json({ removed: true });
  });

  const listenItem = z.object({
    type: z.string().min(1).max(80),
    tokenAddress: z.string().max(200).nullish(),
  });
  const listenReplaceBody = z.union([
    z.array(listenItem),
    z.object({ listen: z.array(listenItem) }),
    z.object({ data: z.array(listenItem) }),
  ]);
  const listenDisableQuery = z.object({
    type: z.string().min(1).max(80).optional(),
    tokenAddress: z.string().max(200).optional(),
  });

  const parseListenItems = (
    items: Array<{ type: string; tokenAddress?: string | null | undefined }>,
  ): { ok: true; entries: ListenEntry[] } | { ok: false; error: string } => {
    const entries: ListenEntry[] = [];
    for (const item of items) {
      const parsed = normalizeListenEntry(item);
      if (!parsed.ok) return parsed;
      entries.push(parsed.entry);
    }
    return { ok: true, entries };
  };

  app.get('/api/listen', (_req, res) => {
    const listen = deps.listListen();
    // Nest reads `listen`. The mini UI still reads `data`.
    res.json({ listen, data: listen });
  });

  app.put('/api/listen', (req, res) => {
    const parsed = listenReplaceBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'bad request', issues: parsed.error.issues });
      return;
    }
    const items = Array.isArray(parsed.data)
      ? parsed.data
      : 'listen' in parsed.data
        ? parsed.data.listen
        : parsed.data.data;
    const normalized = parseListenItems(items);
    if (!normalized.ok) {
      res.status(400).json({ error: normalized.error });
      return;
    }
    const listen = deps.replaceListen(normalized.entries);
    res.json({ listen, data: listen });
  });

  app.post('/api/listen', (req, res) => {
    const parsed = listenItem.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'bad request', issues: parsed.error.issues });
      return;
    }
    const normalized = normalizeListenEntry(parsed.data);
    if (!normalized.ok) {
      res.status(400).json({ error: normalized.error });
      return;
    }
    res.status(201).json(deps.enableListen(normalized.entry));
  });

  const disableListen = (
    type: string | undefined,
    tokenAddress: string | undefined,
    res: express.Response,
  ): void => {
    if (!type) {
      res.status(400).json({ error: 'type is required' });
      return;
    }
    const token =
      tokenAddress === undefined || tokenAddress.trim() === ''
        ? null
        : tokenAddress.trim();
    if (token !== null) {
      const normalized = normalizeListenEntry({ type, tokenAddress: token });
      if (!normalized.ok) {
        res.status(400).json({ error: normalized.error });
        return;
      }
      const changed = deps.disableListen({
        type: normalized.entry.type,
        tokenAddress: normalized.entry.tokenAddress,
      });
      if (changed === 0) {
        res.status(404).json({ error: 'not enabled' });
        return;
      }
      res.json({ disabled: true });
      return;
    }
    const changed = deps.disableListen({ type: type.trim(), tokenAddress: null });
    if (changed === 0) {
      res.status(404).json({ error: 'not enabled' });
      return;
    }
    res.json({ disabled: true });
  };

  app.delete('/api/listen', (req, res) => {
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as { type?: unknown; tokenAddress?: unknown })
        : {};
    const query = listenDisableQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: 'bad query', issues: query.error.issues });
      return;
    }
    const type =
      (typeof body.type === 'string' ? body.type : undefined) ?? query.data.type;
    const tokenAddress =
      (typeof body.tokenAddress === 'string' ? body.tokenAddress : undefined) ??
      query.data.tokenAddress;
    disableListen(type, tokenAddress, res);
  });

  app.delete('/api/listen/:type', (req, res) => {
    const query = listenDisableQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: 'bad query', issues: query.error.issues });
      return;
    }
    disableListen(req.params.type, query.data.tokenAddress, res);
  });

  app.post('/api/webhooks/:id/test', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || !deps.listWebhooks().some((w) => w.id === id)) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const ok = await deps.sendTestWebhook(id);
    res.json({ delivered: ok });
  });

  app.get('/', (_req, res) => {
    res.sendFile(uiIndexPath());
  });

  return app;
}

export function startServer(app: express.Express, port: number): Server {
  return createServer(app).listen(port);
}
