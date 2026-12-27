---
title: Pipeline
type: concept
about: how a firehose message becomes a hint in the watcher-hints queue
origin: asserted
derived_from:
  - src/main.ts
  - src/firehose.ts
  - src/filter.ts
  - src/batcher.ts
  - src/zappi-match.ts
  - src/address.ts
  - src/db.ts
  - src/queue.ts
  - src/retry-stage.ts
  - docs/readonly-db-user.sql
updated: 2026-12-27
tags: [concept, watcher, pipeline, firehose]
---

# Pipeline

How one Sparkscan live-feed message becomes (or does not become) a hint in the Redis queue `watcher-hints`. The output format is the [job contract](job-contract.md). The safety limits are in [money safety](money-safety.md).

```mermaid
flowchart LR
  SS[Sparkscan live feed<br/>Centrifuge channel<br/>/transaction/network/MAINNET] --> FH[firehose.ts<br/>parse JSON, silence watch]
  FH --> F{filter.ts<br/>in scope?}
  F -->|spark_to_spark| B
  F -->|token_transfer / token_multi_transfer<br/>and token_address = USDB| B
  F -->|Lightning, L1, mint, burn, create, bad shape| X[dropped]
  B[batcher.ts<br/>dedupe id:status in memory<br/>flush every 1 s or 100]
  B --> M[zappi-match.ts<br/>one read-only DB query per batch]
  M -->|read only| DB[(Postgres<br/>ZappiWalletLink<br/>ZappiAgentPot archivedAt IS NULL)]
  M -->|no Zappi side| X
  M -->|matched hints| Q[queue.ts<br/>one BullMQ job per batch]
  Q --> R[(Redis<br/>queue watcher-hints)]
  R -.->|planned, not built| N[Nest watcher-hints worker<br/>SparkCaptureInbox.accept]
  H[/GET :3100/healthz/] -.-> FH
```

## 1. Firehose

- **(asserted)** `startFirehose` uses the `centrifuge` client with `ws` and subscribes to `/transaction/network/<SPARK_NETWORK>`. — `src/firehose.ts`
- **(asserted)** Publication data is a JSON string; an object is accepted too. Bad JSON becomes `null` and is dropped by the filter. — `src/firehose.ts` (`parseData`)
- **(asserted)** A short disconnect is not fatal: Centrifuge reconnects by itself. Silence for `SILENCE_EXIT_MS` forces `disconnect()`, `subscribe()` and `connect()`, re-arms the watch, logs a non-fatal line and reports to Sentry. The process stays up. — `src/firehose.ts`, `src/main.ts`
- **(inferred)** Messages missed during a disconnect are not replayed. The firehose probe saw `recoverable=false` on the subscription. The watcher does no gap fill ([open items](open-items.md)). — architect probe findings `/workspace/zappi-architect/firehose-probe/findings.md` (box)

## 2. Filter

- **(asserted)** `toHint` passes only:
  - `spark_to_spark` (sats), any token address;
  - `token_transfer` and `token_multi_transfer` **only when** `token_address` equals `USDB_TOKEN_IDENTIFIER`. — `src/filter.ts` (`isInScope`)
- **(asserted)** Dropped: `lightning_to_spark`, `spark_to_lightning`, `bitcoin_to_spark`, `spark_to_bitcoin`, `token_mint`, `token_burn`, `token_create`, other tokens, and any message without string `id`, `type` and `status`. — `src/filter.ts`, `test/filter.test.ts`
- **(asserted)** Placeholders `""`, `"Unknown"` and `"Bitcoin"` in the pubkey / identifier / token fields become `null`. — `src/filter.ts` (`PLACEHOLDERS`)
- **(asserted)** The hint has no amount. — `src/jobs.ts`, `src/filter.ts`

## 3. Batcher (1 s / 100, with in-memory dedupe)

- **(asserted)** Dedupe key is `${id}:${status}`. The same id with a new status (for example `pending` then `confirmed`) passes again. — `src/batcher.ts`, `test/batcher.test.ts`
- **(asserted)** The seen-key set keeps the last 10,000 keys (default `dedupeLimit`) and forgets the oldest first. It lives only in memory, so a restart forgets it. — `src/batcher.ts` (`createSeenKeys`)
- **(asserted)** A batch is flushed every `BATCH_MS` (default 1000) or as soon as it holds `BATCH_MAX` (default 100) hints. Empty batches are never flushed. — `src/batcher.ts`

## 4. Read-only DB match

- **(asserted)** For each side (from, to), `toAddressVariants` builds both address forms: current `spark1...` and legacy `sp1...` on MAINNET (`sparkrt` / `sprt` on REGTEST). It uses the identifier when it decodes as bech32m with a known prefix, otherwise it builds the address from the 33-byte compressed pubkey. — `src/address.ts`
- **(asserted)** Why both forms: Sparkscan sends the legacy `sp1` form, Nest stores the current `spark1` form. The data part is the same. — `src/address.ts` (comment), `test/address.test.ts`
- **(asserted)** One query per batch, a UNION of two SELECTs:

```sql
SELECT "sparkAddress" FROM "ZappiWalletLink" WHERE "sparkAddress" = ANY($1::text[])
UNION
SELECT "sparkAddress" FROM "ZappiAgentPot" WHERE "sparkAddress" = ANY($1::text[]) AND "archivedAt" IS NULL
```

  — `src/db.ts`
- **(asserted)** A hint is kept when the sender **or** the receiver matches. Hints with no usable address on either side are dropped. A batch with no match sends nothing. — `src/zappi-match.ts`, `test/zappi-match.test.ts`
- **(asserted)** The DB session is read-only (`default_transaction_read_only=on`, `statement_timeout=2000`), pool max 2, connect timeout 2 s, `application_name=zappi-chain-watcher`. — `src/db.ts`
- **(asserted)** The planned DB user `zappi_watcher_ro` gets column-level SELECT on only `ZappiWalletLink.sparkAddress`, `ZappiAgentPot.sparkAddress` and `ZappiAgentPot.archivedAt`, and is set read-only. — `docs/readonly-db-user.sql`
- **(inferred)** A `token_multi_transfer` whose receiver side is hidden (`to_identifier` `Unknown` or `Multiple parties`) is kept only if its **sender** is a Zappi address. A Zappi receiver of such a transfer gets no hint ([open items](open-items.md)).

## 5. Queue

- **(asserted)** The match stage sends matched hints to `hintsQueue.send`, which adds **one BullMQ job per batch** named `hints` with data `{ v: 1, hints }` and no `jobId`. — `src/zappi-match.ts`, `src/queue.ts`, [job contract](job-contract.md)
- **(asserted)** The Redis client uses `enableOfflineQueue: false`, so a down Redis fails fast instead of buffering inside ioredis. — `src/queue.ts`

## Ordering and retries inside the process

- **(asserted)** The DB match stage and the Redis queue stage both use `createRetryStage`: items run one by one, in order. If `run` throws, the item stays in memory and is retried every 1 s. If failures last `giveUpMs` (`DB_RETRY_MS` / `REDIS_RETRY_MS`), `onFatal` is called once. — `src/retry-stage.ts`
- Details of exits and restarts: [health and failures](health-and-failures.md).

## Linked

- [Job contract](job-contract.md)
- [Money safety](money-safety.md)
- [Feed type names](feed-type-names.md)
- [Health and failures](health-and-failures.md)
- [Overview](../overview.md)
