import { bech32m } from 'bech32';

export type Network = 'MAINNET' | 'REGTEST';

// Spark address prefixes (from @buildonspark/spark-sdk 0.12.1): current form first, legacy form second.
// Sparkscan sends the legacy form, Nest stores the current form. The data part is identical.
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

// All address strings to look up in the DB for one side of a transfer. [] when nothing usable.
export function toAddressVariants(
  identifier: string | null,
  pubkey: string | null,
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
