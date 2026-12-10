---
title: Money safety
type: concept
about: why the watcher can never move or credit money
origin: asserted
derived_from:
  - README.md
  - docs/railway-handoff.md
  - docs/readonly-db-user.sql
  - src/db.ts
  - src/jobs.ts
  - src/filter.ts
updated: 2026-12-11
tags: [concept, money-safety, security]
---

# Money safety

The watcher is a **hint only**. It tells Nest "go look at this transfer". It never decides that money arrived.

## Rules

- **(asserted)** The watcher never writes to the database and never touches money. Nest reads the queue and re-reads Spark before writing anything. — `README.md`, `docs/railway-handoff.md`
- **(asserted)** The only SQL in the app is one SELECT (a UNION over two tables). The connection is opened read-only. — `src/db.ts`
- **(asserted)** The planned DB user can read only three columns and is read-only by default, with a 2 s statement timeout. — `docs/readonly-db-user.sql`
- **(asserted)** A hint carries no amount. — `src/jobs.ts`
- **(asserted)** A hint's `status` is "as seen"; Nest re-reads Spark for the truth. — `src/jobs.ts` (comment)

## Zappi hard rules that apply here

- No transaction row or balance change before the sender signs.
- Money is never credited on an unverified hint.
- On the Nest side, the single writer stays `SparkCaptureInbox.accept()`, which re-reads Spark. The planned worker only calls `accept()` ([Nest consumer](nest-consumer.md)).
- The existing webhooks stay as they are.

## What a wrong or fake hint can do

- **(inferred)** At worst it makes Nest do one extra Spark read. It cannot create a ledger row or a credit by itself, because Nest checks Spark and checks that the wallet is part of the transfer (ownership check in the Nest plan).

## Secrets

- Never print, log or commit a mnemonic, key, password, or a full `DATABASE_URL` / `REDIS_URL`. `.env.local` and `.env.docker` are git-ignored and docker-ignored. — `.gitignore`, `.dockerignore`

## Linked

- [Pipeline](pipeline.md)
- [Job contract](job-contract.md)
- [Nest consumer (planned)](nest-consumer.md)
