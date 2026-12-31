import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { SafeWebhookTarget } from './webhook-url.js';

function connectHost(address: string): string {
  return address.replace(/^\[|\]$/g, '');
}

function postToAddress(
  target: SafeWebhookTarget,
  address: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<number> {
  const url = target.url;
  const https = url.protocol === 'https:';
  const port = url.port ? Number(url.port) : https ? 443 : 80;
  const path = `${url.pathname}${url.search}`;
  const hostnameIsIp = isIP(target.hostname) !== 0;

  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const req = (https ? httpsRequest : httpRequest)(
      {
        host: connectHost(address),
        port,
        path,
        method: 'POST',
        ...(https && !hostnameIsIp ? { servername: target.hostname } : {}),
        headers: {
          host: url.host,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body)),
          ...headers,
        },
        signal: controller.signal,
      },
      (res) => {
        res.resume();
        res.on('end', () => {
          clearTimeout(timer);
          resolve(res.statusCode ?? 0);
        });
      },
    );
    req.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.write(body);
    req.end();
  });
}

// Connect to an address that resolveSafeWebhookTarget just accepted.
// TLS and Host keep the original hostname so a later DNS lookup cannot
// change the peer.
export async function postPinnedWebhook(
  target: SafeWebhookTarget,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<number> {
  let lastError: unknown;
  for (const address of target.addresses) {
    try {
      return await postToAddress(target, address, body, headers, timeoutMs);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('webhook connect failed');
}
