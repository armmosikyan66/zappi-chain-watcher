# spark-address-watcher

Self-hosted transaction watcher for the **Spark** network (Lightspark's Bitcoin
payments layer) — your own "Alchemy Notify", but for Spark.

You give it Spark addresses, it:

1. **watches the Sparkscan live feed** (`updates.sparkscan.io` Centrifugo
   WebSocket) and stores every in-scope transaction touching a watched address,
   classified as **incoming / outgoing / internal**;
2. **backfills history** for each new address from the Sparkscan REST API;
3. **fires signed webhooks** on every new live event (timestamped HMAC-SHA256);
4. exposes a **REST API + mini dashboard** to manage addresses, the listen set,
   webhooks and browse transactions.

It is a standalone service: SQLite storage, no Redis, no Postgres, no BullMQ,
no external API key required (Sparkscan's public feed + free REST tier are
enough). Keep **one replica**.

## How it connects to Sparkscan

| Layer | Detail |
|---|---|
| Live feed | `wss://updates.sparkscan.io/connection/websocket` — Centrifugo protocol, subscription `/transaction/network/MAINNET` (network **uppercase**; lowercase subscribes but never publishes), no auth token. Client: official [`centrifuge`](https://www.npmjs.com/package/centrifuge) npm package. |
| Message shape | Publication `data` is a JSON **string**; fields: `id, network, type, status, amount_sats, token_amount, token_address, from_identifier/pubkey, to_identifier/pubkey, bitcoin_txid, is_private, updated_at, expired_time, processed_at`. |
| Tx types kept | Default listen set: `spark_to_spark`, plus `token_transfer` and `token_multi_transfer` only when `tokenAddress` is USDB (`USDB_TOKEN_IDENTIFIER`). Lightning, L1, mint, burn, create, other tokens, and unknown future types stay dropped until a listen row enables them. A token type with no `tokenAddress` does not mean any token. |
| REST backfill | `GET https://api.sparkscan.io/v1/address/{addr}/transactions?network=MAINNET&limit=&offset=` — free, no key, ~1000 req/day per Sparkscan ToS. Returns `direction`, `counterparty`, `valueUsd` and inline `tokenMetadata` (ticker/decimals). Backfill uses the same listen-set filter. REST rows that omit `status` or `direction` are skipped instead of stored as `confirmed`/`incoming`. REST rows (`source=rest`) do not fire webhooks. |
| Address quirk | The feed uses the legacy `sp1…` HRP; wallets/explorer use `spark1…`. Both bech32m encodings share the same data part, so every identifier/pubkey is normalized via `bech32m` before matching (also derives addresses from 33-byte pubkeys). Same approach as zappi-chain-watcher. |

## Pipeline

```
Sparkscan firehose ──> firehose.ts ──> feed-message.ts ──> listen set ──> matcher.ts ──> store.ts (SQLite)
                        (reconnect          (zod parse,      (enabled         (sp1/spark1      (dedupe by
                         + silence           clean)           types/tokens)    normalize,       id:status:address)
                         watchdog)                                             direction)          │
                                                                                                   ├─> outbox ──> webhooks.ts ──> your URLs
                                                                                                   │    (timestamped HMAC,
                                                                                                   │     401 retry, 400 drop)
                                                                                                   └─> API + mini UI
Backfill on first register: REST /v1/address/{addr}/transactions ──> listen set ──> store.ts (source='rest', silent)
```

## Quick start (local)

```bash
npm ci
cp .env.example .env.local      # set API_KEY to a long random string
npm run dev                     # tsx watch, uses .env.local
curl localhost:3100/healthz     # 503 until the first live feed message, then 200
```

Open `http://localhost:3100/` — enter the API key in the modal, then add
addresses and webhooks. The mini UI keeps the key in page memory only and
does not write it to `localStorage`. Refresh the page to enter it again.

Checks: `npm run typecheck`, `npm test`, `npm run build`.

## Quick start (Docker)

```bash
cp .env.example .env            # set API_KEY
docker compose up -d --build
docker compose logs -f
```

The SQLite file lives in `./data/` (bind-mounted volume). `/healthz` returns
503 until the first feed publication, then 200 — wired as the container
healthcheck. Run one replica.

On Railway, attach a Volume mounted at `/app/data`. Do not put a `VOLUME`
instruction in the Dockerfile: Railway rejects it. The image starts as root
so the entrypoint can chown that mount, then runs the watcher as `node`.

## Configuration

| Env | Default | Meaning |
|---|---|---|
| `SPARK_NETWORK` | `MAINNET` | `MAINNET` or `REGTEST` |
| `SPARKSCAN_WS_URL` | `wss://updates.sparkscan.io/connection/websocket` | Live feed endpoint |
| `SPARKSCAN_API_URL` | `https://api.sparkscan.io` | REST base for backfill |
| `USDB_TOKEN_IDENTIFIER` | mainnet USDB | Token id used to seed the default listen set on first boot |
| `API_KEY` | required | Secret for `X-API-Key` (or `Authorization: Bearer`) on `/api/*` |
| `PORT` | `3100` | HTTP port |
| `DB_PATH` | `./data/watcher.db` | SQLite file (WAL mode) |
| `BACKFILL_PAGE_SIZE` | `100` | REST page size |
| `BACKFILL_MAX_PAGES` | `2` | Max pages per address on first register (2 × 100 = 200 txs) |
| `BACKFILL_DELAY_MS` | `400` | Pause between REST pages (respect the free tier) |
| `SILENCE_MS` | `60000` | Force reconnect if the feed is silent this long |
| `WEBHOOK_TIMEOUT_MS` | `10000` | Per-attempt HTTP timeout |
| `WEBHOOK_ALLOW_LOCAL_HTTP` | unset | `1` = allow `http://` loopback webhook URLs for local dev |
| `WEBHOOK_URL_ALLOWLIST` | unset | Required when `NODE_ENV=production`. Comma-separated Nest webhook URLs (`ZAPPI_PUBLIC_GATEWAY_URL` + `/api/webhooks/watcher`) |
| `DEBUG` | unset | `1` = one console line per matched live transaction |

Live delivery retries through the SQLite outbox until a 2xx. There is no
`WEBHOOK_ATTEMPTS` cap; a leftover env value is ignored.

## API

All `/api/*` endpoints need `X-API-Key: <API_KEY>` (or `Authorization: Bearer`).
Repeated bad keys from the same client are rejected with `429` after a coarse
limit. `/healthz` stays unauthenticated.

| Method | Path | Body / query | Effect |
|---|---|---|---|
| `GET` | `/healthz` | – | Feed health (no auth) |
| `GET` | `/api/stats` | – | Counts + feed state |
| `POST` | `/api/addresses` | `{"address":"spark1…","label":"hot wallet"}` | First register watches and backfills. A second POST for the same canonical address (`sp1…` or `spark1…`) returns success and skips REST backfill |
| `GET` | `/api/addresses` | – | `{ "addresses": [ ... ] }`. Nest reads `addresses`. |
| `DELETE` | `/api/addresses/{address}` | – | Unwatch (`sp1…` or `spark1…`; rows cascade) |
| `GET` | `/api/listen` | – | `{ "listen": [ ... ] }`. Nest reads `listen`. |
| `PUT` | `/api/listen` | `{"listen":[{"type":"spark_to_spark"},{"type":"token_transfer","tokenAddress":"btkn1…"}]}` | Replace the enabled set. Nest sends `listen`. |
| `POST` | `/api/listen` | `{"type":"lightning_to_spark"}` or `{"type":"token_transfer","tokenAddress":"btkn1…"}` | Enable one type. Token types require `tokenAddress` |
| `DELETE` | `/api/listen` | `{"type":"lightning_to_spark"}` or type plus `tokenAddress` | Disable one type, or one type plus token |
| `GET` | `/api/transactions` | `?address=&direction=incoming\|outgoing\|internal&type=&limit=&offset=` | Stored txs (both sources) |
| `POST` | `/api/webhooks` | `{"url":"https://…","secret":"16+ chars"}` | Register a webhook. If the URL already exists, replace the stored HMAC secret (secret rotation). Secret is required and must be 16+ characters. URL policy is below. Response is `{ "id", "url", "createdAt" }` and does not include the secret |
| `GET` | `/api/webhooks` | – | `{ "webhooks": [ { "id", "url", "createdAt" } ], "data": [ ... ] }`. Nest does not read this list. The HMAC secret is stored for signing and is never returned |
| `DELETE` | `/api/webhooks/{id}` | – | Remove |
| `POST` | `/api/webhooks/{id}/test` | – | Fire a test payload. Same URL policy and redirect refusal as live delivery |

Listen-set writes reload the in-memory set immediately. Enabling or disabling a
type does not require a process restart.

`direction=internal` on a stored row or webhook means **one watched address
sent to itself**. When watched A pays watched B, the watcher stores and emits
A `outgoing` and B `incoming`.

### Webhook registration and URL policy

`POST /api/webhooks` stores the URL and HMAC secret. A second POST for the same
URL overwrites the secret when the new value is 16+ characters. Register and
list responses never include the secret.

Webhook URLs must be public `https`. The watcher rejects loopback, link-local,
RFC1918 private, unique-local, CGNAT `100.64.0.0/10`, and cloud metadata hosts,
including after DNS resolve. Set `WEBHOOK_ALLOW_LOCAL_HTTP=1` only for local
dev to allow `http://` loopback. When `WEBHOOK_URL_ALLOWLIST` is set, register
and delivery accept only those exact URLs. Production requires that allowlist
and pins it to the Nest webhook URL. Delivery and `POST /api/webhooks/{id}/test`
resolve the host again at send time, refuse a blocked address, connect to the
address that was just checked, keep the original host in TLS and `Host`, and
do not follow redirects. A 3xx is a failed delivery.

## Webhook payload

```json
{
  "v": 1,
  "kind": "transaction",
  "network": "MAINNET",
  "address": "spark1pgss9x7…",
  "direction": "incoming",
  "transaction": {
    "id": "cdaef94f-b370-54e2-a8a0-e8e344312913",
    "type": "spark_to_spark",
    "status": "sent",
    "amountSats": "53552",
    "tokenAddress": null,
    "tokenAmount": null,
    "from": "sp1pgss9yjrkk…",
    "to": "spark1pgss9x7…",
    "bitcoinTxid": null,
    "updatedAt": "2026-12-28T08:01:15.516473Z",
    "processedAt": "2026-12-28T08:01:16.140837Z"
  },
  "deliveredAt": "2026-12-28T08:01:16.2Z"
}
```

The body is a hint. Re-read Spark before crediting anything.

Headers: `X-Watcher-Event: transaction|test`, `X-Watcher-Network: MAINNET`,
`X-Watcher-Timestamp` (unix seconds), and
`X-Watcher-Signature: sha256=<HMAC_SHA256(secret, timestamp + '.' + rawBody)>`.
Reject a bad signature or a timestamp skew over 5 minutes. Each retry uses a
fresh timestamp. A local test receiver is included:

```bash
node scripts/webhook-receiver.mjs my-secret-16chars   # listens on :3999, verifies signatures
```

Notifications fire for **new** live events only (`id:status` per address), so
status transitions (`sent` → `confirmed`) notify again. REST backfill does not
notify historical rows. If REST already stored the same `(id, status, address)`
during first register, the later live sighting still enqueues that webhook
once. A live row marked `is_private` is stored and does not enqueue a webhook;
Nest catch-up remains the backstop.

## Delivery retries

Live deliveries go through a durable SQLite outbox. One row is written per new
live `(id, status, watched address)` per webhook. A worker POSTs pending rows:

- **2xx** marks the row delivered
- **401**, **503**, other 5xx, timeout, and network errors stay pending with backoff
- **401** retries for 24 hours from the outbox row's created time, then drops so a permanently wrong secret cannot pin the queue. Nest timestamp skew is a 401 and is retried the same way
- **400** drops and logs
- **3xx** is a failed delivery; redirects are not followed
- pending rows resume after watcher restart
- the webhook host is resolved again at send time; a blocked address drops the row
- delivery connects to the address accepted by that check, so a later lookup cannot change the peer
- production requires `WEBHOOK_URL_ALLOWLIST` pinned to the Nest webhook URL
- replacing a webhook secret (secret rotation) signs later deliveries with the new secret and moves that webhook's dropped `HTTP 401` rows back to pending

## Storage (SQLite)

| Table | Purpose |
|---|---|
| `watched` | addresses (canonical bech32m key + as-entered + display `spark1…` form, label) |
| `listen` | enabled event types and token addresses |
| `transactions` | one row per (`id`, `status`, watched address), `direction`, amounts, `source` = `live`/`rest`, `is_private` |
| `webhooks` / `deliveries` | registered URLs and HMAC secrets (kept in SQLite for signing; API list/register responses omit the secret) and delivery attempts log |
| `outbox` | durable webhook queue; pending rows survive restart |
| `tokens` | token metadata cache (ticker/decimals) from REST `tokenMetadata` |

## Operational notes

- **Feed silence**: Centrifuge reconnects by itself; if nothing arrives for
  `SILENCE_MS` the service forces disconnect+resubscribe. Missed messages
  during a disconnect are not replayed (Sparkscan `recoverable=false`).
- **Rate limits**: backfill uses the free REST tier (1,000 req/day). Re-register
  of an already watched address does not backfill. Live feed has no documented
  limit.
- **Scaling**: one firehose subscription per instance; keep **1 replica**.
  Hundreds of watched addresses are fine — matching is an in-memory map lookup
  per side. SQLite WAL lives at `DB_PATH`.
- **Privacy**: addresses and txs stay in your SQLite file; webhooks go only to
  URLs you register. Nothing is sent anywhere else. This service does not read
  a Zappi Postgres database.

## Relation to zappi-chain-watcher

This is the standalone watcher: same firehose client, same bech32m address
normalization and feed-type mapping. It stores per-address transactions,
filters by the listen set, backfills history, and delivers timestamped signed
webhooks. It does not match Zappi Postgres or publish BullMQ hints.
