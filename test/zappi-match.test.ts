import { jest } from '@jest/globals';
import { createMatchStage, filterZappiHints } from '../src/zappi-match.js';
import type { AddressDb } from '../src/db.js';
import type { WatcherHint } from '../src/jobs.js';

const KEY_A =
  '029243b5aebe09642516906783ff7ea5ccc1f5c0d923eeb0f6e475504d64fd4053';
const SPARK_A =
  'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn';
const SP_A =
  'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f';
const KEY_B =
  '038a1985fde6cb058840aa8bec91473f15a62779067d3eb8fe0e1484c5b115f108';
const SP_B =
  'sp1pgss8zsesh77djc93pq24zlvj9rn79dxyausvlf7hrlqu9yyckc3tuggycjkme';
const KEY_C =
  '0313b7ede6f4132d8146566a18582f52766c5a677172c8302918ccc3ba7e42bdb1';
const SP_C =
  'sp1pgssxyahahn0gyeds9r9v6sctqh4yanvtfnhzukgxq533nxrhfly90d35mv7k5';

function hint(
  id: string,
  from: [string | null, string | null],
  to: [string | null, string | null],
): WatcherHint {
  return {
    id,
    type: 'spark_to_spark',
    status: 'confirmed',
    fromIdentifier: from[0],
    fromPubkey: from[1],
    toIdentifier: to[0],
    toPubkey: to[1],
    tokenAddress: null,
  };
}

function fakeDb(zappi: string[]) {
  const calls: string[][] = [];
  const db: AddressDb = {
    findZappiAddresses: (addresses) => {
      calls.push(addresses);
      return Promise.resolve(
        new Set(addresses.filter((a) => zappi.includes(a))),
      );
    },
    close: () => Promise.resolve(),
  };
  return { db, calls };
}

describe('filterZappiHints', () => {
  it('keeps hints where the sender or the receiver is a Zappi address, with one query', async () => {
    const { db, calls } = fakeDb([SPARK_A]);
    const hints = [
      hint('from-zappi', [SP_A, KEY_A], [SP_B, KEY_B]),
      hint('to-zappi', [SP_B, KEY_B], [SP_A, KEY_A]),
      hint('unrelated', [SP_B, KEY_B], [SP_C, KEY_C]),
    ];
    const kept = await filterZappiHints(hints, db, 'MAINNET');
    expect(kept.map((h) => h.id)).toEqual(['from-zappi', 'to-zappi']);
    expect(calls).toHaveLength(1);
  });

  it('matches by pubkey when the identifier is missing', async () => {
    const { db } = fakeDb([SPARK_A]);
    const kept = await filterZappiHints(
      [hint('x', [null, null], [null, KEY_A])],
      db,
      'MAINNET',
    );
    expect(kept).toHaveLength(1);
  });

  it('drops hints with no usable address', async () => {
    const { db } = fakeDb([SPARK_A]);
    const kept = await filterZappiHints(
      [hint('x', [null, null], [null, null])],
      db,
      'MAINNET',
    );
    expect(kept).toEqual([]);
  });

  it('asks for both spark1 and sp1 forms, without duplicates', async () => {
    const { db, calls } = fakeDb([]);
    await filterZappiHints(
      [hint('x', [SP_A, KEY_A], [SP_A, KEY_A])],
      db,
      'MAINNET',
    );
    expect(calls[0]).toEqual([SPARK_A, SP_A]);
  });
});

describe('match stage', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('sends only matched hints, and nothing for an empty match', async () => {
    const { db } = fakeDb([SPARK_A]);
    const sent: string[][] = [];
    const stage = createMatchStage({
      db,
      network: 'MAINNET',
      send: (hints) => {
        sent.push(hints.map((h) => h.id));
        return Promise.resolve();
      },
      dbRetryMs: 30000,
      onFatal: jest.fn(),
    });
    await stage.push([hint('a', [SP_A, KEY_A], [SP_B, KEY_B])]);
    await stage.push([hint('b', [SP_B, KEY_B], [SP_C, KEY_C])]);
    await jest.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([['a']]);
  });

  it('holds batches while the DB is down and sends them in order when it is back', async () => {
    let up = false;
    const { db } = fakeDb([SPARK_A]);
    const flaky: AddressDb = {
      ...db,
      findZappiAddresses: (a) =>
        up ? db.findZappiAddresses(a) : Promise.reject(new Error('db down')),
    };
    const sent: string[] = [];
    const fatal = jest.fn();
    const stage = createMatchStage({
      db: flaky,
      network: 'MAINNET',
      send: (hints) => {
        sent.push(...hints.map((h) => h.id));
        return Promise.resolve();
      },
      dbRetryMs: 30000,
      onFatal: fatal,
    });
    await stage.push([hint('first', [SP_A, KEY_A], [SP_B, KEY_B])]);
    await stage.push([hint('second', [SP_B, KEY_B], [SP_A, KEY_A])]);
    await jest.advanceTimersByTimeAsync(10000);
    expect(sent).toEqual([]);
    expect(stage.pendingCount()).toBe(2);
    up = true;
    await jest.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual(['first', 'second']);
    expect(fatal).not.toHaveBeenCalled();
  });

  it('gives up after dbRetryMs', async () => {
    const fatal = jest.fn();
    const stage = createMatchStage({
      db: {
        findZappiAddresses: () => Promise.reject(new Error('db down')),
        close: () => Promise.resolve(),
      },
      network: 'MAINNET',
      send: () => Promise.resolve(),
      dbRetryMs: 30000,
      onFatal: fatal,
    });
    await stage.push([hint('a', [SP_A, KEY_A], [SP_B, KEY_B])]);
    await jest.advanceTimersByTimeAsync(29000);
    expect(fatal).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(2000);
    expect(fatal).toHaveBeenCalledTimes(1);
    expect((fatal.mock.calls[0]?.[0] as Error).message).toMatch(
      /Database unreachable for 30000 ms/,
    );
  });
});
