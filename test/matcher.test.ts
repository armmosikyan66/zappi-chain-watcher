import { matchTransaction } from '../src/matcher.js';
import type { WatchedAddress } from '../src/store.js';
import { canonicalKey } from '../src/address.js';

const A = {
  pubkey: '029243b5aebe09642516906783ff7ea5ccc1f5c0d923eeb0f6e475504d64fd4053',
  spark: 'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn',
  sp: 'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f',
};
const B = {
  pubkey: '038a1985fde6cb058840aa8bec91473f15a62779067d3eb8fe0e1484c5b115f108',
  spark: 'spark1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tugggasfzr',
  sp: 'sp1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tuggycjkme',
};

const watched = new Map<string, WatchedAddress>(
  [A, B].map((v, i) => {
    const canonical = canonicalKey(v.sp, null, 'MAINNET')!;
    return [
      canonical,
      {
        id: i + 1,
        canonical,
        address: v.spark,
        display: v.spark,
        label: null,
        createdAt: '2026-01-01T00:00:00Z',
      } satisfies WatchedAddress,
    ];
  }),
);

const baseTx = {
  id: 'tx1',
  network: 'MAINNET',
  type: 'spark_to_spark',
  status: 'sent',
  amountSats: '1000',
  tokenAmount: null,
  tokenAddress: null,
  fromIdentifier: null,
  fromPubkey: null,
  toIdentifier: null,
  toPubkey: null,
  bitcoinTxid: null,
  isPrivate: false,
  tokenIoDetails: null,
  updatedAt: null,
  processedAt: null,
};

describe('matchTransaction', () => {
  it('detects outgoing (legacy sp1 from)', () => {
    const matches = matchTransaction(
      { ...baseTx, fromIdentifier: A.sp, toIdentifier: 'sp1unknown' },
      watched,
      'MAINNET',
    );
    expect(matches).toEqual([
      { addressId: 1, canonical: watched.get(canonicalKey(A.sp, null, 'MAINNET')!)!.canonical, direction: 'outgoing' },
    ]);
  });

  it('detects incoming (spark1 spelling, pubkey fallback)', () => {
    const matches1 = matchTransaction(
      { ...baseTx, fromIdentifier: 'sp1unknown', toIdentifier: B.spark },
      watched,
      'MAINNET',
    );
    expect(matches1.map((m) => m.direction)).toEqual(['incoming']);

    const matches2 = matchTransaction(
      { ...baseTx, fromIdentifier: 'sp1unknown', toIdentifier: null, toPubkey: B.pubkey },
      watched,
      'MAINNET',
    );
    expect(matches2.map((m) => m.addressId)).toEqual([2]);
  });

  it('emits A outgoing and B incoming when watched A pays watched B', () => {
    const matches = matchTransaction(
      { ...baseTx, fromIdentifier: A.sp, toIdentifier: B.spark },
      watched,
      'MAINNET',
    );
    expect(matches).toHaveLength(2);
    const byId = Object.fromEntries(matches.map((m) => [m.addressId, m.direction]));
    expect(byId[1]).toBe('outgoing');
    expect(byId[2]).toBe('incoming');
  });

  it('marks internal only when one watched address sent to itself', () => {
    const matches = matchTransaction(
      { ...baseTx, fromIdentifier: A.sp, toIdentifier: A.spark },
      watched,
      'MAINNET',
    );
    expect(matches).toEqual([
      {
        addressId: 1,
        canonical: watched.get(canonicalKey(A.sp, null, 'MAINNET')!)!.canonical,
        direction: 'internal',
      },
    ]);
  });

  it('matches identifiers inside token_io_details', () => {
    const matches = matchTransaction(
      {
        ...baseTx,
        type: 'token_multi_transfer',
        tokenIoDetails: { outputs: [{ identifier: B.sp }] },
      },
      watched,
      'MAINNET',
    );
    expect(matches.map((m) => m.addressId)).toEqual([2]);
    expect(matches[0]?.direction).toBe('incoming');
  });

  it('returns [] for unrelated transactions and pubkey side is enough', () => {
    expect(
      matchTransaction({ ...baseTx, fromIdentifier: 'sp1x', toIdentifier: 'sp1y' }, watched, 'MAINNET'),
    ).toEqual([]);
    expect(
      matchTransaction({ ...baseTx, fromPubkey: 'not-a-key', toPubkey: null }, watched, 'MAINNET'),
    ).toEqual([]);
  });
});
