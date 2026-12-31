import {
  assertSafeWebhookUrl,
  canonicalWebhookUrl,
  ipIsBlocked,
  parseWebhookUrlAllowlist,
  WebhookUrlRejected,
  type WebhookUrlPolicy,
} from '../src/webhook-url.js';

const publicPolicy: WebhookUrlPolicy = { allowLocalHttp: false };
const localPolicy: WebhookUrlPolicy = { allowLocalHttp: true };
const nestWebhookUrl = 'https://api-dev.zappi.money/api/webhooks/watcher';
const allowlistPolicy: WebhookUrlPolicy = {
  allowLocalHttp: false,
  allowlist: parseWebhookUrlAllowlist(nestWebhookUrl),
  lookup: async () => ['1.1.1.1'],
};

async function expectRejected(
  url: string,
  policy: WebhookUrlPolicy = publicPolicy,
): Promise<void> {
  await expect(assertSafeWebhookUrl(url, policy)).rejects.toBeInstanceOf(WebhookUrlRejected);
}

describe('ipIsBlocked', () => {
  it('blocks loopback, link-local, private, CGNAT, and metadata ranges', () => {
    expect(ipIsBlocked('127.0.0.1')).toBe(true);
    expect(ipIsBlocked('10.1.2.3')).toBe(true);
    expect(ipIsBlocked('172.16.0.1')).toBe(true);
    expect(ipIsBlocked('192.168.0.1')).toBe(true);
    expect(ipIsBlocked('169.254.169.254')).toBe(true);
    expect(ipIsBlocked('100.64.1.2')).toBe(true);
    expect(ipIsBlocked('::1')).toBe(true);
    expect(ipIsBlocked('fe80::1')).toBe(true);
    expect(ipIsBlocked('fd12:3456:789a::1')).toBe(true);
    expect(ipIsBlocked('::ffff:127.0.0.1')).toBe(true);
    expect(ipIsBlocked('1.1.1.1')).toBe(false);
    expect(ipIsBlocked('8.8.8.8')).toBe(false);
  });
});

describe('assertSafeWebhookUrl', () => {
  it('accepts a public https Nest webhook URL', async () => {
    const url = await assertSafeWebhookUrl(
      'https://api-dev.zappi.money/api/webhooks/watcher',
      publicPolicy,
    );
    expect(url.hostname).toBe('api-dev.zappi.money');
  });

  it('rejects http outside the local-dev hatch', async () => {
    await expectRejected('http://example.com/hook');
    await expectRejected('http://127.0.0.1/hook');
  });

  it('rejects loopback, private, CGNAT, link-local, and metadata hosts', async () => {
    await expectRejected('https://127.0.0.1/hook');
    await expectRejected('https://localhost/hook');
    await expectRejected('https://[::1]/hook');
    await expectRejected('https://10.0.0.8/hook');
    await expectRejected('https://192.168.0.20/hook');
    await expectRejected('https://172.31.255.1/hook');
    await expectRejected('https://169.254.169.254/');
    await expectRejected('https://100.64.0.9/hook');
    await expectRejected('https://metadata.google.internal/');
  });

  it('rejects a public hostname that resolves to a private address', async () => {
    await expectRejected('https://hooks.example/webhook', {
      allowLocalHttp: false,
      lookup: async () => ['10.0.0.5'],
    });
  });

  it('rejects when any resolved address is blocked', async () => {
    await expectRejected('https://hooks.example/webhook', {
      allowLocalHttp: false,
      lookup: async () => ['1.1.1.1', '192.168.1.1'],
    });
  });

  it('allows http loopback only when the local-dev hatch is on', async () => {
    const url = await assertSafeWebhookUrl('http://127.0.0.1:3999/hook', localPolicy);
    expect(url.hostname).toBe('127.0.0.1');
    await expectRejected('http://10.0.0.1/hook', localPolicy);
    await expectRejected('http://example.com/hook', localPolicy);
  });

  it('accepts the Nest HTTPS webhook URL when it is on the allowlist', async () => {
    const url = await assertSafeWebhookUrl(nestWebhookUrl, allowlistPolicy);
    expect(url.hostname).toBe('api-dev.zappi.money');
    expect(url.pathname).toBe('/api/webhooks/watcher');
  });

  it('rejects a URL outside the allowlist', async () => {
    await expectRejected('https://hooks.example/webhook', allowlistPolicy);
    await expectRejected('https://api-dev.zappi.money/api/webhooks/other', allowlistPolicy);
  });

  it('treats a trailing slash as the same allowlisted Nest URL', async () => {
    const url = await assertSafeWebhookUrl(`${nestWebhookUrl}/`, allowlistPolicy);
    expect(canonicalWebhookUrl(url.href)).toBe(canonicalWebhookUrl(nestWebhookUrl));
  });
});
