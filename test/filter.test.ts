import { toHint } from '../src/filter.js';

const USDB = 'btkn1usdb';

const base = {
  id: 'abc',
  status: 'confirmed',
  from_pubkey: '02aa',
  to_pubkey: '03bb',
  from_identifier: 'sp1from',
  to_identifier: 'sp1to',
  token_address: null,
};

describe('toHint', () => {
  it('passes spark_to_spark (sats)', () => {
    const hint = toHint({ ...base, type: 'spark_to_spark' }, USDB);
    expect(hint).toEqual({
      id: 'abc',
      type: 'spark_to_spark',
      status: 'confirmed',
      fromPubkey: '02aa',
      toPubkey: '03bb',
      fromIdentifier: 'sp1from',
      toIdentifier: 'sp1to',
      tokenAddress: null,
    });
  });

  it('passes token_transfer and token_multi_transfer for USDB', () => {
    expect(
      toHint({ ...base, type: 'token_transfer', token_address: USDB }, USDB)
        ?.tokenAddress,
    ).toBe(USDB);
    expect(
      toHint(
        { ...base, type: 'token_multi_transfer', token_address: USDB },
        USDB,
      )?.type,
    ).toBe('token_multi_transfer');
  });

  it('drops other tokens', () => {
    expect(
      toHint(
        { ...base, type: 'token_transfer', token_address: 'btkn1other' },
        USDB,
      ),
    ).toBeNull();
  });

  it('drops lightning, bitcoin, mint, burn and create', () => {
    for (const type of [
      'spark_to_lightning',
      'lightning_to_spark',
      'spark_to_bitcoin',
      'bitcoin_to_spark',
      'token_mint',
      'token_burn',
      'token_create',
    ]) {
      expect(toHint({ ...base, type, token_address: USDB }, USDB)).toBeNull();
    }
  });

  it('maps Unknown, Bitcoin and empty placeholders to null', () => {
    const hint = toHint(
      {
        ...base,
        type: 'token_multi_transfer',
        token_address: USDB,
        to_identifier: 'Unknown',
        from_identifier: '',
        to_pubkey: null,
      },
      USDB,
    );
    expect(hint?.toIdentifier).toBeNull();
    expect(hint?.fromIdentifier).toBeNull();
    expect(hint?.toPubkey).toBeNull();
  });

  it('drops garbage input', () => {
    expect(toHint(null, USDB)).toBeNull();
    expect(toHint('text', USDB)).toBeNull();
    expect(toHint({ type: 'spark_to_spark' }, USDB)).toBeNull();
  });
});
