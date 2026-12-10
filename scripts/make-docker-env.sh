#!/usr/bin/env bash
# Creates .env.docker from .env.local: only REDIS_URL and DATABASE_URL, with
# localhost / 127.0.0.1 replaced by host.docker.internal so the container can reach the Mac.
# Prints nothing sensitive. .env.docker is git-ignored and docker-ignored.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env.local ] || { echo ".env.local not found"; exit 1; }
umask 077
grep -E '^(REDIS_URL|DATABASE_URL)=' .env.local \
  | sed -E 's#(@|//)(localhost|127\.0\.0\.1)([:/])#\1host.docker.internal\3#g' > .env.docker
echo ".env.docker written ($(grep -c . .env.docker) lines)"
