export type AuthFailLimit = {
  maxFailures: number;
  windowMs: number;
};

/** Coarse default: 20 bad keys per client in one minute. */
export const DEFAULT_AUTH_FAIL_LIMIT: AuthFailLimit = {
  maxFailures: 20,
  windowMs: 60_000,
};

type Bucket = { count: number; resetAt: number };

export type AuthFailLimiter = {
  isLimited: (client: string, now?: number) => boolean;
  recordFailure: (client: string, now?: number) => void;
  recordSuccess: (client: string) => void;
};

export function createAuthFailLimiter(
  opts: AuthFailLimit = DEFAULT_AUTH_FAIL_LIMIT,
): AuthFailLimiter {
  const buckets = new Map<string, Bucket>();

  const prune = (now: number): void => {
    for (const [key, bucket] of buckets) {
      if (now >= bucket.resetAt) buckets.delete(key);
    }
  };

  return {
    isLimited(client: string, now = Date.now()): boolean {
      const bucket = buckets.get(client);
      if (!bucket || now >= bucket.resetAt) return false;
      return bucket.count >= opts.maxFailures;
    },
    recordFailure(client: string, now = Date.now()): void {
      prune(now);
      const bucket = buckets.get(client);
      if (!bucket || now >= bucket.resetAt) {
        buckets.set(client, { count: 1, resetAt: now + opts.windowMs });
        return;
      }
      bucket.count += 1;
    },
    recordSuccess(client: string): void {
      buckets.delete(client);
    },
  };
}

export function clientKey(remoteAddress: string | undefined): string {
  if (!remoteAddress) return 'unknown';
  return remoteAddress.replace(/^::ffff:/i, '');
}
