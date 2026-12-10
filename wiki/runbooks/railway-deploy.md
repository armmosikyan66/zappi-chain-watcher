---
title: Railway deploy handoff
type: runbook
about: checklist for the devs to deploy the watcher on Railway; nothing done yet
origin: asserted
derived_from:
  - docs/railway-handoff.md
  - railway.toml
  - Dockerfile
  - README.md
updated: 2026-12-11
tags: [runbook, railway, deploy]
---

# Railway deploy handoff

> **Status: NOT DONE.** Nothing is deployed. No Railway, database or env setting has been changed. The devs do this, routed by Bossna or Zappi Lead. Full checklist: [`docs/railway-handoff.md`](../../docs/railway-handoff.md).

## Settings to set (in the dashboard)

| Setting | Value |
|---|---|
| Source | GitHub `armmosikyan66/zappi-chain-watcher`, branch chosen by the devs (nothing committed yet) |
| Build | repo `Dockerfile` (multi-stage, node:22-alpine, non-root `node`, `CMD ["node", "dist/main.js"]`) |
| Replicas | **1** |
| Restart policy | On failure (max 10 retries in `railway.toml`) |
| Health check path | `/healthz` |
| Health check timeout | 120 s |
| Public domain / volume | none |

- **(asserted)** Railway "Config as Code" (`railway.toml` / `railway.json`) is **deprecated**. New services cannot opt in, and old files **stop being read on 2027-01-01**. Set the values in the dashboard or with Railway IaC (`.railway/railway.ts`). [`railway.toml`](../../railway.toml) is only a written record. — `railway.toml`, `docs/railway-handoff.md`

## Variables (names only)

`REDIS_URL` (same Redis as staging Nest, private network), `DATABASE_URL` (read-only role `zappi_watcher_ro`), `SENTRY_DSN`, `USDB_TOKEN_IDENTIFIER`, `SPARK_NETWORK` (`MAINNET`), `SPARKSCAN_WS_URL`, and the optional timers. See [configuration](../concepts/configuration.md).

## Order

1. Local test (done on the box and the Mac: build, health, queue, self-restart).
2. Staging deploy by the devs.
3. QA on staging.
4. Prod only after QA passes, with its own service, read-only DB user and env values.

- **(inferred)** If the Nest worker exists by then: Nest with `WATCHER_HINTS_ENABLED` on **first**, then the watcher ([Nest consumer](../concepts/nest-consumer.md)).

## Smoke test (staging)

- Deploy and health check pass; `/healthz` 200.
- A real Spark-to-Spark transfer between two Zappi staging users gives a job in `watcher-hints` within about 2 s (`npm run peek`).
- A transfer between two non-Zappi addresses gives no job.
- Only 1 replica.

## Rollback

Scale to 0 replicas or delete the service. Safe: the watcher writes nothing and moves no money. Nest keeps its webhook and catch-up paths.

## Linked

- [Health and failures](../concepts/health-and-failures.md)
- [Configuration](../concepts/configuration.md)
