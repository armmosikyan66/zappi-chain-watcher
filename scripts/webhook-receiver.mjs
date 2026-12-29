// Local webhook receiver for the smoke test: logs method, headers, body and
// verifies the timestamped HMAC signature. Responds 200.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const SECRET = process.argv[2] || 'topsecret-webhook-secret-1';
const MAX_SKEW_SEC = 300;

createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const sig = String(req.headers['x-watcher-signature'] ?? '');
    const timestamp = String(req.headers['x-watcher-timestamp'] ?? '');
    const expected =
      'sha256=' +
      createHmac('sha256', SECRET).update(`${timestamp}.${body}`).digest('hex');
    const sigOk =
      sig.length === expected.length &&
      timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    const ts = Number(timestamp);
    const skewOk =
      Number.isFinite(ts) && Math.abs(Math.floor(Date.now() / 1000) - ts) <= MAX_SKEW_SEC;
    const ok = Boolean(timestamp) && sigOk && skewOk;
    console.log(
      JSON.stringify(
        {
          t: new Date().toISOString(),
          event: req.headers['x-watcher-event'],
          timestamp,
          signatureOk: ok,
          body: JSON.parse(body),
        },
        null,
        2,
      ),
    );
    res.writeHead(ok ? 200 : 401).end(ok ? 'ok' : 'unauthorized');
  });
}).listen(3999, () => console.log('webhook receiver on :3999'));
