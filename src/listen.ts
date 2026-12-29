export const MAINNET_USDB_TOKEN_IDENTIFIER =
  'btkn1xgrvjwey5ngcagvap2dzzvsy4uk8ua9x69k82dwvt5e7ef9drm9qztux87';

export const TOKEN_LISTEN_TYPES = new Set([
  'token_transfer',
  'token_multi_transfer',
  'token_mint',
  'token_burn',
  'token_create',
]);

export type ListenEntry = {
  type: string;
  tokenAddress: string | null;
};

export type ListenRow = ListenEntry & {
  enabled: boolean;
};

export function isTokenListenType(type: string): boolean {
  return TOKEN_LISTEN_TYPES.has(type) || type.startsWith('token_');
}

export function defaultListenSet(usdbTokenId: string): ListenEntry[] {
  return [
    { type: 'spark_to_spark', tokenAddress: null },
    { type: 'token_transfer', tokenAddress: usdbTokenId },
    { type: 'token_multi_transfer', tokenAddress: usdbTokenId },
  ];
}

export function normalizeListenEntry(input: {
  type: string;
  tokenAddress?: string | null | undefined;
}): { ok: true; entry: ListenEntry } | { ok: false; error: string } {
  const type = input.type.trim();
  if (!type) return { ok: false, error: 'type is required' };

  const raw = input.tokenAddress;
  const tokenAddress =
    raw === undefined || raw === null || raw.trim() === '' ? null : raw.trim();

  if (isTokenListenType(type)) {
    if (!tokenAddress) {
      return {
        ok: false,
        error: 'token types require tokenAddress; omitting it does not mean any token',
      };
    }
    return { ok: true, entry: { type, tokenAddress } };
  }

  if (tokenAddress) {
    return { ok: false, error: 'tokenAddress is only valid for token types' };
  }
  return { ok: true, entry: { type, tokenAddress: null } };
}

export function listenKey(entry: ListenEntry): string {
  return `${entry.type}\0${entry.tokenAddress ?? ''}`;
}

// Match a live or REST row against the enabled listen set.
// Token types require an exact tokenAddress; a missing address matches nothing.
// Unknown future types stay dropped until a listen row enables them.
export function matchesListenSet(
  type: string,
  tokenAddress: string | null,
  listen: Array<{ type: string; tokenAddress: string | null; enabled?: boolean }>,
): boolean {
  const enabled = listen.filter((row) => row.enabled !== false);
  if (isTokenListenType(type)) {
    if (!tokenAddress) return false;
    return enabled.some(
      (row) => row.type === type && row.tokenAddress === tokenAddress,
    );
  }
  return enabled.some((row) => row.type === type && row.tokenAddress === null);
}
