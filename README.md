# zappi-chain-watcher

A small service that listens to the Sparkscan live feed (firehose) and puts "go look" hints into the Redis queue `watcher-hints`, but only for transfers that involve a Zappi main wallet or an active pot. The watcher never writes to the database and never touches money. Nest reads the queue and re-reads Spark before writing anything.

Pipeline: firehose → filter (sats + USDB) → batcher (dedupe by `id:status`, every 1 s or 100) → read-only DB check → Redis queue `watcher-hints`.

**Wiki:** project knowledge lives in [`wiki/index.md`](wiki/index.md) (pipeline, job contract, money safety, config, health, runbooks). Agents: read [`AGENTS.md`](AGENTS.md) first.

## Run locally (without Docker)

```bash
npm ci
npm run dev          # uses .env.local
curl localhost:3100/healthz
npm run peek         # shows jobs in the watcher-hints queue, does not remove them
```

You need a local Redis and a local Postgres with the two tables (see `docs/readonly-db-user.sql` for the read-only user). `DEBUG=1 npm run dev` prints one line per in-scope transfer and `matched X/Y` per batch.

Checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

## Run locally with Docker

Docker Desktop must be running.

```bash
docker build -t zappi-chain-watcher .
docker run --rm --env-file .env.local -p 3100:3100 \
  -e REDIS_URL=redis://host.docker.internal:6380/0 \
  -e DATABASE_URL=postgresql://zappi_watcher_ro:CHANGE_ME@host.docker.internal:5432/zappi \
  zappi-chain-watcher
curl localhost:3100/healthz
```

Inside a container `localhost` is the container itself, not your Mac. Use `host.docker.internal` to reach Redis and Postgres running on the Mac (Docker Desktop provides this name). The `-e` flags override the values from `--env-file`. `/healthz` returns 503 until the first firehose message arrives, then 200.

## Environment variables

| Name | Default | Meaning |
|---|---|---|
| `SPARK_NETWORK` | `MAINNET` | `MAINNET` or `REGTEST` |
| `SPARKSCAN_WS_URL` | required | Sparkscan firehose WebSocket URL |
| `USDB_TOKEN_IDENTIFIER` | required | USDB token id, as it appears in the firehose `token_address` |
| `REDIS_URL` | required | Same Redis as Nest in that environment (queue `watcher-hints`) |
| `DATABASE_URL` | required | Postgres, **read-only user only** |
| `DB_RETRY_MS` | `30000` | Give up (exit 1) if the DB is down this long |
| `REDIS_RETRY_MS` | `30000` | Give up (exit 1) if Redis is down this long |
| `SILENCE_EXIT_MS` | `60000` | If no firehose message for this long, log, report to Sentry, reconnect, and keep `/healthz` at 503 until a fresh message |
| `BATCH_MS` / `BATCH_MAX` | `1000` / `100` | Flush a batch every 1 s or at 100 hints |
| `PORT` | `3100` | Port for `/healthz` |
| `SENTRY_DSN` | empty = off | Errors only |
| `DEBUG` | unset | `1` prints debug lines to the console |

See `.env.example`. Never commit `.env.local`.

## Railway deploy checklist (FOR THE DEVS, NOT DONE)

Nothing below has been done. No deploy, no Railway settings, no database changes.

- [ ] Create the read-only DB user with `docs/readonly-db-user.sql` (change the database name inside). Do not use the normal Nest DB user.
- [ ] Create a new Railway service for this repo in the same project and environment as Nest dev (staging first).
- [ ] Set variables: `DATABASE_URL` (read-only user), `REDIS_URL` (same Redis as Nest, private network), `SENTRY_DSN` (new Sentry project `zappi-chain-watcher`), `USDB_TOKEN_IDENTIFIER`, `SPARK_NETWORK`, `SPARKSCAN_WS_URL`.
- [ ] Replicas: **1** only.
- [ ] Restart policy: on failure.
- [ ] Deploy health check path: `/healthz`.
- [ ] Note: Railway "Config as Code" (`railway.toml`) is deprecated and new services cannot opt in ([docs](https://docs.railway.com/config-as-code)). The file is in the repo as documentation of the intended settings; set them in the dashboard or with Railway IaC (`.railway/railway.ts`, [docs](https://docs.railway.com/infrastructure-as-code)).
- [ ] Staging first, prod only after QA passes.
