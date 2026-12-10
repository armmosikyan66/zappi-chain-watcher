# zappi-chain-watcher — agent guide and wiki schema

A small Node.js service that listens to the Sparkscan live feed and puts "go look" hints for Zappi wallets and active pots into the Redis BullMQ queue `watcher-hints`. It is a hint only: it never writes to the database and never touches money.

## Read first (every task)

1. This file.
2. [`wiki/index.md`](wiki/index.md). Open only the pages you need.
3. The last log entries: `grep "^## \\[" wiki/log.md | tail -5`

Project truth is the wiki plus the code. If they disagree, stop and flag it with the page and line. Do not silently pick a side.

## Layers

| Layer | Path | Rule |
|---|---|---|
| Sources | `src/`, `test/`, `docs/`, `README.md`, Docker and Railway files | The code is the source of truth for behaviour. |
| Wiki | `wiki/` | Agent-written. `index.md` is the catalog, `log.md` is append-only. |
| Schema | `AGENTS.md` (this file) | Same style as the zappi-nest wiki. |

```
wiki/
  index.md        catalog — read first
  log.md          append-only timeline
  overview.md     what the watcher is
  concepts/       pipeline, job contract, money safety, type names, config, health, Nest consumer, open items
  runbooks/       run locally, tests, Railway deploy handoff
```

## Page conventions

- Markdown only. YAML frontmatter: `title`, `type` (`overview` | `concept` | `runbook`), `about`, `origin` (`asserted` | `inferred`), `derived_from`, `updated` (YYYY-MM-DD), `tags`.
- Filenames: lowercase kebab-case, unique across `wiki/`.
- Cross-links: relative markdown links, e.g. `[Pipeline](wiki/concepts/pipeline.md)`.
- `derived_from` lists the repo files a page is based on (this repo has no `raw/` folder).
- Mark each claim **(asserted)** (read from the code or a repo doc) or **(inferred)** (synthesis or from architect notes).
- Contradictions stay open. Record them; do not pick a winner.
- Do not invent facts.

## After a change

- If behaviour, the job contract, env vars, health, Docker or Railway setup changed, update the matching wiki page in the same change.
- Update `wiki/index.md` (one-line `last_change`).
- Append to `wiki/log.md` at the bottom: `## [YYYY-MM-DD] <kind> | Title` with `- pages:` and `- notes:`.

## Hard rules

- The watcher is a hint only. Never add a database write, a ledger row or a balance change here.
- The DB connection stays read-only, with the read-only user.
- Never print, log or commit a mnemonic, key, password, or a full `DATABASE_URL` / `REDIS_URL`. `.env.local` and `.env.docker` are git-ignored.
- No deploy, Railway setting, env or database change without Mosna's own words.
