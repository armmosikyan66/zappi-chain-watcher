import { z } from 'zod';

// Sparkscan live-feed transaction message. Publication `data` is a JSON string
// that parseData() turns into an object before this schema runs.
// Live-feed type names (from zappi-chain-watcher probes, 2026-12):
//   spark_to_spark | token_transfer | token_multi_transfer
//   lightning_to_spark | spark_to_lightning
//   bitcoin_to_spark | spark_to_bitcoin
//   token_mint | token_burn | token_create
// REST uses different names for the same transfers (see README).

const text = z.string().nullish();

export const feedMessageSchema = z.object({
  id: z.string(),
  network: z.string(),
  type: z.string(),
  status: z.string(),
  amount_sats: text,
  token_amount: text,
  token_address: text,
  from_identifier: text,
  to_identifier: text,
  from_pubkey: text,
  to_pubkey: text,
  bitcoin_txid: text,
  is_private: z.boolean().nullish(),
  // Multi-transfer input/output details. Shape is not documented; keep it raw
  // so the matcher can still try to find watched addresses inside it.
  token_io_details: z.unknown().optional(),
  updated_at: text,
  expired_time: text,
  processed_at: text,
});

export type FeedMessage = z.infer<typeof feedMessageSchema>;

export type NormalizedTx = {
  id: string;
  network: string;
  type: string;
  status: string;
  amountSats: string | null;
  tokenAmount: string | null;
  tokenAddress: string | null;
  fromIdentifier: string | null;
  fromPubkey: string | null;
  toIdentifier: string | null;
  toPubkey: string | null;
  bitcoinTxid: string | null;
  isPrivate: boolean;
  tokenIoDetails: unknown;
  updatedAt: string | null;
  processedAt: string | null;
};

const PLACEHOLDERS = new Set(['', 'Unknown', 'Bitcoin', 'Lightning Network']);

function clean(value: string | null | undefined): string | null {
  if (value === null || value === undefined || PLACEHOLDERS.has(value))
    return null;
  return value;
}

// Publication data is a JSON string; an object is accepted too.
export function parseData(data: unknown): unknown {
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

// Returns a normalized transaction, or null for anything without id/type/status.
export function normalizeFeedMessage(raw: unknown): NormalizedTx | null {
  const parsed = feedMessageSchema.safeParse(raw);
  if (!parsed.success) return null;
  const m = parsed.data;
  return {
    id: m.id,
    network: m.network,
    type: m.type,
    status: m.status,
    amountSats: clean(m.amount_sats),
    tokenAmount: clean(m.token_amount),
    tokenAddress: clean(m.token_address),
    fromIdentifier: clean(m.from_identifier),
    fromPubkey: clean(m.from_pubkey),
    toIdentifier: clean(m.to_identifier),
    toPubkey: clean(m.to_pubkey),
    bitcoinTxid: clean(m.bitcoin_txid),
    isPrivate: m.is_private ?? false,
    tokenIoDetails: m.token_io_details ?? null,
    updatedAt: clean(m.updated_at),
    processedAt: clean(m.processed_at),
  };
}

// Try to pull Spark identifiers out of the undocumented token_io_details blob.
// It may be an object { inputs: [...], outputs: [...] } or a flat list, with
// identifier/pubkey fields per entry. Only strings that decode later matter;
// here we just collect candidate values defensively.
export function collectIoIdentifiers(details: unknown): string[] {
  const out: string[] = [];
  const visit = (node: unknown, depth: number): void => {
    if (depth > 4 || node === null || node === undefined) return;
    if (typeof node === 'string') {
      if (/^(sp|spark)(rt)?1[0-9a-z]+$/i.test(node)) out.push(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (key === 'identifier' || key === 'address' || key === 'pubkey') {
          if (typeof value === 'string') out.push(value);
        } else {
          visit(value, depth + 1);
        }
      }
    }
  };
  visit(details, 0);
  return [...new Set(out)];
}
