---
title: Configuration (environment variables)
type: concept
about: env var names, defaults and meanings for the watcher; no values
origin: asserted
derived_from:
  - src/config.ts
  - .env.example
  - README.md
  - docs/railway-handoff.md
  - docker-compose.yml
  - scripts/make-docker-env.sh
  - src/main.ts
updated: 2026-12-27
tags: [concept, config, env]
---

# Configuration (environment variables)

Names and meanings only. **Never write a real value** of `DATABASE_URL`, `REDIS_URL` or `SENTRY_DSN` into the wiki, logs or chat.

Parsed with zod in `src/config.ts`. A bad or missing variable stops the process at start with `Bad environment:` and exit 1. — `src/main.ts` (`readConfig`)

| Name | Required | Default | Meaning |
|---|---|---|---|
| `SPARK_NETWORK` | no | `MAINNET` | `MAINNET` or `REGTEST`. Picks the firehose channel `/transaction/network/<NETWORK>` and the address prefixes. Also used as the Sentry environment. |
| `SPARKSCAN_WS_URL` | yes | — | Sparkscan firehose WebSocket URL. Must start with `ws://` or `wss://`. |
| `USDB_TOKEN_IDENTIFIER` | yes | — | USDB token id as it appears in the firehose `token_address`. Token transfers with another token are dropped. |
| `REDIS_URL` | yes | — | Redis for the BullMQ queue `watcher-hints`. Must be the **same Redis as Nest** in that environment. |
| `DATABASE_URL` | yes | — | Postgres. **Read-only user only** (`docs/readonly-db-user.sql`). |
| `DB_RETRY_MS` | no | `30000` | Give up (exit 1) if the DB keeps failing this long. |
| `REDIS_RETRY_MS` | no | `30000` | Give up (exit 1) if Redis keeps failing this long. |
| `SILENCE_EXIT_MS` | no | `60000` | If no firehose message arrived for this long: log, report to Sentry, reconnect Centrifuge, re-arm the watch. Also the age limit for `/healthz`. |
| `BATCH_MS` | no | `1000` | Flush a batch every this many ms. |
| `BATCH_MAX` | no | `100` | Flush a batch when it holds this many hints. |
| `PORT` | no | `3100` | Port for `/healthz`. |
| `SENTRY_DSN` | no | empty = off | Sentry, errors only. |
| `DEBUG` | no | unset | `1` prints debug lines: network at start, one line per in-scope transfer (shortened addresses), `matched X/Y` per batch, firehose errors. Read straight from `process.env`, not in the zod schema. |

## Files

- `.env.example` — template with placeholders. Safe to commit.
- `.env.local` — real local values for `npm run dev` and `npm run peek`. Git-ignored. Never commit.
- `.env.docker` — made by `npm run docker:env` (`scripts/make-docker-env.sh`) from `.env.local`. Holds only `REDIS_URL` and `DATABASE_URL`, with `localhost` / `127.0.0.1` rewritten to `host.docker.internal`. Git-ignored and docker-ignored.

## Known inconsistency (open)

- **(asserted)** `docker-compose.yml` says local Postgres runs on the Mac on port **5435**. The local `.env.local` also points at port 5435. But the README Docker example and `.env.example` show port **5432**. — `docker-compose.yml`, `README.md`, `.env.example`
- Not resolved here. For the compose flow (`npm run watch:up`), the value comes from `.env.local` via `.env.docker`. See [run locally](../runbooks/local-run.md).

## Linked

- [Health and failures](health-and-failures.md)
- [Run locally](../runbooks/local-run.md)
- [Railway deploy handoff](../runbooks/railway-deploy.md)
