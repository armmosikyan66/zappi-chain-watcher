import { bech32m } from 'bech32';

export type Network = 'MAINNET' | 'REGTEST';

// Spark address prefixes (same mapping as zappi-chain-watcher, proven against
// @buildonspark/spark-sdk 0.12.1): current form first, legacy form second.
// Sparkscan sends the legacy form (sp1...); wallets usually store the current
// form (spark1...). The bech32m data part is identical for both.
const PREFIXES: Record<Network, string[]> = {
  MAINNET: ['spark', 'sp'],
  REGTEST: ['sparkrt', 'sprt'],
};

const BECH32_LIMIT = 1024;
const COMPRESSED_PUBKEY = /^0[23][0-9a-fA-F]{64}$/;

function wordsFromIdentifier(
  identifier: string,
  network: Network,
): number[] | null {
  try {
    const decoded = bech32m.decode(identifier, BECH32_LIMIT);
    return PREFIXES[network].includes(decoded.prefix) ? decoded.words : null;
  } catch {
    return null;
  }
}

// Address payload = protobuf field 1 (tag 0x0a, length 0x21) + 33-byte identity pubkey.
function wordsFromPubkey(pubkey: string): number[] | null {
  if (!COMPRESSED_PUBKEY.test(pubkey)) return null;
  const payload = Buffer.from(`0a21${pubkey.toLowerCase()}`, 'hex');
  return bech32m.toWords(payload);
}

// All address strings for one side of a transfer. [] when nothing usable.
export function toAddressVariants(
  identifier: string | null | undefined,
  pubkey: string | null | undefined,
  network: Network,
): string[] {
  const words =
    (identifier ? wordsFromIdentifier(identifier, network) : null) ??
    (pubkey ? wordsFromPubkey(pubkey) : null);
  if (!words) return [];
  return PREFIXES[network].map((prefix) =>
    bech32m.encode(prefix, words, BECH32_LIMIT),
  );
}

// Canonical key for storage and matching: the bech32m words joined with the
// network prefix list. Same address under any HRP spelling collapses to one key.
export function canonicalKey(
  identifier: string | null | undefined,
  pubkey: string | null | undefined,
  network: Network,
): string | null {
  const words =
    (identifier ? wordsFromIdentifier(identifier, network) : null) ??
    (pubkey ? wordsFromPubkey(pubkey) : null);
  if (!words) return null;
  return `${network}:${words.join('.')}`;
}

// A Spark address the user registered. Returns null when it does not decode.
export function normalizeAddress(
  address: string,
  network: Network,
): { canonical: string; spark1: string; sp1: string } | null {
  const key = canonicalKey(address, null, network);
  if (!key) return null;
  const words = wordsFromIdentifier(address, network);
  if (!words) return null;
  const [current, legacy] = PREFIXES[network]!;
  return {
    canonical: key,
    spark1: bech32m.encode(current!, words, BECH32_LIMIT),
    sp1: bech32m.encode(legacy!, words, BECH32_LIMIT),
  };
}
