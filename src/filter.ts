import { z } from 'zod';
import type { WatcherHint } from './jobs.js';

const text = z.string().nullish();

const messageSchema = z.object({
  id: z.string(),
  type: z.string(),
  status: z.string(),
  from_pubkey: text,
  to_pubkey: text,
  from_identifier: text,
  to_identifier: text,
  token_address: text,
});

const PLACEHOLDERS = new Set(['', 'Unknown', 'Bitcoin']);

function clean(value: string | null | undefined): string | null {
  if (value === null || value === undefined || PLACEHOLDERS.has(value))
    return null;
  return value;
}

function isInScope(
  type: string,
  tokenAddress: string | null,
  usdbTokenId: string,
): boolean {
  if (type === 'spark_to_spark') return true;
  if (type === 'token_transfer' || type === 'token_multi_transfer') {
    return tokenAddress === usdbTokenId;
  }
  return false;
}

// Returns a hint for sats and USDB transfers, or null for everything else.
export function toHint(raw: unknown, usdbTokenId: string): WatcherHint | null {
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success) return null;
  const m = parsed.data;
  const tokenAddress = clean(m.token_address);
  if (!isInScope(m.type, tokenAddress, usdbTokenId)) return null;
  return {
    id: m.id,
    type: m.type as WatcherHint['type'],
    status: m.status,
    fromPubkey: clean(m.from_pubkey),
    toPubkey: clean(m.to_pubkey),
    fromIdentifier: clean(m.from_identifier),
    toIdentifier: clean(m.to_identifier),
    tokenAddress,
  };
}
