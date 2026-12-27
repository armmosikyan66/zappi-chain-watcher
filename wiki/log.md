# Wiki log

Append-only. Latest entries at the bottom. Parse with `grep "^## \\[" wiki/log.md | tail -5`.

## [2026-12-11] docs | Create zappi-chain-watcher wiki

- source: repo files (`src/`, `test/`, `README.md`, `docs/railway-handoff.md`, `docs/readonly-db-user.sql`, `Dockerfile`, `docker-compose.yml`, `railway.toml`, `package.json`, `.env.example`, `scripts/`), plus architect notes `/workspace/zappi-architect/nest-watcher-worker-plan.md` and `nest-watcher-worker-research.md` (box) for the planned Nest side and the live-feed vs REST type names
- new: `AGENTS.md`, `wiki/index.md`, `wiki/log.md`, `wiki/overview.md`, `wiki/concepts/pipeline.md`, `wiki/concepts/job-contract.md`, `wiki/concepts/money-safety.md`, `wiki/concepts/feed-type-names.md`, `wiki/concepts/configuration.md`, `wiki/concepts/health-and-failures.md`, `wiki/concepts/nest-consumer.md`, `wiki/concepts/open-items.md`, `wiki/runbooks/local-run.md`, `wiki/runbooks/tests.md`, `wiki/runbooks/railway-deploy.md`
- touched: `README.md` (link to the wiki)
- notes: Same style as the zappi-nest wiki (frontmatter, relative markdown links, index, append-only log). This repo has no `raw/` folder, so `derived_from` lists repo paths. The Nest consumer is marked planned, not built. Open: local Postgres port 5435 (compose, `.env.local`) vs 5432 (README example, `.env.example`). Not committed.

## [2026-12-27] fix | Firehose silence reconnects instead of exiting

- pages: `wiki/index.md`, `wiki/concepts/health-and-failures.md`, `wiki/concepts/pipeline.md`, `wiki/concepts/configuration.md`, `wiki/runbooks/tests.md`
- notes: No Firehose message for `SILENCE_EXIT_MS` now logs a non-fatal line, reports to Sentry, forces a Centrifuge reconnect, and re-arms the silence watch. The process stays up. `/healthz` stays 503 while the feed is stale or disconnected. Redis and database fatals are unchanged.
