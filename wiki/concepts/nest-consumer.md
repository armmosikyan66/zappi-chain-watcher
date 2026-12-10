---
title: Nest consumer (planned)
type: concept
about: the planned watcher-hints worker in zappi-nest
origin: inferred
derived_from:
  - src/jobs.ts
  - docs/railway-handoff.md
updated: 2026-12-11
tags: [concept, nest, planned, bullmq]
---

# Nest consumer (planned, not built)

> **Status: PLANNED, NOT BUILT.** Nothing described here exists in zappi-nest yet. It comes from the architect plan `/workspace/zappi-architect/nest-watcher-worker-plan.md` (box, 2026-12-10). Mosna is walking through it step by step with his coding agent.

## What it will be

- **(inferred)** One new BullMQ processor in zappi-nest on the queue `watcher-hints`. It reads a job `{ v: 1, hints }` ([job contract](job-contract.md)) and, for each hint, finds the Zappi owners (main wallet or active pot) from the hint pubkeys.
- **(inferred)** For each owner it calls the existing `SparkCaptureInbox.accept({ userId, projectId, potId?, transferId: hint.id, catchUp: true, watcher: true })`. The worker writes no row itself and sends no live events itself. Capture re-reads Spark and writes the one ledger row.
- **(inferred)** It takes only the **id and the pubkeys** from the hint. Hint status, type, amounts and addresses are never used for a decision.
- **(inferred)** Existing webhooks stay as they are. The worker meets them at the same inbox key `<userId>:<transferId>`, so one transfer gives one job and one row.

## Flag

- **(inferred)** `WATCHER_HINTS_ENABLED`. **Unset means OFF.** When off, the processor parks jobs (moves them to delayed) without using up attempts.

## Start order

1. **(inferred)** Turn the flag on in Nest **first**.
2. **(inferred)** Then start the watcher.
3. **(inferred)** To stop: stop the watcher first, then turn the flag off.

Why: while the flag is off and the watcher runs, jobs pile up in Redis.

## Alerts (planned)

- **(inferred)** `watcher-hints` waiting count above 1000.
- **(inferred)** Failed count above 0 for 10 minutes.

## Nest-side prep (planned PRs)

- **(inferred)** PR-1: ledger unique key `(transferId, type, userId)` so two Zappi receivers of one transfer both get a row.
- **(inferred)** PR-2: capture by id (`getTransfersByIds`) with ownership check and paging fallback, payload merge in `accept()`, delayed re-checks at 2, 5, 15, 40 s.
- **(inferred)** PR-3: the worker and the flag.

## Linked

- [Job contract](job-contract.md)
- [Money safety](money-safety.md)
- [Railway deploy handoff](../runbooks/railway-deploy.md)
- [Open items](open-items.md)
