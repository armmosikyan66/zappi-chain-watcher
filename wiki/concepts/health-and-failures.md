---
title: Health and failures
type: concept
about: /healthz, silence reconnect, Redis/DB give-up, shutdown, restart policy
origin: asserted
derived_from:
  - src/health.ts
  - src/firehose.ts
  - src/retry-stage.ts
  - src/main.ts
  - src/queue.ts
  - src/zappi-match.ts
  - railway.toml
  - docker-compose.yml
  - Dockerfile
updated: 2026-12-27
tags: [concept, health, failures, restart]
---

# Health and failures

## `/healthz` (port 3100)

- **(asserted)** Plain Node HTTP server on `PORT` (default 3100). Only `GET /healthz` answers: `200 ok` or `503 unhealthy`. Other paths or methods get `404 not found`. — `src/health.ts`
- **(asserted)** Healthy means: the firehose client is **connected**, at least **one message** arrived, and the last message is not older than `SILENCE_EXIT_MS`. So it is 503 until the first firehose message. — `src/health.ts` (`isHealthy`)
- **(asserted)** `/healthz` does **not** check Redis or the database. — `src/health.ts`
- **(asserted)** The Docker image has no Docker `HEALTHCHECK` on purpose; Railway's deploy health check uses `/healthz`. — `Dockerfile`

## Firehose silence (non-fatal)

- **(asserted)** No message for `SILENCE_EXIT_MS` (default 60 s) keeps the process running. The clock starts when the watch starts, so a feed that never connects also triggers it. Checked every 5 s. — `src/firehose.ts` (`watchSilence`)
- **(asserted)** On silence, `startFirehose` forces a Centrifuge reconnect (`disconnect()`, `subscribe()`, `connect()`), re-arms the silence watch, then calls `onSilent`. — `src/firehose.ts`
- **(asserted)** `src/main.ts` logs `firehose silent for <SILENCE_EXIT_MS> ms; reconnecting` and reports the error to Sentry. Redis, Postgres, the batcher and the health server stay up. — `src/main.ts`
- **(asserted)** After re-arm, a later gap of `SILENCE_EXIT_MS` can fire again. A publication also resets the clock. — `src/firehose.ts` (`watchSilence`), `test/silence.test.ts`
- **(asserted)** `/healthz` stays 503 while the client is disconnected or the last message is older than `SILENCE_EXIT_MS`, and returns 200 after a fresh publication. — `src/health.ts`

## Exits (exit code 1)

All fatal problems go through one path in `src/main.ts` (`die`): log `fatal (<source>)`, report to Sentry, stop the batcher, flush the batcher's buffer into the match stage, flush Sentry, `process.exit(1)`.

| Cause | When | Source |
|---|---|---|
| Bad env | at start | `src/main.ts` |
| Database down | the DB check keeps failing for `DB_RETRY_MS` (default 30 s) | `src/zappi-match.ts`, `src/retry-stage.ts` |
| Redis down | adding the job keeps failing for `REDIS_RETRY_MS` (default 30 s) | `src/queue.ts`, `src/retry-stage.ts` |

- **(asserted)** While Redis or the DB is down, batches wait in memory and are retried every 1 s, in order. — `src/retry-stage.ts`

## Graceful shutdown

- **(asserted)** SIGINT / SIGTERM: stop the firehose, stop the batcher, close health, flush the batcher, then close the match stage, the queue and the DB, flush Sentry, `process.exit(0)`. — `src/main.ts`
- **(asserted)** `close()` on a retry stage waits up to 3 s for pending items, then stops. — `src/retry-stage.ts`

## What can be lost

- **(inferred)** On a **fatal** exit, `die` does not wait for the match stage or the Redis stage, so batches held in memory (waiting for the DB or Redis) are lost. On a graceful shutdown they get up to 3 s.
- **(inferred)** Messages that arrive while the firehose is disconnected, and messages from while the process is down, are not replayed (subscription `recoverable=false` in the architect probe). No reconnect gap fill exists in v1. Nest's app-open catch-up and the existing webhook cover those gaps ([open items](open-items.md)).

## Restart policy

| Where | Setting | Source |
|---|---|---|
| Railway (intended) | restart **on failure**, max 10 retries, 1 replica, health check `/healthz`, timeout 120 s | `railway.toml`, `docs/railway-handoff.md` |
| Local Docker compose | `restart: unless-stopped` | `docker-compose.yml` |

- **(asserted)** Railway "Config as Code" (`railway.toml`) is deprecated, new services cannot opt in, and old files stop being read on 2027-01-01. Set the values in the dashboard or with Railway IaC. — `railway.toml`, `docs/railway-handoff.md`
- **(asserted)** One replica only: two watchers would double the hints. — `docs/railway-handoff.md`

## Linked

- [Pipeline](pipeline.md)
- [Configuration](configuration.md)
- [Railway deploy handoff](../runbooks/railway-deploy.md)
