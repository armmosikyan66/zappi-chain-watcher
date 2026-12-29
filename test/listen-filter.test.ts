import {
  defaultListenSet,
  MAINNET_USDB_TOKEN_IDENTIFIER,
  matchesListenSet,
} from '../src/listen.js';

const USDB = MAINNET_USDB_TOKEN_IDENTIFIER;
const defaults = defaultListenSet(USDB).map((e) => ({ ...e, enabled: true }));

describe('matchesListenSet', () => {
  it('keeps default Spark BTC and USDB rows', () => {
    expect(matchesListenSet('spark_to_spark', null, defaults)).toBe(true);
    expect(matchesListenSet('token_transfer', USDB, defaults)).toBe(true);
    expect(matchesListenSet('token_multi_transfer', USDB, defaults)).toBe(true);
  });

  it('drops Lightning, L1, mint, other tokens, and unknown future types', () => {
    expect(matchesListenSet('lightning_to_spark', null, defaults)).toBe(false);
    expect(matchesListenSet('spark_to_lightning', null, defaults)).toBe(false);
    expect(matchesListenSet('bitcoin_to_spark', null, defaults)).toBe(false);
    expect(matchesListenSet('spark_to_bitcoin', null, defaults)).toBe(false);
    expect(matchesListenSet('token_mint', USDB, defaults)).toBe(false);
    expect(matchesListenSet('token_transfer', 'btkn1other', defaults)).toBe(false);
    expect(matchesListenSet('future_spark_type', null, defaults)).toBe(false);
  });

  it('does not treat a token type with no token address as any token', () => {
    expect(matchesListenSet('token_transfer', null, defaults)).toBe(false);
    expect(matchesListenSet('token_multi_transfer', null, defaults)).toBe(false);
  });

  it('keeps a type after it is enabled and drops it after disable', () => {
    const enabled = [
      ...defaults,
      { type: 'lightning_to_spark', tokenAddress: null, enabled: true },
    ];
    expect(matchesListenSet('lightning_to_spark', null, enabled)).toBe(true);
    const disabled = enabled.map((row) =>
      row.type === 'lightning_to_spark' ? { ...row, enabled: false } : row,
    );
    expect(matchesListenSet('lightning_to_spark', null, disabled)).toBe(false);
  });
});
