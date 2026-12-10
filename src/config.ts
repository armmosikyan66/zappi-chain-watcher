import { z } from 'zod';

const toUndefinedIfEmpty = (v: string | undefined) => (v ? v : undefined);

const schema = z.object({
  SPARK_NETWORK: z.enum(['MAINNET', 'REGTEST']).default('MAINNET'),
  SPARKSCAN_WS_URL: z
    .string()
    .regex(/^wss?:\/\//, 'must start with ws:// or wss://'),
  USDB_TOKEN_IDENTIFIER: z.string().min(1),
  REDIS_URL: z.string().min(1),
  // Must be a READ-ONLY database user (see docs/readonly-db-user.sql).
  DATABASE_URL: z.string().min(1),
  DB_RETRY_MS: z.coerce.number().int().positive().default(30000),
  SENTRY_DSN: z.string().optional().transform(toUndefinedIfEmpty),
  SILENCE_EXIT_MS: z.coerce.number().int().positive().default(60000),
  REDIS_RETRY_MS: z.coerce.number().int().positive().default(30000),
  BATCH_MS: z.coerce.number().int().positive().default(1000),
  BATCH_MAX: z.coerce.number().int().positive().default(100),
  PORT: z.coerce.number().int().positive().default(3100),
});

export type Config = {
  network: 'MAINNET' | 'REGTEST';
  wsUrl: string;
  usdbTokenId: string;
  redisUrl: string;
  databaseUrl: string;
  dbRetryMs: number;
  sentryDsn: string | undefined;
  silenceExitMs: number;
  redisRetryMs: number;
  batchMs: number;
  batchMax: number;
  port: number;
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
  return {
    network: e.SPARK_NETWORK,
    wsUrl: e.SPARKSCAN_WS_URL,
    usdbTokenId: e.USDB_TOKEN_IDENTIFIER,
    redisUrl: e.REDIS_URL,
    databaseUrl: e.DATABASE_URL,
    dbRetryMs: e.DB_RETRY_MS,
    sentryDsn: e.SENTRY_DSN,
    silenceExitMs: e.SILENCE_EXIT_MS,
    redisRetryMs: e.REDIS_RETRY_MS,
    batchMs: e.BATCH_MS,
    batchMax: e.BATCH_MAX,
    port: e.PORT,
  };
}
