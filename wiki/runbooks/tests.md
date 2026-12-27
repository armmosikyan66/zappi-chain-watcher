---
title: Tests
type: runbook
about: the jest test suite of the watcher and what each file covers
origin: asserted
derived_from:
  - package.json
  - jest.config.js
  - test/filter.test.ts
  - test/batcher.test.ts
  - test/zappi-match.test.ts
  - test/address.test.ts
  - test/queue.test.ts
  - test/silence.test.ts
  - test/config.test.ts
  - test/health.test.ts
updated: 2026-12-27
tags: [runbook, tests, jest]
---

# Tests

```bash
npm test
```

- **(asserted)** Jest with ts-jest ESM preset, Node environment, tests in `test/`. — `jest.config.js`, `package.json`
- **(asserted)** Tests use no real Redis, Postgres or firehose. DB and Redis calls are faked; timers are fake timers. — `test/zappi-match.test.ts`, `test/queue.test.ts`

| File | Covers |
|---|---|
| `test/filter.test.ts` | `spark_to_spark` passes; USDB `token_transfer` / `token_multi_transfer` pass; other tokens, Lightning, Bitcoin, mint, burn, create and garbage are dropped; `Unknown` / `Bitcoin` / empty become `null` |
| `test/batcher.test.ts` | same `id:status` skipped; status change passes; flush at 1 s; flush at 100; no empty flush; `flush()` on shutdown |
| `test/zappi-match.test.ts` | sender or receiver Zappi keeps the hint, one query per batch; pubkey fallback; no address dropped; both `spark1` and `sp1` asked; DB down holds batches in order; give up after `dbRetryMs` |
| `test/address.test.ts` | `sp1` / `spark1` / pubkey → both forms; REGTEST prefixes; other-network identifier rejected; invalid input → `[]` |
| `test/queue.test.ts` | Redis down holds batches in order; give up after `redisRetryMs`; job data is `{ v: 1, hints }` |
| `test/silence.test.ts` | silence fires after the limit; a message resets the clock; it does not fire again until re-armed; after re-arm a later gap fires again; `stop()` prevents it |
| `test/config.test.ts` | defaults; string numbers; REGTEST; empty `SENTRY_DSN` = off; missing or bad values fail with a clear message |
| `test/health.test.ts` | healthy only when connected and a recent message; 200 / 503 on `/healthz`; 404 elsewhere |

## Linked

- [Run locally](local-run.md)
- [Pipeline](../concepts/pipeline.md)
