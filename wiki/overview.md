---
title: Overview
type: overview
about: what zappi-chain-watcher is and how it fits with Nest
origin: asserted
derived_from:
  - README.md
  - docs/railway-handoff.md
  - src/main.ts
  - src/filter.ts
  - src/jobs.ts
updated: 2026-12-11
tags: [overview, watcher]
---

# zappi-chain-watcher

A small Node.js service. It listens to the Sparkscan live feed (the "firehose"), keeps only transfers that touch a Zappi main wallet or an active pot, and puts small "go look" hints into the Redis BullMQ queue `watcher-hints`. Nest is planned to read that queue and re-read Spark before it writes anything ([Nest consumer](concepts/nest-consumer.md), planned, not built).

The watcher never writes to the database and never touches money. It is a hint only ([money safety](concepts/money-safety.md)).

## Pipeline in one line

Sparkscan firehose → [filter](concepts/pipeline.md#2-filter) (sats `spark_to_spark`, USDB `token_transfer` / `token_multi_transfer`) → [batcher](concepts/pipeline.md#3-batcher-1-s--100-with-in-memory-dedupe) (1 s or 100, dedupe by `id:status`) → [read-only DB match](concepts/pipeline.md#4-read-only-db-match) (`ZappiWalletLink` + non-archived `ZappiAgentPot`) → [Redis queue `watcher-hints`](concepts/job-contract.md).

## Scope

- **v1:** sats (`spark_to_spark`) and USDB (`token_transfer`, `token_multi_transfer`). Lightning and Bitcoin L1 are dropped by the filter today ([feed type names](concepts/feed-type-names.md)).
- **Status:** the code is written and tested locally. It is **not committed** (the local `main` branch has no commits yet) and **not deployed**. The Railway steps are a checklist for the devs ([Railway deploy handoff](runbooks/railway-deploy.md)).

## Where things are

| Path | What |
|---|---|
| `src/main.ts` | Wires the pipeline, one fatal exit path, SIGINT/SIGTERM shutdown |
| `src/firehose.ts` | Centrifuge client on `/transaction/network/<NETWORK>`, silence watch |
| `src/filter.ts` | Turns a firehose message into a hint, or drops it |
| `src/batcher.ts` | In-memory `id:status` dedupe, flush every `BATCH_MS` or at `BATCH_MAX` |
| `src/zappi-match.ts` | Keeps hints where sender or receiver is a Zappi address |
| `src/address.ts` | `sp1` / `spark1` address forms and pubkey → address |
| `src/db.ts` | The only SQL in the app: one read-only UNION query |
| `src/queue.ts` | Adds one BullMQ job per batch to `watcher-hints` |
| `src/retry-stage.ts` | Hold-in-memory and retry, give up after a limit |
| `src/jobs.ts` | Job contract shared with Nest ("copy this file as-is into zappi-nest") |
| `src/health.ts` | `GET /healthz` |
| `src/config.ts` | Env schema (zod) |
| `src/sentry.ts` | Sentry, errors only, off when `SENTRY_DSN` is empty |
| `scripts/` | `make-docker-env.sh`, `peek-hints.ts`, `seed-local-db.ts` |
| `docs/` | `railway-handoff.md`, `readonly-db-user.sql` |

## Layers of this wiki

| Layer | Path | Rule |
|---|---|---|
| Sources | the repo itself (`src/`, `test/`, `docs/`, `README.md`, Docker and Railway files) and the architect notes in `/workspace/zappi-architect/` on the box | This repo has no `raw/` folder. `derived_from` lists repo paths. |
| Wiki | `wiki/` | Agent-written. Start at [index](index.md). |
| Schema | `AGENTS.md` | Conventions, same style as the zappi-nest wiki. |
