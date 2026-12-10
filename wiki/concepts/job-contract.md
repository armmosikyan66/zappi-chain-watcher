---
title: Job contract (watcher-hints)
type: concept
about: the BullMQ job the watcher puts in the queue watcher-hints, shared with Nest
origin: asserted
derived_from:
  - src/jobs.ts
  - src/queue.ts
  - src/batcher.ts
  - test/queue.test.ts
updated: 2026-12-11
tags: [concept, contract, bullmq, redis]
---

# Job contract (`watcher-hints`)

The shape of the data the watcher sends to Nest through Redis. `src/jobs.ts` says: "Job contract shared with Nest. Copy this file as-is into zappi-nest." The Nest side that reads it is [planned, not built](nest-consumer.md).

## Queue and job

| Item | Value | Source |
|---|---|---|
| Queue name | `watcher-hints` (`WATCHER_HINTS_QUEUE`) | `src/jobs.ts` |
| Job name | `hints` | `src/queue.ts` (`q.add('hints', job, HINT_JOB_OPTIONS)`) |
| Jobs per batch | one | `src/queue.ts` |
| `jobId` | **none** set, so BullMQ gives its own id and never dedupes jobs | `src/queue.ts` |
| Job options | `removeOnComplete: true`, `removeOnFail: { age: 86400 }`, `attempts: 5`, `backoff: { type: 'exponential', delay: 1000 }` | `src/jobs.ts` (`HINT_JOB_OPTIONS`) |

## Job data

Copied exactly from `src/jobs.ts`:

```ts
export const WATCHER_HINTS_QUEUE = 'watcher-hints';

export type WatcherHint = {
  id: string; // transfer id (UUID) or token tx hash
  type: 'spark_to_spark' | 'token_transfer' | 'token_multi_transfer';
  status: string; // as seen; Nest re-reads Spark for the truth
  fromPubkey: string | null;
  toPubkey: string | null;
  fromIdentifier: string | null; // sp1...
  toIdentifier: string | null; // sp1...
  tokenAddress: string | null;
};

export type WatcherHintsJob = { v: 1; hints: WatcherHint[] };

export const HINT_JOB_OPTIONS = {
  removeOnComplete: true,
  removeOnFail: { age: 86400 },
  attempts: 5,
  backoff: { type: 'exponential', delay: 1000 },
} as const;
```

Example (made up values):

```json
{
  "v": 1,
  "hints": [
    {
      "id": "0193...",
      "type": "spark_to_spark",
      "status": "confirmed",
      "fromPubkey": "02...",
      "toPubkey": "03...",
      "fromIdentifier": "sp1...",
      "toIdentifier": "sp1...",
      "tokenAddress": null
    }
  ]
}
```

## Rules for readers of the job

- **(asserted)** `v` is `1`. — `src/jobs.ts`, `test/queue.test.ts`
- **(asserted)** A hint has **no amount**. — `src/jobs.ts`
- **(asserted)** `status` is "as seen" on the feed. Nest re-reads Spark for the truth. — `src/jobs.ts` (comment)
- **(asserted)** The dedupe by `id:status` is only in the watcher's memory (last 10,000 keys). After a watcher restart, or after the key is forgotten, the same hint can be sent again. A consumer must handle repeats. — `src/batcher.ts`
- **(inferred)** Because no `jobId` is set, two identical batches are two jobs. The consumer must be safe to run twice on the same transfer.
- **(asserted)** `attempts: 5` is an option on the job for the **consumer** side (BullMQ retries a failed job). It is not a retry of the watcher sending the job. — `src/jobs.ts`

## Version changes later

- **(inferred)** Adding Lightning or L1 types later means widening `WatcherHint.type` and maybe adding `bitcoinTxid`. The architect research suggests `v: 2` or an optional field, with both sides changed together because the file is copied into zappi-nest. Not decided ([open items](open-items.md)).

## Linked

- [Pipeline](pipeline.md)
- [Money safety](money-safety.md)
- [Nest consumer (planned)](nest-consumer.md)
