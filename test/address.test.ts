import { toAddressVariants } from '../src/address.js';

// Vectors generated with @buildonspark/spark-sdk 0.12.1 (encodeSparkAddress) and real Sparkscan sp1 ids.
const vectors = [
  {
    pubkey:
      '029243b5aebe09642516906783ff7ea5ccc1f5c0d923eeb0f6e475504d64fd4053',
    spark:
      'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn',
    sp: 'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f',
    sparkrt:
      'sparkrt1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06szndk4dqv',
  },
  {
    pubkey:
      '038a1985fde6cb058840aa8bec91473f15a62779067d3eb8fe0e1484c5b115f108',
    spark:
      'spark1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tugggasfzr',
    sp: 'sp1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tuggycjkme',
    sparkrt:
      'sparkrt1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tugg6m74wu',
  },
  {
    pubkey:
      '0313b7ede6f4132d8146566a18582f52766c5a677172c8302918ccc3ba7e42bdb1',
    spark:
      'spark1pgssxyahahn0gyeds9r9v6sctqh4yanvtfnhzukgxq533nxrhfly90d3c7wp0w',
    sp: 'sp1pgssxyahahn0gyeds9r9v6sctqh4yanvtfnhzukgxq533nxrhfly90d35mv7k5',
    sparkrt:
      'sparkrt1pgssxyahahn0gyeds9r9v6sctqh4yanvtfnhzukgxq533nxrhfly90d32cqar3',
  },
];

describe('toAddressVariants', () => {
  it.each(vectors)(
    'converts a firehose sp1 identifier to spark1 and sp1',
    (v) => {
      expect(toAddressVariants(v.sp, null, 'MAINNET')).toEqual([v.spark, v.sp]);
    },
  );

  it.each(vectors)('accepts a spark1 identifier too', (v) => {
    expect(toAddressVariants(v.spark, null, 'MAINNET')).toEqual([
      v.spark,
      v.sp,
    ]);
  });

  it.each(vectors)('builds both forms from a 33-byte pubkey', (v) => {
    expect(toAddressVariants(null, v.pubkey, 'MAINNET')).toEqual([
      v.spark,
      v.sp,
    ]);
    expect(toAddressVariants(null, v.pubkey.toUpperCase(), 'MAINNET')).toEqual([
      v.spark,
      v.sp,
    ]);
  });

  it('prefers a valid identifier and falls back to the pubkey when it is invalid', () => {
    const v = vectors[0]!;
    expect(toAddressVariants('Unknown', v.pubkey, 'MAINNET')).toEqual([
      v.spark,
      v.sp,
    ]);
  });

  it('uses the regtest prefixes on REGTEST', () => {
    const v = vectors[0]!;
    expect(toAddressVariants(null, v.pubkey, 'REGTEST')[0]).toBe(v.sparkrt);
    expect(toAddressVariants(null, v.pubkey, 'REGTEST')[1]).toMatch(
      /^sprt1pgss/,
    );
  });

  it('rejects an identifier from the other network', () => {
    const v = vectors[0]!;
    expect(toAddressVariants(v.sp, null, 'REGTEST')).toEqual([]);
  });

  it('returns [] for invalid input', () => {
    expect(toAddressVariants(null, null, 'MAINNET')).toEqual([]);
    expect(toAddressVariants('Bitcoin', null, 'MAINNET')).toEqual([]);
    expect(toAddressVariants('sp1notvalid', 'zz', 'MAINNET')).toEqual([]);
    expect(toAddressVariants(null, '04' + 'ab'.repeat(32), 'MAINNET')).toEqual(
      [],
    );
    expect(toAddressVariants(null, '02ab', 'MAINNET')).toEqual([]);
  });
});
