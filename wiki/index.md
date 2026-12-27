---
title: Wiki index
type: overview
about: catalog of all zappi-chain-watcher wiki pages
origin: inferred
updated: 2026-12-27
last_change: 2026-12-27 Firehose silence reconnects instead of exiting. See wiki/log.md.
tags: [index]
---

# Index

Catalog of the zappi-chain-watcher wiki. Read this first, then open only the pages you need. Conventions: [`AGENTS.md`](../AGENTS.md).

## Overview

- [Overview](overview.md) — what the watcher is: Sparkscan live feed → hints in Redis queue `watcher-hints` for Zappi wallets and active pots; hint only, never writes the DB

## Concepts

- [Pipeline](concepts/pipeline.md) — firehose → filter (sats + USDB) → 1 s/100 batcher with in-memory `id:status` dedupe → read-only DB match → queue; mermaid diagram
- [Job contract (`watcher-hints`)](concepts/job-contract.md) — one BullMQ job per batch, name `hints`, data `{ v: 1, hints[] }`, no `jobId`, exact hint fields from `src/jobs.ts`
- [Money safety](concepts/money-safety.md) — the watcher is a hint only; read-only DB; Nest re-reads Spark through `SparkCaptureInbox.accept()`; nothing is credited on an unverified hint
- [Live-feed vs REST type names](concepts/feed-type-names.md) — `lightning_to_spark`/`spark_to_lightning` = REST `lightning_payment`, `bitcoin_to_spark` = `bitcoin_deposit`, `spark_to_bitcoin` = `bitcoin_withdrawal`; v1 sats + USDB only
- [Configuration](concepts/configuration.md) — env var names, defaults and meanings, no values
- [Health and failures](concepts/health-and-failures.md) — `/healthz` on 3100, 60 s silence reconnect, 30 s Redis/DB give-up, shutdown, restart policy
- [Nest consumer (planned)](concepts/nest-consumer.md) — planned `watcher-hints` worker in zappi-nest behind `WATCHER_HINTS_ENABLED` (off when unset), start order, alerts
- [Open items and later work](concepts/open-items.md) — Lightning/L1 triggers, reconnect gap fill, hidden multi-transfer receivers, moving into zappi-nest, doc inconsistencies

## Runbooks

- [Run locally](runbooks/local-run.md) — `npm run dev`, Docker compose `watch:up` / `watch:down` / `watch:logs`, `docker:env`, `host.docker.internal`, `peek`
- [Tests](runbooks/tests.md) — `npm test`, what each of the 8 test files covers
- [Railway deploy handoff](runbooks/railway-deploy.md) — dev checklist, not done; `railway.toml` config-as-code deprecated, stops being read on 2027-01-01

## Log

- [Log](log.md) — append-only timeline
