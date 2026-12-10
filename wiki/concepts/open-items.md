---
title: Open items and later work
type: concept
about: known gaps, inconsistencies and planned later work for the watcher
origin: inferred
derived_from:
  - src/filter.ts
  - src/batcher.ts
  - src/main.ts
  - README.md
  - docker-compose.yml
  - docs/railway-handoff.md
updated: 2026-12-11
tags: [concept, open, later]
---

# Open items and later work

## Later (not v1)

- **Lightning and L1 as triggers.** Live-feed types `lightning_to_spark`, `spark_to_lightning`, `bitcoin_to_spark`, `spark_to_bitcoin`. Only triggers for existing Nest paths, never a row writer ([feed type names](feed-type-names.md)).
- **Reconnect gap fill.** The watcher does no backfill after a disconnect or restart, and the feed has no replay. Nest app-open catch-up covers it for now. Mosna chose: add the reconnect gap fill later.
- **Hidden multi-transfer receivers.** `token_multi_transfer` (and some sats transfers) can have the receiver side hidden (`Unknown` / `Multiple parties`). Then only a Zappi **sender** makes a hint. Resolving receivers through Sparkscan REST costs quota (default 200 requests/day without a key). Not in v1.
- **Moving the watcher into zappi-nest.** Listed as a later idea. Not decided.

## Open inconsistencies

- **Postgres port in docs.** `docker-compose.yml` and local `.env.local`: 5435. README Docker example and `.env.example`: 5432 ([configuration](configuration.md#known-inconsistency-open)).
- **Not committed.** The local `main` branch has no commits yet, and the GitHub repo state was not checked from here. The handoff says the code is not committed yet.
- **Nest consumer not built.** [Nest consumer](nest-consumer.md).

## Linked

- [Overview](../overview.md)
- [Nest consumer (planned)](nest-consumer.md)
