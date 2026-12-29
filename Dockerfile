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
# better-sqlite3 ships a prebuilt binary for glibc (node:22-slim); no build tools needed.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY src/ui ./src/ui

RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3100
VOLUME ["/app/data"]
CMD ["node", "dist/main.js"]
