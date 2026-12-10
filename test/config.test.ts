import { loadConfig } from '../src/config.js';

const valid = {
  SPARKSCAN_WS_URL: 'wss://updates.sparkscan.io/connection/websocket',
  USDB_TOKEN_IDENTIFIER: 'btkn1usdb',
  REDIS_URL: 'redis://localhost:6380/0',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    const config = loadConfig(valid);
    expect(config.network).toBe('MAINNET');
    expect(config.silenceExitMs).toBe(60000);
    expect(config.redisRetryMs).toBe(30000);
    expect(config.batchMs).toBe(1000);
    expect(config.batchMax).toBe(100);
    expect(config.port).toBe(3100);
    expect(config.dbRetryMs).toBe(30000);
    expect(config.databaseUrl).toBe('postgresql://u:p@localhost:5432/db');
    expect(config.sentryDsn).toBeUndefined();
  });

  it('reads numbers from strings and allows REGTEST', () => {
    const config = loadConfig({
      ...valid,
      SPARK_NETWORK: 'REGTEST',
      BATCH_MAX: '50',
      PORT: '4000',
    });
    expect(config.network).toBe('REGTEST');
    expect(config.batchMax).toBe(50);
    expect(config.port).toBe(4000);
  });

  it('treats an empty SENTRY_DSN as disabled', () => {
    expect(loadConfig({ ...valid, SENTRY_DSN: '' }).sentryDsn).toBeUndefined();
    expect(
      loadConfig({ ...valid, SENTRY_DSN: 'https://x@y/1' }).sentryDsn,
    ).toBe('https://x@y/1');
  });

  it('fails with a clear message when a variable is missing', () => {
    expect(() =>
      loadConfig({ ...valid, USDB_TOKEN_IDENTIFIER: undefined }),
    ).toThrow(/USDB_TOKEN_IDENTIFIER/);
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({ ...valid, DATABASE_URL: undefined })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('fails on a bad network, url or number', () => {
    expect(() => loadConfig({ ...valid, SPARK_NETWORK: 'TESTNET' })).toThrow(
      /SPARK_NETWORK/,
    );
    expect(() =>
      loadConfig({ ...valid, SPARKSCAN_WS_URL: 'http://x' }),
    ).toThrow(/SPARKSCAN_WS_URL/);
    expect(() => loadConfig({ ...valid, BATCH_MS: 'abc' })).toThrow(/BATCH_MS/);
  });
});
