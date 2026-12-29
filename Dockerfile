# syntax=docker/dockerfile:1

# ---- build: install all deps and compile TypeScript ----
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- runtime: production deps only ----
FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# Railway mounts a volume at /app/data. Keep SQLite WAL on that volume.
ENV DB_PATH=/app/data/watcher.db
# Do not pass --ignore-scripts: better-sqlite3 downloads its native binary in
# the install script (prebuild-install). Without that file the process crashes
# on boot with "Could not locate the bindings file".
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY src/ui ./src/ui
COPY scripts/docker-entrypoint.mjs ./scripts/docker-entrypoint.mjs

# Stay root here. Railway volumes are mounted as root at start, which hides
# any build-time chown of /app/data. The entrypoint chowns the DB directory
# and then runs the watcher as the unprivileged node user.
# Do not add a VOLUME instruction: Railway rejects it and requires a Railway Volume.
RUN mkdir -p /app/data
EXPOSE 3100
ENTRYPOINT ["node", "scripts/docker-entrypoint.mjs"]
