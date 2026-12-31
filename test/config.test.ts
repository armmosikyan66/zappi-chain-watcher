import { loadConfig } from '../src/config.js';

const good = {
  API_KEY: 'a-very-long-random-string-1234567890',
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    const c = loadConfig(good);
    expect(c.network).toBe('MAINNET');
    expect(c.wsUrl).toBe('wss://updates.sparkscan.io/connection/websocket');
    expect(c.apiUrl).toBe('https://api.sparkscan.io');
    expect(c.port).toBe(3100);
    expect(c.dbPath).toBe('./data/watcher.db');
    expect(c.backfillMaxPages).toBe(2);
    expect(c.webhookTimeoutMs).toBe(10000);
    expect(c.debug).toBe(false);
    expect('webhookAttempts' in c).toBe(false);
    expect(c.webhookAllowLocalHttp).toBe(false);
    expect(c.webhookUrlAllowlist).toEqual([]);
    expect(c.usdbTokenId).toBe(
      'btkn1xgrvjwey5ngcagvap2dzzvsy4uk8ua9x69k82dwvt5e7ef9drm9qztux87',
    );
  });

  it('accepts overrides', () => {
    const c = loadConfig({
      ...good,
      SPARK_NETWORK: 'REGTEST',
      PORT: '8080',
      DEBUG: '1',
      BACKFILL_PAGE_SIZE: '50',
      WEBHOOK_ALLOW_LOCAL_HTTP: '1',
    });
    expect(c.network).toBe('REGTEST');
    expect(c.port).toBe(8080);
    expect(c.debug).toBe(true);
    expect(c.backfillPageSize).toBe(50);
    expect(c.webhookAllowLocalHttp).toBe(true);
  });

  it('rejects a short API key', () => {
    expect(() => loadConfig({ API_KEY: 'short' })).toThrow(/API_KEY/);
  });

  it('rejects a bad ws url and bad network', () => {
    expect(() => loadConfig({ ...good, SPARKSCAN_WS_URL: 'https://nope' })).toThrow(/ws/);
    expect(() => loadConfig({ ...good, SPARK_NETWORK: 'DEVNET' })).toThrow(/SPARK_NETWORK/);
  });

  it('ignores unused WEBHOOK_ATTEMPTS', () => {
    const c = loadConfig({ ...good, WEBHOOK_ATTEMPTS: '9' });
    expect('webhookAttempts' in c).toBe(false);
  });

  it('requires WEBHOOK_URL_ALLOWLIST in production', () => {
    expect(() => loadConfig({ ...good, NODE_ENV: 'production' })).toThrow(
      /WEBHOOK_URL_ALLOWLIST/,
    );
  });

  it('pins the production allowlist to the Nest webhook URL', () => {
    const nest = 'https://api-dev.zappi.money/api/webhooks/watcher';
    const c = loadConfig({
      ...good,
      NODE_ENV: 'production',
      WEBHOOK_URL_ALLOWLIST: nest,
    });
    expect(c.webhookUrlAllowlist).toEqual([nest]);
  });

  it('rejects a non-https production allowlist entry', () => {
    expect(() =>
      loadConfig({
        ...good,
        NODE_ENV: 'production',
        WEBHOOK_URL_ALLOWLIST: 'http://127.0.0.1:3999/hook',
      }),
    ).toThrow(/https/);
  });
});
