import { normalizeFeedMessage, parseData, collectIoIdentifiers } from '../src/feed-message.js';

// Real publication captured live from updates.sparkscan.io on 2026-12-28.
const realTx = {
  id: 'cdaef94f-b370-54e2-a8a0-e8e344312913',
  network: 'MAINNET',
  type: 'spark_to_spark',
  status: 'sent',
  amount_sats: '53552',
  token_amount: null,
  token_address: null,
  from_identifier: 'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f',
  from_pubkey: '029243b5aebe09642516906783ff7ea5ccc1f5c0d923eeb0f6e475504d64fd4053',
  to_identifier: 'sp1pgss972ukddxgv03a9yt88ynzyuxvdtjhzayrg8ereyk5g5n4aldzqg4qukz67',
  to_pubkey: '02f95cb35a6431f1e948b39c931138663572b8ba41a0f91e496a2293af7ed10115',
  bitcoin_txid: null,
  is_private: false,
  updated_at: '2026-12-28T08:01:15.516473Z',
  expired_time: null,
  processed_at: '2026-12-28T08:01:16.140837Z',
};

describe('parseData', () => {
  it('parses the JSON-string payload Sparkscan publishes', () => {
    const raw = JSON.stringify(realTx);
    expect(parseData(raw)).toEqual(realTx);
  });

  it('passes through objects and returns null for broken JSON', () => {
    expect(parseData(realTx)).toEqual(realTx);
    expect(parseData('{oops')).toBeNull();
  });
});

describe('normalizeFeedMessage', () => {
  it('normalizes a real spark_to_spark transaction', () => {
    const tx = normalizeFeedMessage(realTx);
    expect(tx).not.toBeNull();
    expect(tx?.id).toBe(realTx.id);
    expect(tx?.type).toBe('spark_to_spark');
    expect(tx?.amountSats).toBe('53552');
    expect(tx?.isPrivate).toBe(false);
    expect(tx?.fromIdentifier).toBe(realTx.from_identifier);
  });

  it('cleans placeholder identifiers', () => {
    const tx = normalizeFeedMessage({
      ...realTx,
      id: 'x1',
      type: 'spark_to_lightning',
      from_identifier: '',
      to_identifier: 'Unknown',
      from_pubkey: 'Bitcoin',
      amount_sats: null,
    });
    expect(tx?.fromIdentifier).toBeNull();
    expect(tx?.toIdentifier).toBeNull();
    expect(tx?.fromPubkey).toBeNull();
    expect(tx?.amountSats).toBeNull();
  });

  it('returns null without id/type/status and for wrong shapes', () => {
    expect(normalizeFeedMessage({ type: 'spark_to_spark' })).toBeNull();
    expect(normalizeFeedMessage('a string')).toBeNull();
    expect(normalizeFeedMessage(null)).toBeNull();
  });

  it('accepts a token_transfer with unknown extra fields', () => {
    const tx = normalizeFeedMessage({
      ...realTx,
      id: 't1',
      type: 'token_transfer',
      token_address: 'btkn1usdb',
      token_amount: '123456789',
      some_future_field: { nested: true },
    });
    expect(tx?.tokenAddress).toBe('btkn1usdb');
    expect(tx?.tokenAmount).toBe('123456789');
  });
});

describe('collectIoIdentifiers', () => {
  it('finds identifiers inside the undocumented token_io_details blob', () => {
    const details = {
      inputs: [{ identifier: 'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f' }],
      outputs: [
        { address: 'spark1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tugggasfzr' },
        { junk: 'hello' },
      ],
    };
    expect(collectIoIdentifiers(details)).toEqual([
      'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f',
      'spark1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tugggasfzr',
    ]);
  });

  it('handles missing or primitive details', () => {
    expect(collectIoIdentifiers(null)).toEqual([]);
    expect(collectIoIdentifiers('flat string')).toEqual([]);
    expect(collectIoIdentifiers(42)).toEqual([]);
  });
});
