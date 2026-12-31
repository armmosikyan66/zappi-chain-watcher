import { z } from 'zod';
import { MAINNET_USDB_TOKEN_IDENTIFIER } from './listen.js';
import { parseWebhookUrlAllowlist } from './webhook-url.js';

const toUndefinedIfEmpty = (v: string | undefined) => (v ? v : undefined);

const schema = z.object({
  SPARK_NETWORK: z.enum(['MAINNET', 'REGTEST']).default('MAINNET'),
  SPARKSCAN_WS_URL: z
    .string()
    .regex(/^wss?:\/\//, 'must start with ws:// or wss://')
    .default('wss://updates.sparkscan.io/connection/websocket'),
  SPARKSCAN_API_URL: z
    .string()
    .regex(/^https?:\/\//, 'must start with http:// or https://')
    .default('https://api.sparkscan.io'),
  // Secret for the X-API-Key header on /api/* endpoints.
  API_KEY: z.string().min(16, 'set a long random API_KEY (16+ chars)'),
  PORT: z.coerce.number().int().positive().default(3100),
  DB_PATH: z.string().min(1).default('./data/watcher.db'),
  BACKFILL_PAGE_SIZE: z.coerce.number().int().positive().default(100),
  BACKFILL_MAX_PAGES: z.coerce.number().int().positive().default(2),
  BACKFILL_DELAY_MS: z.coerce.number().int().nonnegative().default(400),
  SILENCE_MS: z.coerce.number().int().positive().default(60000),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  // Local-dev only: allow http:// loopback webhook URLs (mini UI receiver).
  WEBHOOK_ALLOW_LOCAL_HTTP: z.string().optional().transform(toUndefinedIfEmpty),
  // Comma-separated Nest webhook URLs. Required when NODE_ENV=production.
  WEBHOOK_URL_ALLOWLIST: z.string().optional().transform(toUndefinedIfEmpty),
  NODE_ENV: z.string().optional().transform(toUndefinedIfEmpty),
  DEBUG: z.string().optional().transform(toUndefinedIfEmpty),
  USDB_TOKEN_IDENTIFIER: z.string().min(1).optional(),
});

export type Config = {
  network: 'MAINNET' | 'REGTEST';
  wsUrl: string;
  apiUrl: string;
  apiKey: string;
  port: number;
  dbPath: string;
  backfillPageSize: number;
  backfillMaxPages: number;
  backfillDelayMs: number;
  silenceMs: number;
  webhookTimeoutMs: number;
  webhookAllowLocalHttp: boolean;
  webhookUrlAllowlist: string[];
  debug: boolean;
  usdbTokenId: string;
};

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Bad environment:\n${problems}`);
  }
  const e = result.data;
  let webhookUrlAllowlist: string[];
  try {
    webhookUrlAllowlist = parseWebhookUrlAllowlist(e.WEBHOOK_URL_ALLOWLIST);
  } catch (error) {
    throw new Error(`Bad environment:\n  ${(error as Error).message}`);
  }
  if (e.NODE_ENV === 'production' && webhookUrlAllowlist.length === 0) {
    throw new Error(
      'Bad environment:\n  WEBHOOK_URL_ALLOWLIST: required in production and pinned to the Nest webhook URL',
    );
  }
  if (e.NODE_ENV === 'production') {
    for (const entry of webhookUrlAllowlist) {
      if (!entry.startsWith('https://')) {
        throw new Error(
          'Bad environment:\n  WEBHOOK_URL_ALLOWLIST: production entries must be https Nest webhook URLs',
        );
      }
    }
  }
  return {
    network: e.SPARK_NETWORK,
    wsUrl: e.SPARKSCAN_WS_URL,
    apiUrl: e.SPARKSCAN_API_URL,
    apiKey: e.API_KEY,
    port: e.PORT,
    dbPath: e.DB_PATH,
    backfillPageSize: e.BACKFILL_PAGE_SIZE,
    backfillMaxPages: e.BACKFILL_MAX_PAGES,
    backfillDelayMs: e.BACKFILL_DELAY_MS,
    silenceMs: e.SILENCE_MS,
    webhookTimeoutMs: e.WEBHOOK_TIMEOUT_MS,
    webhookAllowLocalHttp: e.WEBHOOK_ALLOW_LOCAL_HTTP === '1',
    webhookUrlAllowlist,
    debug: e.DEBUG === '1',
    usdbTokenId: e.USDB_TOKEN_IDENTIFIER ?? MAINNET_USDB_TOKEN_IDENTIFIER,
  };
}
