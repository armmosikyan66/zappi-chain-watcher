import { toAddressVariants, canonicalKey, normalizeAddress } from '../src/address.js';

// Vectors generated with @buildonspark/spark-sdk 0.12.1 (encodeSparkAddress) and real Sparkscan sp1 ids.
const vectors = [
  {
    pubkey: '029243b5aebe09642516906783ff7ea5ccc1f5c0d923eeb0f6e475504d64fd4053',
    spark: 'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn',
    sp: 'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f',
  },
  {
    pubkey: '038a1985fde6cb058840aa8bec91473f15a62779067d3eb8fe0e1484c5b115f108',
    spark: 'spark1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tugggasfzr',
    sp: 'sp1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tuggycjkme',
  },
];

describe('toAddressVariants', () => {
  it.each(vectors)('converts a firehose sp1 identifier to spark1 and sp1', (v) => {
    expect(toAddressVariants(v.sp, null, 'MAINNET')).toEqual([v.spark, v.sp]);
  });

  it.each(vectors)('accepts a spark1 identifier too', (v) => {
    expect(toAddressVariants(v.spark, null, 'MAINNET')).toEqual([v.spark, v.sp]);
  });

  it.each(vectors)('builds both forms from a 33-byte pubkey', (v) => {
    expect(toAddressVariants(null, v.pubkey, 'MAINNET')).toEqual([v.spark, v.sp]);
    expect(toAddressVariants(null, v.pubkey.toUpperCase(), 'MAINNET')).toEqual([
      v.spark,
      v.sp,
    ]);
  });

  it('returns [] for garbage', () => {
    expect(toAddressVariants('not-bech32', null, 'MAINNET')).toEqual([]);
    expect(toAddressVariants(null, '0xdeadbeef', 'MAINNET')).toEqual([]);
    expect(toAddressVariants(null, null, 'MAINNET')).toEqual([]);
  });
});

describe('canonicalKey', () => {
  it.each(vectors)('collapses sp1 and spark1 spellings to one key', (v) => {
    expect(canonicalKey(v.sp, null, 'MAINNET')).toBe(canonicalKey(v.spark, null, 'MAINNET'));
    expect(canonicalKey(null, v.pubkey, 'MAINNET')).toBe(canonicalKey(v.sp, null, 'MAINNET'));
  });

  it('returns null for unusable input', () => {
    expect(canonicalKey('junk', null, 'MAINNET')).toBeNull();
  });
});

describe('normalizeAddress', () => {
  it('normalizes any spelling into display + legacy forms', () => {
    const v = vectors[0]!;
    const norm = normalizeAddress(v.sp, 'MAINNET');
    expect(norm).toEqual({
      canonical: canonicalKey(v.sp, null, 'MAINNET'),
      spark1: v.spark,
      sp1: v.sp,
    });
    const norm2 = normalizeAddress(v.spark, 'MAINNET');
    expect(norm2?.spark1).toBe(v.spark);
    expect(norm2?.canonical).toBe(norm?.canonical);
  });

  it('rejects invalid addresses', () => {
    expect(normalizeAddress('hello world', 'MAINNET')).toBeNull();
    expect(normalizeAddress('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', 'MAINNET')).toBeNull();
  });
});
