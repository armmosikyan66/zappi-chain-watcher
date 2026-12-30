import { clientKey, createAuthFailLimiter } from '../src/auth-limit.js';

describe('createAuthFailLimiter', () => {
  it('allows failures up to the max, then limits until the window resets', () => {
    const limiter = createAuthFailLimiter({ maxFailures: 3, windowMs: 1_000 });
    const t0 = 1_000_000;
    expect(limiter.isLimited('a', t0)).toBe(false);
    limiter.recordFailure('a', t0);
    limiter.recordFailure('a', t0);
    limiter.recordFailure('a', t0);
    expect(limiter.isLimited('a', t0)).toBe(true);
    expect(limiter.isLimited('b', t0)).toBe(false);
    expect(limiter.isLimited('a', t0 + 1_000)).toBe(false);
  });

  it('clears the bucket after a successful key', () => {
    const limiter = createAuthFailLimiter({ maxFailures: 1, windowMs: 60_000 });
    limiter.recordFailure('a');
    expect(limiter.isLimited('a')).toBe(true);
    limiter.recordSuccess('a');
    expect(limiter.isLimited('a')).toBe(false);
  });
});

describe('clientKey', () => {
  it('normalizes IPv4-mapped IPv6 and falls back when the address is missing', () => {
    expect(clientKey('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(clientKey('127.0.0.1')).toBe('127.0.0.1');
    expect(clientKey(undefined)).toBe('unknown');
  });
});
