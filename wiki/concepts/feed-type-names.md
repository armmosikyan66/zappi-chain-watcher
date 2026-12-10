---
title: Live-feed vs REST type names
type: concept
about: Sparkscan live-feed type names compared with Sparkscan REST type names, and what v1 covers
origin: inferred
derived_from:
  - src/filter.ts
  - test/filter.test.ts
  - src/jobs.ts
updated: 2026-12-11
tags: [concept, sparkscan, lightning, l1]
---

# Live-feed vs REST type names

The Sparkscan **live feed** (firehose) and the Sparkscan **REST API** use different names for the same kinds of transfer. The watcher reads the live feed, so its filter uses live-feed names.

| Meaning | Live feed (what the watcher sees) | REST | Watcher v1 |
|---|---|---|---|
| Sats Spark to Spark | `spark_to_spark` | `spark_transfer` | **kept** |
| USDB token transfer | `token_transfer` | `token_transfer` | **kept** if `token_address` = USDB |
| USDB token multi transfer | `token_multi_transfer` | `token_multi_transfer` | **kept** if `token_address` = USDB |
| Lightning receive | `lightning_to_spark` | `lightning_payment` | dropped |
| Lightning send | `spark_to_lightning` | `lightning_payment` | dropped |
| Bitcoin L1 deposit | `bitcoin_to_spark` | `bitcoin_deposit` | dropped |
| Bitcoin L1 withdrawal | `spark_to_bitcoin` | `bitcoin_withdrawal` | dropped |
| Token mint / burn / create | `token_mint`, `token_burn`, `token_create` | same | dropped |

- **(asserted)** The filter keeps only `spark_to_spark` and USDB `token_transfer` / `token_multi_transfer`. The test lists the four Lightning/L1 names and mint/burn/create as dropped. — `src/filter.ts`, `test/filter.test.ts`
- **(asserted)** `WatcherHint.type` allows only the three kept types. — `src/jobs.ts`
- **(inferred)** The REST column and the type mapping come from the architect's live probes on 2026-12-10 (`/workspace/zappi-architect/nest-watcher-worker-research.md`, box). The Sparkscan docs page for the channel schema did not show the names in text. Treat the mapping as observed, not documented.
- **(inferred)** Volume from the same probe: Lightning about 25% of firehose messages, L1 about 2%.

## v1 and later

- **v1:** sats and USDB only.
- **Later:** Lightning and L1 may be added **as triggers only**. A trigger can make Nest run an existing path earlier (Lightning reconcile, L1 settle, deposit refresh). It must never write a row and never set `staticDepositSettled`. — architect plan `/workspace/zappi-architect/nest-watcher-worker-plan.md` section 14 ([open items](open-items.md)).

## Linked

- [Pipeline](pipeline.md)
- [Open items](open-items.md)
