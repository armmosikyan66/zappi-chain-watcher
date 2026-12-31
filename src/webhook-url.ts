import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type LookupFn = (hostname: string) => Promise<string[]>;

export type WebhookUrlPolicy = {
  allowLocalHttp: boolean;
  lookup?: LookupFn;
  allowlist?: string[];
};

export type SafeWebhookTarget = {
  url: URL;
  hostname: string;
  addresses: string[];
};

export class WebhookUrlRejected extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable = false) {
    super(message);
    this.name = 'WebhookUrlRejected';
    this.retryable = retryable;
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
]);

export async function defaultLookup(hostname: string): Promise<string[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((row) => row.address);
}

export function normalizeHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
}

function parseIpv4(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return octets as [number, number, number, number];
}

function ipv4IsLoopback(octets: [number, number, number, number]): boolean {
  return octets[0] === 127;
}

function ipv4IsBlocked(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // RFC1918
  if (a === 127) return true; // loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local + metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  return false;
}

function expandIpv6(ip: string): number[] | null {
  const raw = ip.toLowerCase();
  if (raw.includes('.')) {
    const lastColon = raw.lastIndexOf(':');
    if (lastColon < 0) return null;
    const v4 = parseIpv4(raw.slice(lastColon + 1));
    if (!v4) return null;
    const head = raw.slice(0, lastColon);
    const mapped = `${head}:${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
    return expandIpv6(mapped);
  }

  const halves = raw.split('::');
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (side === '') return [];
    const groups = side.split(':');
    const out: number[] = [];
    for (const group of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
      out.push(parseInt(group, 16));
    }
    return out;
  };
  const left = parseSide(halves[0] ?? '');
  const right = halves.length === 2 ? parseSide(halves[1] ?? '') : [];
  if (!left || !right) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const fill = 8 - left.length - right.length;
  if (fill < 0) return null;
  return [...left, ...Array<number>(fill).fill(0), ...right];
}

function ipv6MappedIpv4(groups: number[]): [number, number, number, number] | null {
  const prefixZero = groups.slice(0, 5).every((g) => g === 0);
  if (!prefixZero) return null;
  if (groups[5] !== 0xffff && groups[5] !== 0) return null;
  const hi = groups[6] ?? 0;
  const lo = groups[7] ?? 0;
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];
}

export function ipIsLoopback(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const octets = parseIpv4(ip);
    return octets !== null && ipv4IsLoopback(octets);
  }
  if (family === 6) {
    const groups = expandIpv6(ip);
    if (!groups) return false;
    if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true;
    const mapped = ipv6MappedIpv4(groups);
    return mapped !== null && ipv4IsLoopback(mapped);
  }
  return false;
}

export function ipIsBlocked(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const octets = parseIpv4(ip);
    return octets === null || ipv4IsBlocked(octets);
  }
  if (family === 6) {
    const groups = expandIpv6(ip);
    if (!groups) return true;
    const mapped = ipv6MappedIpv4(groups);
    if (mapped) return ipv4IsBlocked(mapped);
    if (groups.slice(0, 7).every((g) => g === 0) && (groups[7] === 0 || groups[7] === 1)) {
      return true; // :: and ::1
    }
    const first = groups[0] ?? 0;
    if ((first & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
    if ((first & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
    return false;
  }
  return true;
}

function hostnameIsLoopbackName(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost');
}

function hostnameIsBlockedName(hostname: string): boolean {
  if (BLOCKED_HOSTNAMES.has(hostname)) return true;
  if (hostname.endsWith('.localhost')) return true;
  if (hostname === 'metadata.google.internal' || hostname.endsWith('.metadata.google.internal')) {
    return true;
  }
  return false;
}

export function canonicalWebhookUrl(raw: string): string {
  const url = new URL(raw);
  if (url.username || url.password) {
    throw new Error('webhook url is not allowed');
  }
  const hostname = normalizeHostname(url.hostname);
  if (!hostname) {
    throw new Error('webhook url is not allowed');
  }
  const defaultPort = url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : '';
  const hostForUrl = isIP(hostname) === 6 ? `[${hostname}]` : hostname;
  const hostPort =
    url.port && url.port !== defaultPort ? `${hostForUrl}:${url.port}` : hostForUrl;
  let path = url.pathname || '/';
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return `${url.protocol}//${hostPort}${path}${url.search}`;
}

export function parseWebhookUrlAllowlist(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const entries = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const entry of entries) {
    let canonical: string;
    try {
      canonical = canonicalWebhookUrl(entry);
    } catch {
      throw new Error(`WEBHOOK_URL_ALLOWLIST entry is not a URL: ${entry}`);
    }
    const parsed = new URL(entry);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error(`WEBHOOK_URL_ALLOWLIST entry must be http(s): ${entry}`);
    }
    out.push(canonical);
  }
  return out;
}

function urlIsAllowlisted(url: URL, allowlist: string[] | undefined): boolean {
  if (!allowlist || allowlist.length === 0) return true;
  let canonical: string;
  try {
    canonical = canonicalWebhookUrl(url.href);
  } catch {
    return false;
  }
  return allowlist.includes(canonical);
}

async function resolveAddresses(
  hostname: string,
  lookup: LookupFn,
): Promise<string[]> {
  const literal = isIP(hostname);
  if (literal) return [hostname];
  try {
    const addresses = await lookup(hostname);
    if (addresses.length === 0) {
      throw new WebhookUrlRejected('webhook host did not resolve', true);
    }
    return addresses;
  } catch (error) {
    if (error instanceof WebhookUrlRejected) throw error;
    throw new WebhookUrlRejected('webhook host did not resolve', true);
  }
}

export async function resolveSafeWebhookTarget(
  raw: string,
  policy: WebhookUrlPolicy,
): Promise<SafeWebhookTarget> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WebhookUrlRejected('webhook url is not allowed');
  }

  if (url.username || url.password) {
    throw new WebhookUrlRejected('webhook url is not allowed');
  }

  const hostname = normalizeHostname(url.hostname);
  if (!hostname) {
    throw new WebhookUrlRejected('webhook url is not allowed');
  }

  if (!urlIsAllowlisted(url, policy.allowlist)) {
    throw new WebhookUrlRejected('webhook url is not allowed');
  }

  const lookup = policy.lookup ?? defaultLookup;
  const addresses = await resolveAddresses(hostname, lookup);
  const allLoopback =
    (hostnameIsLoopbackName(hostname) || ipIsLoopback(hostname)) &&
    addresses.every((address) => ipIsLoopback(address));

  if (url.protocol === 'http:') {
    if (!(policy.allowLocalHttp && allLoopback)) {
      throw new WebhookUrlRejected('webhook url is not allowed');
    }
  } else if (url.protocol !== 'https:') {
    throw new WebhookUrlRejected('webhook url is not allowed');
  }

  if (!(policy.allowLocalHttp && allLoopback)) {
    if (hostnameIsBlockedName(hostname) || (isIP(hostname) !== 0 && ipIsBlocked(hostname))) {
      throw new WebhookUrlRejected('webhook url is not allowed');
    }

    for (const address of addresses) {
      if (ipIsBlocked(address)) {
        throw new WebhookUrlRejected('webhook url is not allowed');
      }
    }
  }

  return { url, hostname, addresses };
}

export async function assertSafeWebhookUrl(
  raw: string,
  policy: WebhookUrlPolicy,
): Promise<URL> {
  const target = await resolveSafeWebhookTarget(raw, policy);
  return target.url;
}
