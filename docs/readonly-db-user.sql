-- Read-only database user for zappi-chain-watcher.
-- Run as a database admin, once per database (local test DB, staging, prod):
--   psql "$ADMIN_DATABASE_URL" -v pw='THE-PASSWORD' -f docs/readonly-db-user.sql
-- The watcher only needs to know which spark addresses belong to a main wallet or an active pot.
-- It can read exactly three columns and can never write.

CREATE ROLE zappi_watcher_ro LOGIN PASSWORD :'pw';

GRANT CONNECT ON DATABASE zappi TO zappi_watcher_ro;  -- change "zappi" to the real database name
GRANT USAGE ON SCHEMA public TO zappi_watcher_ro;

GRANT SELECT ("sparkAddress") ON "ZappiWalletLink" TO zappi_watcher_ro;
GRANT SELECT ("sparkAddress", "archivedAt") ON "ZappiAgentPot" TO zappi_watcher_ro;

ALTER ROLE zappi_watcher_ro SET default_transaction_read_only = on;
ALTER ROLE zappi_watcher_ro SET statement_timeout = '2s';
