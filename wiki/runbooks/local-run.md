---
title: Run locally
type: runbook
about: running the watcher on the Mac without Docker and with Docker compose
origin: asserted
derived_from:
  - README.md
  - package.json
  - docker-compose.yml
  - scripts/make-docker-env.sh
  - scripts/peek-hints.ts
  - scripts/seed-local-db.ts
  - docs/readonly-db-user.sql
updated: 2026-12-11
tags: [runbook, local, docker]
---

# Run locally

Needs Node 22 (`.nvmrc` says 22, `engines` says `>=22`), a local Redis (port 6380) and a local Postgres with the two tables. Read-only DB user: `docs/readonly-db-user.sql`.

## Without Docker

```bash
npm ci
npm run dev          # tsx watch --env-file=.env.local src/main.ts
curl localhost:3100/healthz
npm run peek         # shows jobs in watcher-hints, does not remove them
```

- **(asserted)** `DEBUG=1 npm run dev` prints one line per in-scope transfer and `matched X/Y` per batch. — `README.md`, `src/main.ts`

## With Docker compose

Docker Desktop must be running.

```bash
npm run watch:up     # npm run docker:env && docker compose up -d --build
npm run watch:logs   # docker compose logs -f
curl localhost:3100/healthz
npm run watch:down   # docker compose down
```

- **(asserted)** Redis (6380) and Postgres (5435) run on the Mac host. The container reaches them through `host.docker.internal` (`extra_hosts: host.docker.internal:host-gateway`). — `docker-compose.yml`
- **(asserted)** `npm run docker:env` writes `.env.docker` with only `REDIS_URL` and `DATABASE_URL` from `.env.local`, rewritten to `host.docker.internal`. It prints only the line count. — `scripts/make-docker-env.sh`
- **(asserted)** Compose loads `.env.local` then `.env.docker`, publishes `3100:3100`, `restart: unless-stopped`. — `docker-compose.yml`
- **(asserted)** Plain `docker run` example is in `README.md`. Inside a container `localhost` is the container, so use `host.docker.internal`.

> Open inconsistency: compose comment and local `.env.local` use Postgres **5435**; the README Docker example and `.env.example` show **5432**. See [configuration](../concepts/configuration.md#known-inconsistency-open).

## Helper scripts

| Script | What | Source |
|---|---|---|
| `npm run peek` | Job counts for `watcher-hints` and the last 5 hints, with shortened ids and addresses. Reads only. | `scripts/peek-hints.ts` |
| `scripts/seed-local-db.ts` | Prints INSERT statements for a local test DB (one wallet link, one active pot, one archived pot). Run by hand. | `scripts/seed-local-db.ts` |

## Checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

See [tests](tests.md).

## Linked

- [Configuration](../concepts/configuration.md)
- [Tests](tests.md)
- [Railway deploy handoff](railway-deploy.md)
