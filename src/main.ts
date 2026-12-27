import { loadConfig, type Config } from './config.js';
import { startFirehose } from './firehose.js';
import { toHint } from './filter.js';
import { createBatcher } from './batcher.js';
import { createHintsQueue } from './queue.js';
import { createDb } from './db.js';
import { createMatchStage } from './zappi-match.js';
import { startHealthServer } from './health.js';
import { flushSentry, initSentry, reportError } from './sentry.js';
import type { WatcherHint } from './jobs.js';

const debug = process.env.DEBUG === '1';

function shorten(value: string | null): string {
  if (!value) return '-';
  return value.length <= 18
    ? value
    : `${value.slice(0, 10)}…${value.slice(-6)}`;
}

function describeHint(hint: WatcherHint): string {
  const time = new Date().toISOString().slice(11, 19);
  const from = shorten(hint.fromIdentifier ?? hint.fromPubkey);
  const to = shorten(hint.toIdentifier ?? hint.toPubkey);
  const token = hint.tokenAddress ? ` token=${shorten(hint.tokenAddress)}` : '';
  return `${time} ${hint.type} ${hint.status} id=${shorten(hint.id)} ${from} -> ${to}${token}`;
}

function readConfig(): Config {
  try {
    return loadConfig();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

function main(): void {
  const config = readConfig();
  initSentry(config.sentryDsn, config.network);

  let stopping = false;

  const hintsQueue = createHintsQueue({
    redisUrl: config.redisUrl,
    redisRetryMs: config.redisRetryMs,
    onFatal: (error) => void die(error, 'redis'),
  });

  const db = createDb(config.databaseUrl);

  const matchStage = createMatchStage({
    db,
    network: config.network,
    send: (hints) => hintsQueue.send(hints),
    dbRetryMs: config.dbRetryMs,
    onFatal: (error) => void die(error, 'database'),
    onMatched: (matched, total) => {
      if (debug) console.log(`matched ${matched}/${total}`);
    },
  });

  const batcher = createBatcher({
    batchMs: config.batchMs,
    batchMax: config.batchMax,
    onFlush: (hints) => matchStage.push(hints),
  });

  const firehose = startFirehose({
    url: config.wsUrl,
    network: config.network,
    silenceMs: config.silenceExitMs,
    onSilent: (error) => {
      console.error(
        `firehose silent for ${config.silenceExitMs} ms; reconnecting`,
      );
      reportError(error, { source: 'firehose' });
    },
    onMessage: (message) => {
      const hint = toHint(message, config.usdbTokenId);
      if (!hint) return;
      if (debug) console.log(describeHint(hint));
      batcher.add(hint);
    },
    onError: (error) => {
      if (debug) console.error('firehose error:', error);
    },
  });

  const health = startHealthServer(config.port, firehose, config.silenceExitMs);

  // One exit path for every fatal problem: report, try to send what we have, exit 1.
  async function die(error: Error, source: string): Promise<void> {
    if (stopping) return;
    stopping = true;
    console.error(`fatal (${source}): ${error.message}`);
    reportError(error, { source });
    batcher.stop();
    await batcher.flush();
    await flushSentry();
    process.exit(1);
  }

  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    firehose.stop();
    batcher.stop();
    health.close();
    await batcher.flush();
    await matchStage.close();
    await hintsQueue.close();
    await db.close();
    await flushSentry();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  if (debug)
    console.log(`watching ${config.network} firehose (sats + USDB only)`);
}

main();
