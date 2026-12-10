import { Pool } from 'pg';

export type AddressDb = {
  // Which of these spark addresses belong to a main wallet or an active pot.
  findZappiAddresses: (addresses: string[]) => Promise<Set<string>>;
  close: () => Promise<void>;
};

// Read-only by design: the session is read-only and the query is the only SQL in the app.
const FIND_ZAPPI_ADDRESSES = `
  SELECT "sparkAddress" FROM "ZappiWalletLink" WHERE "sparkAddress" = ANY($1::text[])
  UNION
  SELECT "sparkAddress" FROM "ZappiAgentPot" WHERE "sparkAddress" = ANY($1::text[]) AND "archivedAt" IS NULL
`;

export function createDb(databaseUrl: string): AddressDb {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 2,
    connectionTimeoutMillis: 2000,
    application_name: 'zappi-chain-watcher',
    options: '-c default_transaction_read_only=on -c statement_timeout=2000',
  });
  pool.on('error', () => {}); // idle client errors; the next query reports the problem

  return {
    async findZappiAddresses(addresses) {
      if (addresses.length === 0) return new Set();
      const result = await pool.query<{ sparkAddress: string }>(
        FIND_ZAPPI_ADDRESSES,
        [addresses],
      );
      return new Set(result.rows.map((row) => row.sparkAddress));
    },
    close: () => pool.end(),
  };
}
