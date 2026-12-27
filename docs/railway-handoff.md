# zappi-chain-watcher: Railway handoff (for the devs)

Status: **not done**. Nothing is deployed and no Railway, database or env setting has been changed. This is a checklist for the devs, routed by Bossna or Zappi Lead.

## What the service is
A small Node service. It listens to the Sparkscan live feed, keeps only sats (`spark_to_spark`) and USDB token transfers, checks in a **read-only** way whether the sender or receiver is a Zappi main wallet or an active pot, and puts one hint batch per flush into the Redis BullMQ queue `watcher-hints`. It never writes to the database and never touches money. Nest (the `watcher-hints` worker, step 5, not built yet) reads the queue and re-reads Spark before writing anything.

## 1. Create the service
- New service in the **same Railway project and environment as staging Nest** (`develop`, api-dev).
- Source: GitHub repo `armmosikyan66/zappi-chain-watcher`, branch to be chosen by the devs (the code is not committed yet; Mosna commits it).
- Build: the repo `Dockerfile` (multi-stage, node:22-alpine, runs as non-root `node`, `CMD ["node", "dist/main.js"]`).

## 2. Dashboard settings
| Setting | Value |
|---|---|
| Replicas | **1** (never more; two watchers would double the hints) |
| Restart policy | On failure |
| Health check path | `/healthz` |
| Health check timeout | 120 s |
| Public domain | Not needed. `/healthz` is only used by the deploy check. |
| Volume | None |

`railway.toml` is in the repo as a written record of these settings. Railway "Config as Code" (`railway.toml`/`railway.json`) is **deprecated**, new services cannot opt in, and old files stop being read on 2027-01-01 ([Config as Code docs](https://docs.railway.com/config-as-code), [Infrastructure as Code docs](https://docs.railway.com/infrastructure-as-code)). So set the values above in the dashboard, or with Railway IaC (`.railway/railway.ts`). Also note the current reference lists `numReplicas` under `deploy.multiRegionConfig` per region, so check the replica count in the dashboard.

`/healthz` returns 503 until the first firehose message arrives, then 200. If the deploy health check keeps failing, look at the feed connection first.

## 3. Environment variables (values are not written here)
| Variable | Where the value comes from |
|---|---|
| `REDIS_URL` | The **same Redis as staging Nest**, through a Railway private-network reference variable (for example `${{Redis.REDIS_URL}}`, use the real Redis service name). Queue name `watcher-hints`. |
| `DATABASE_URL` | The **read-only role** `zappi_watcher_ro` created by `docs/readonly-db-user.sql`, against the **real staging database name** (edit the `GRANT CONNECT ON DATABASE` line). It can read only `ZappiWalletLink.sparkAddress` and `ZappiAgentPot.sparkAddress`, `archivedAt`. |
| `SENTRY_DSN` | New Sentry project `zappi-chain-watcher`. Empty means Sentry is off. |
| `USDB_TOKEN_IDENTIFIER` | The USDB token id for that network, the same value Nest uses (`USDB_TOKEN_IDENTIFIER`). |
| `SPARK_NETWORK` | `MAINNET`. The zappi-nest `develop` docs (`docs/environment-vars.md`) say `SPARK_NETWORK` is `MAINNET` on both staging and production. |
| `SPARKSCAN_WS_URL` | `wss://updates.sparkscan.io/connection/websocket` |
| `SILENCE_EXIT_MS` | `60000` (if the feed is silent this long: log, Sentry, reconnect; `/healthz` stays 503 until a fresh message) |
| `REDIS_RETRY_MS` / `DB_RETRY_MS` | `30000` (hold batches in memory, then exit 1) |
| `BATCH_MS` / `BATCH_MAX` | `1000` / `100` |
| `PORT` | `3100` |

## 4. Order
1. Local test on the Mac (done on the box and the Mac: build, health, queue, self-restart).
2. **Staging** deploy.
3. QA on staging.
4. **Prod** only after QA passes. Prod gets its own service, its own read-only DB user and its own env values.

## 5. Smoke test on staging
- [ ] Deploy succeeds and the deploy health check passes.
- [ ] `/healthz` returns 200 (from inside Railway's private network, or check the deploy status).
- [ ] Make a real test Spark-to-Spark transfer between two Zappi staging users. A job appears in `watcher-hints` within about 2 s. Read it without removing it (`npm run peek` against that Redis, or a read-only Redis client).
- [ ] A transfer between two non-Zappi addresses does not create a job.
- [ ] Errors reach Sentry: for example stop is not possible safely, so check that the Sentry project receives a test event, or wait for a real failure. Do not break staging Redis or the DB on purpose.
- [ ] Only 1 replica is running.

## 6. Rollback
Scale the service to 0 replicas or delete it. This is safe: the watcher writes nothing to the database and moves no money. Nest keeps its current webhook and catch-up paths. Jobs already in `watcher-hints` can stay; nothing reads them until the Nest worker exists.

## Open points for the devs
- Which branch of `zappi-chain-watcher` to deploy (nothing is committed yet).
- The real staging database name for the read-only role.
- Confirm the column names in the real schema match the SQL file (`"ZappiWalletLink"."sparkAddress"`, `"ZappiAgentPot"."sparkAddress"`, `"archivedAt"`).
