import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerAddress, unregisterAddress } from '../src/addresses.js';
import { createStore } from '../src/store.js';
import type { BackfillResult } from '../src/backfill.js';

const A_SPARK = 'spark1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznlsm3vn';
const A_SP = 'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f';

function tmpStore() {
  const dir = mkdtempSync(join(tmpdir(), 'watcher-addr-'));
  return createStore(join(dir, 'test.db'));
}

describe('registerAddress', () => {
  it('backfills on first register and skips REST backfill on re-register', async () => {
    const store = tmpStore();
    const calls: string[] = [];
    const backfill = async (
      _addressId: number,
      display: string,
    ): Promise<BackfillResult> => {
      calls.push(display);
      return { fetched: 2, inserted: 2, pages: 1 };
    };
    try {
      const first = await registerAddress({
        store,
        network: 'MAINNET',
        address: A_SP,
        label: 'main:1',
        backfill,
      });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.backfill.inserted).toBe(2);
      expect(calls).toEqual([A_SPARK]);

      const again = await registerAddress({
        store,
        network: 'MAINNET',
        address: A_SPARK,
        label: 'main:1',
        backfill,
      });
      expect(again.ok).toBe(true);
      if (!again.ok) return;
      expect(again.watched.id).toBe(first.watched.id);
      expect(again.backfill).toEqual({ fetched: 0, inserted: 0, pages: 0 });
      expect(calls).toHaveLength(1);
      expect(store.listWatched()).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('treats sp1 and spark1 as the same watched key', async () => {
    const store = tmpStore();
    try {
      await registerAddress({
        store,
        network: 'MAINNET',
        address: A_SPARK,
        label: null,
        backfill: async () => ({ fetched: 0, inserted: 0, pages: 0 }),
      });
      expect(unregisterAddress(store, 'MAINNET', A_SP)).toBe(true);
      expect(store.listWatched()).toHaveLength(0);
    } finally {
      store.close();
    }
  });
});
