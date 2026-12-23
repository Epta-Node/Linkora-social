# DM relay design

This document describes how `services/dm-relay` works: the WebSocket protocol,
how requests are authenticated, how messages are stored and fetched, how
retries are made idempotent, and how rate limits are applied. It describes the
production path, `src/server.ts` with `src/routes.ts`, which is the image the
Dockerfile runs.

For the cryptographic specification (key agreement, the conversation key, the
message envelope and receipts), see [`PROTOCOL.md`](./PROTOCOL.md). For the
multi-device model, see [`MULTI-DEVICE.md`](./MULTI-DEVICE.md). This document
covers the service itself.

---

## 1. Goals and non-goals

**Goals**

- Relay end-to-end encrypted direct messages between Stellar accounts.
- Deliver messages in real time to recipients who are online, over WebSocket.
- Buffer messages for offline recipients and deliver them on reconnect.
- Keep messages available for a bounded retention period so offline recipients
  can fetch them over HTTP.
- Make client retries safe, so a retried send never creates a duplicate.
- Authenticate every request and every WebSocket connection with the account's
  Stellar Ed25519 key.

**Non-goals**

- The server never decrypts. It stores and forwards opaque `ciphertext_b64`
  values.
- The server does not keep a permanent archive. Messages are deleted after the
  retention period.
- The offline buffer is not the system of record. It is capped, and clients can
  always catch up over HTTP.

**Trust model in one line.** The relay can see metadata (sender, recipient,
conversation ID, `message_index`, timestamp, ciphertext size, and when things
happen). It cannot see plaintext or session keys.

---

## 2. Components

| Module                          | Responsibility                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/server.ts`                 | HTTP and WebSocket server, graceful shutdown, mounts routes                              |
| `src/routes.ts`                 | REST routes, WebSocket frame handling                                                    |
| `src/ws-connection.ts`          | WebSocket challenge, verification, and binding to an inbox                               |
| `src/ws-registry.ts`            | Open sockets by address, frame sending                                                   |
| `src/ws-message-limits.ts`      | Per-connection token bucket and its live-reloaded limits                                 |
| `src/message-delivery.ts`       | Real-time push with retry/backoff, or buffering and ordered flush for offline recipients |
| `src/offline-queue.ts`          | Redis and in-memory offline buffers                                                      |
| `src/typing-session.ts`         | Typing indicator state per connection                                                    |
| `src/receipts.ts`               | Routes delivery and read receipts back to senders                                        |
| `src/delivery-retry.ts`         | Retry bounds for transient recipient push failures (#2083)                               |
| `src/routes/health.ts`          | `/health`, `/health/live`, `/health/ready`, `/health/startup`                            |
| `src/auth.ts`                   | Signature verification, replay cache, challenge helpers                                  |
| `src/middleware/auth.ts`        | Per-route auth: message signature, address ownership, conversation membership            |
| `src/middleware/idempotency.ts` | `X-Idempotency-Key` claim, replay, and conflict detection                                |
| `src/middleware/rateLimit.ts`   | Per-sender and per-conversation rate limiting                                            |
| `src/validation.ts`             | Zod schemas for bodies, queries, and cursors                                             |
| `src/database.ts`               | Storage: messages, idempotency keys, retention deletes                                   |
| `src/cleanup.ts`                | Daily cron that runs the retention deletes                                               |
| `src/typing-rate-limit.ts`      | Bounded throttle for typing notifications                                                |
| `src/ws-shutdown.ts`            | Closes live WebSocket connections during shutdown                                        |
| `src/migrate.ts`                | Applies `migrations/*.sql` in filename order                                             |

---

## 3. Authentication

Three kinds of signed payload are used. Each is an Ed25519 signature made with the
account's Stellar secret key and verified against the `G...` public key. In
every case the signature is over the SHA-256 digest of a text string, not the
raw string.

### 3.1 Message submission (`POST /api/messages`)

The signed string has this layout:

```text
v2:{recipient}:{message_index}:{timestamp}:{sha256_hex(ciphertext_b64)}
```

- `ciphertext_b64` is hashed as the UTF-8 bytes of the base64 string exactly as
  it appears on the wire, not the decoded bytes.
- The digest is `SHA-256(string)`. The signature is
  `Ed25519.sign(digest)`, encoded as 128 lowercase hex characters, and sent as
  the `signature` field of the body.
- The version prefix `v2` is part of the signed string. Bump it when the layout
  changes, so an old signature is rejected cleanly rather than reinterpreted.

The `ciphertext_b64` hash binds the signature to the payload. A relay operator or
a middlebox cannot swap the ciphertext on a captured request and keep the
original sender's signature.

### 3.2 Address ownership (REST reads)

```text
signed string = "{address}:{timestamp}"
signature     = Ed25519.sign(SHA-256(signed string)), hex
```

- REST reads send it in the header
  `Authorization: Stellar <address> <signature> <timestamp>`. The parser requires
  exactly four space-separated parts.

### 3.2.1 WebSocket challenge

```text
signed string = "ws_challenge:{address}:{uuid}:{timestamp}"
signature     = Ed25519.sign(SHA-256(signed string)), hex
```

The server generates the string and sends it after the client connects. The
client signs it exactly as received. Section 6.1 describes the exchange.

### 3.3 Freshness and replay

- **Clock skew.** `timestamp` must be within `MAX_TIMESTAMP_SKEW` seconds of the
  server's clock (default 300). Both directions are checked.
- **Replay cache.** Each accepted signature is recorded in an in-process map
  until its skew window passes. A second use of the same signature is rejected
  with `Replayed signature`. This applies to both message submission and
  address-ownership proofs.
- **WebSocket nonces** need no cache. A nonce belongs to one connection and the
  first answer spends it, valid or not, so it cannot be used again anywhere.
- **Limitation.** The replay cache is per process. With several replicas, a
  captured request can be replayed once against each replica within the skew
  window. A shared store (Redis) would close that gap. Until one is wired in,
  treat the replay guard as single-replica protection.

### 3.4 Authorization

- `POST /api/messages`: the body's `sender` is the key the signature is checked
  against. A body that names a `sender` who did not sign it fails verification
  with `401`.
- `GET /api/messages/:address`: the signed address must equal `:address`,
  otherwise `403`.
- `GET /api/messages/conversation/...`: the signed address must be a participant
  in the conversation, meaning it appears as `sender` or `recipient` in at least
  one stored message. A conversation ID alone grants nothing. Anyone can compute
  the ID from two addresses. Unknown conversations return `403`.

---

## 4. REST API

All REST routes are mounted under `/api`. Responses use the shared error
envelope from `@linkora/types`. Success bodies are JSON.

| Method | Path                                                | Auth              | Purpose                                 |
| ------ | --------------------------------------------------- | ----------------- | --------------------------------------- |
| `POST` | `/api/messages`                                     | Message signature | Submit one encrypted message            |
| `GET`  | `/api/messages/:address`                            | Address ownership | Inbox for the recipient                 |
| `GET`  | `/api/messages/conversation/:conversationId`        | Participant       | Messages in one conversation            |
| `GET`  | `/api/messages/conversation/:conversationId/search` | Participant       | Returns messages for client-side search |
| `GET`  | `/api/presence/settings/:address`                   | Address ownership | Read the presence opt-in flag           |
| `PUT`  | `/api/presence/settings/:address`                   | Address ownership | Set the presence opt-in flag            |

Health endpoints sit at the root, outside `/api`: `/health`, `/health/live`,
`/health/ready`, and `/health/startup`. The Dockerfile health check uses
`/health/ready`.

### 4.1 Send

`POST /api/messages`

Headers: `Content-Type: application/json`, `X-Idempotency-Key: <UUID>`.

Body:

```json
{
  "sender": "G...",
  "recipient": "G...",
  "ciphertext_b64": "base64 ChaCha20-Poly1305 output",
  "message_index": 42,
  "timestamp": 1729320000,
  "signature": "<128 hex chars>"
}
```

Validation:

- `sender` and `recipient` must be valid Stellar Ed25519 public keys.
- `ciphertext_b64` is non-empty base64, and its decoded size must be at most
  `MAX_MESSAGE_BYTES` (default 64 KiB).
- `message_index` is an integer from 0 to 2147483647.
- `timestamp` is a positive integer, in seconds.
- `signature` is 64 bytes of hex.

Responses:

| Status | Meaning                                                                                             |
| ------ | --------------------------------------------------------------------------------------------------- |
| `201`  | Stored. Body: `{ success, message_id, conversation_id, ack }`                                       |
| `400`  | Missing or invalid `X-Idempotency-Key`, or a body that fails validation                             |
| `401`  | Signature invalid, timestamp outside skew, or replayed signature                                    |
| `409`  | `message_index` already used for this pair, or the idempotency key was reused with a different body |
| `429`  | Rate limited (see section 7)                                                                        |
| `500`  | Unexpected failure, sanitized                                                                       |

`message_id` is the database ID of the row. `ack` is the same ACK frame the
sender receives over WebSocket, so HTTP-only clients get the same confirmation.

Side effects on `201`:

1. The message is stored (section 5).
2. The message is tracked so receipts can be routed back to the sender for up to
   24 hours (in memory).
3. An `ack` frame goes to the sender's open WebSocket connections, if any.
4. A `new_message` frame with the ciphertext goes to the recipient's open
   WebSocket connections. If there are none, the message is buffered (section
   5.5).

### 4.2 Inbox

`GET /api/messages/:address?limit=50&cursor=<token>`

- `limit` is 1 to 100, default 50.
- `cursor` is opaque. It encodes the `(created_at, id)` of the last row on the
  previous page, and the server rejects malformed cursors with `400`.
- Results are newest first, ordered by `(created_at DESC, id DESC)`.
- The response includes `next_cursor` when there are more rows.

The inbox lists rows where `recipient = :address`. Messages the account sent
are not included.

### 4.3 Conversation and search

`GET /api/messages/conversation/:conversationId` takes the same `limit` and
`cursor` parameters and returns messages where `conversation_id` matches,
newest first.

`GET /api/messages/conversation/:conversationId/search?q=...` is a metadata
stub. The server cannot decrypt or index content, so it returns a page of the
conversation's messages with the same envelope as the conversation route, plus
a `search` field that records the design decision. The client decrypts locally
and filters. `q` is 1 to 500 characters, `limit` defaults to 20.

### 4.4 Presence settings

`GET /api/presence/settings/:address` returns `{ address, share_presence }`,
where `share_presence` is `false` unless a settings row exists and is
explicitly `true` (#2081).

`PUT /api/presence/settings/:address` takes `{ "share_presence": true|false }`
and stores exactly that flag — the online/offline state itself is never
persisted. Both routes require address ownership, like the inbox route: a
signed caller asking for someone else's settings gets `403`.

The flag is honored at connect time. Changing it changes what the _next_
WebSocket session shares; the current one neither starts nor stops emitting
mid-session.

---

## 5. Storage and retrieval

### 5.1 Tables

The production code uses two tables. Both are created by the migrations in
`services/dm-relay/migrations/`, applied in filename order by `src/migrate.ts`.

**`dm_messages`** (`000_dm_messages.sql`)

| Column            | Type               | Notes                                |
| ----------------- | ------------------ | ------------------------------------ |
| `id`              | `UUID` primary key | `gen_random_uuid()`                  |
| `conversation_id` | `VARCHAR(64)`      | `sha256(sorted(A)+sorted(B))`, hex   |
| `sender`          | `VARCHAR(56)`      | Stellar `G...` address               |
| `recipient`       | `VARCHAR(56)`      |                                      |
| `ciphertext_b64`  | `TEXT`             | Opaque to the server                 |
| `message_index`   | `INTEGER`          | Client-chosen counter for the pair   |
| `timestamp`       | `BIGINT`           | Client-supplied, seconds             |
| `created_at`      | `TIMESTAMPTZ`      | Server time. Drives ordering and TTL |

Constraints and indexes:

- `UNIQUE (sender, recipient, message_index)`. A duplicate index for the same
  ordered pair is rejected and surfaces as `409`.
- Indexes on `(conversation_id, created_at DESC)`, `created_at`, and `timestamp`.

**`message_idempotency`** (`001_message_idempotency.sql`, then
`002_scope_idempotency_by_sender.sql`)

| Column                | Notes                                            |
| --------------------- | ------------------------------------------------ |
| `sender_address`      | Primary key part, from the verified signature    |
| `idempotency_key`     | Primary key part, the `X-Idempotency-Key` UUID   |
| `request_fingerprint` | SHA-256 of the canonical JSON request body       |
| `response_status`     | `0` while in progress, otherwise the HTTP status |
| `response_body`       | JSONB response to replay                         |
| `created_at`          | Drives retention                                 |

The primary key is `(sender_address, idempotency_key)`, so two senders who pick
the same key do not collide.

**`dm_presence_settings`** (`005_presence_settings.sql`)

| Column           | Notes                                                       |
| ---------------- | ----------------------------------------------------------- |
| `address`        | Primary key, Stellar `G...` address                         |
| `share_presence` | `BOOLEAN`, default `FALSE` — privacy is the default (#2081) |
| `updated_at`     | Last change of the flag                                     |

The row is absent until the owner sets the flag over
`PUT /api/presence/settings/:address`; absence reads as opted out. Only the
flag is stored — never the address's online/offline state.

**Legacy tables.** `001_messages.sql` creates `messages` and `idempotency_keys`,
and `index.ts` (a separate prototype entrypoint, described in section 9) uses
`messages`. Production code does not read or write them. Their presence is a
known source of confusion, and they should be dropped once nothing depends on
them.

### 5.2 Write path

`insertMessage` runs one `INSERT` into `dm_messages` and returns the generated
`id`. A unique violation on `(sender, recipient, message_index)` becomes
`Message with this index already exists...`, which maps to `409`.

The `conversation_id` is computed from the two addresses in sorted order, so
both directions of a conversation share one ID:

```text
conversation_id = hex(SHA-256(min(A, B) + max(A, B)))
```

### 5.3 Read path

- Inbox and conversation reads are keyset-paginated on `(created_at, id)`. The
  composite key avoids skipping rows that share a timestamp.
- Participant checks run a single-row `EXISTS`-style query on the conversation
  ID, limited to one result.

### 5.4 Retention

Retention is enforced by a daily cron job in `src/cleanup.ts`, scheduled for
`0 2 * * *` in UTC.

- **Messages.** Rows in `dm_messages` with `created_at` older than
  `MESSAGE_TTL_DAYS` (default `7`) are deleted. Deletes run in batches of 1000
  rows, oldest first, with a 25 ms pause between batches. Batching keeps each
  statement short, so live traffic is not stalled by one long lock.
- **Idempotency keys.** Rows in `message_idempotency` older than
  `IDEMPOTENCY_TTL_HOURS` (default `24`) are deleted with the same batching.

The retention guarantee is therefore "up to `MESSAGE_TTL_DAYS` days, then gone",
not "never persisted". The CHANGELOG's description of the relay as having "zero
message persistence" is out of date: ciphertext is stored for the TTL.

A second purge job exists in `src/jobs/purgeTtl.ts` and is started by the
prototype `src/index.ts`. It deletes from the legacy `messages` table, not
`dm_messages`, so it does not apply retention to production data.

### 5.5 Offline buffer

When the recipient has no open socket, the message is also buffered in Redis and
delivered, oldest first, when they next connect.

- **Transient failures retry first (#2083).** A recipient whose socket is open
  but fails the write — a send-after-close race, `EPIPE` mid-send, or a socket
  terminating between the liveness check and the write — is retried with
  exponential backoff: `DELIVERY_RETRY_BASE_BACKOFF_MS`, doubling, capped at
  `DELIVERY_RETRY_MAX_BACKOFF_MS`, for at most `DELIVERY_RETRY_MAX_ATTEMPTS`
  pushes. A push that exhausts that budget is buffered exactly like an offline
  recipient's, so a transient failure never drops or permanently aborts
  delivery. Retry-path logs carry the message id and the attempt count.
- **Cap.** Each conversation holds up to `OFFLINE_QUEUE_MAX_PER_CONVERSATION`
  messages (default `100`) per recipient. Beyond that the oldest is evicted and
  its sender gets a `message_dropped` frame if they are connected.
- **TTL.** A buffered message expires after its `ttl_seconds` when it has one, and
  after `MESSAGE_TTL_DAYS` at the latest. Redis expires the ciphertext itself, and
  a `ttl_seconds` of `0` is never buffered.
- **Order.** Delivery to one recipient is serialized, so a message sent during a
  flush cannot overtake the buffered ones. If the socket drops mid-flush, the
  unsent messages go back in their original position.
- **Not the only copy.** Every message is in `dm_messages` first. An evicted
  message, or one lost with Redis, is still available over REST until retention
  removes it. Clients should deduplicate by `id`.
- **Several devices.** The buffer is delivered once, to the sockets open at that
  moment. A device that connects later catches up over REST.
- **Without Redis** the buffer lives in process memory and is lost on restart.

---

## 6. WebSocket protocol

### 6.1 Connecting

```text
client → wss://<host>/ws?address=<G...>
server → { "type": "auth_challenge", "challenge": "...", "expires_in_ms": 10000 }
client → { "type": "auth_response", "signature": "<128 hex>" }
server → { "type": "auth_ok", "address": "G..." }
```

The signature covers the challenge as described in section 3.2.1. Until
`auth_ok`, the socket is not bound to the inbox and receives nothing else. Wait
for `auth_ok` before sending other frames.

The server closes the connection with code `1008` when a check fails, in this
order:

| Check                                             | Reason                                    |
| ------------------------------------------------- | ----------------------------------------- |
| Per-IP rate limit exceeded                        | `Rate limit exceeded`                     |
| `address` missing                                 | `Missing required query param: address`   |
| `address` is not a Stellar public key             | `Invalid address`                         |
| First frame is not a valid signed `auth_response` | `Authentication failed`                   |
| No answer within `WS_AUTH_TIMEOUT_MS`             | `Authentication timeout`                  |
| Per-address reconnect rate limit exceeded         | `Reconnect rate limit exceeded...`        |
| Already 5 open connections for this address       | `Maximum connections per address reached` |

The per-address limit is checked only after the signature, so nobody can use up
another account's reconnect budget. After `auth_ok` the socket is registered
under the address and any buffered messages follow. An address may hold up to 5
connections at once, counted per process.

The client IP is read from the first entry of `X-Forwarded-For` when present, so
the server must sit behind a proxy that overwrites that header.

### 6.2 Frame size

Frames larger than `MAX_MESSAGE_BYTES` are rejected with close code `1009`
(`Message too large`). The socket's `maxPayload` is set to the same limit.

### 6.3 Server to client

| `type`            | Sent to   | Payload                                                                             |
| ----------------- | --------- | ----------------------------------------------------------------------------------- |
| `new_message`     | Recipient | `{ id, sender, ciphertext_b64, message_index, timestamp }`                          |
| `ack`             | Sender    | `{ messageId }`. Sent right after the message is stored.                            |
| `delivered`       | Sender    | `{ messageId }`. Forwarded from the recipient.                                      |
| `read`            | Sender    | `{ messageId, readAt }`. Forwarded from the recipient.                              |
| `message_dropped` | Sender    | `{ messageId, recipient, conversation_id, reason }`. Evicted from the buffer (5.5). |
| `typing_start`    | Recipient | `{ sender }`                                                                        |
| `typing_stop`     | Recipient | `{ sender }`                                                                        |
| `typing_status`   | Recipient | `{ sender }`. Legacy, has no matching stop.                                         |
| `throttled`       | Client    | `{ retry_after_ms, limit: { rate_per_sec, burst } }`. See section 7.2.              |
| `presence`        | Peers     | `{ address, status: "online" \| "offline" }`. Only for opted-in addresses (#2081).  |

Only `new_message` is buffered for offline recipients. Every other frame goes
only to sockets that are open at that moment and is never replayed.

### 6.4 Client to server

| `type`          | Fields                              | Effect                                                  |
| --------------- | ----------------------------------- | ------------------------------------------------------- |
| `delivered`     | `messageId`                         | Forwarded to the original sender as a `delivered` frame |
| `read`          | `messageId`, optional `readAt` (ms) | Forwarded as `read`. `readAt` defaults to server time   |
| `typing_start`  | `recipient`, optional `sender`      | Shows the indicator to that peer                        |
| `typing_stop`   | `recipient`, optional `sender`      | Clears it                                               |
| `typing_status` | `recipient`, optional `sender`      | Legacy. Pushed to the recipient as `typing_status`      |

Rules:

- `delivered` and `read` need a non-empty string `messageId`. Otherwise the
  frame is dropped and a warning is logged.
- Receipts are routed by the in-memory `messageId → sender` map. A receipt for an
  unknown ID, or for a sender who is not connected, is dropped silently.
- Typing frames may include `sender`, but it must equal the authenticated
  address. A mismatch is dropped and logged as possible abuse. The recipient
  must be a valid Stellar address.
- A connection types to one peer at a time. Starting with another peer, going 6
  seconds without a new `typing_start`, or disconnecting sends `typing_stop` to
  the previous one. Clients should repeat `typing_start` every 3 to 5 seconds
  while the user types.
- `typing_start` and `typing_status` are throttled to one per `(sender, recipient)` pair every
  3 seconds. The throttle map is capped at 50,000 pairs.
- Frames that are not valid JSON are ignored without a response.

### 6.4.1 Presence (#2081)

`src/presence.ts` tracks connection liveness per address as a count of
authenticated sockets, so a transition fires when the first socket opens and
the last one closes — never per socket.

- **Opt-in.** The relay reads `dm_presence_settings` at connect time. No row,
  or a row with `share_presence = false`, means the session emits no presence
  frame at all. Opt-out is the default.
- **Peers only.** Transitions are pushed only to conversation peers — distinct
  addresses the user has exchanged messages with — and only to their open
  sockets. Strangers can never subscribe to an address's availability, and an
  offline peer learns nothing later: presence frames are never buffered.
- **Transitions.** An opted-in address emits `presence` with `online` when its
  first socket authenticates and `offline` when its last socket closes.
- **Restart.** Liveness state is in memory only. A relay restart begins from
  an empty map, so no stale online/offline entries survive it.

### 6.5 Closing

On shutdown the server sends close code `1001` to every client, then waits for
the WebSocket server to finish closing before exiting. See section 8.

---

## 7. Rate limiting

There are two layers. Both are keyed per sender or per IP, and both return
`429` with `Retry-After`.

### 7.1 Per-sender and per-conversation (message submission)

| Limit                              | Default     | Env var                                            |
| ---------------------------------- | ----------- | -------------------------------------------------- |
| Messages per sender                | 60 per 60 s | `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`           |
| Messages per `(sender, recipient)` | 20 per 60 s | `CONV_RATE_LIMIT_MAX`, `CONV_RATE_LIMIT_WINDOW_MS` |

The sender limit is checked first. A `429` from it returns code
`RATE_LIMIT_SENDER`. The conversation limit returns `RATE_LIMIT_CONVERSATION`.

The limiter runs after auth, so it keys on the verified sender. The defaults and
env vars above are the ones configured in the prototype `src/index.ts`. The
production routes do not use this limiter. They apply `rateLimitMiddleware`: 300
requests per minute per signed address (`RATE_LIMIT_AUTH_RPM`), or 100 per IP
(`RATE_LIMIT_ANON_RPM`).

### 7.2 WebSocket

- Per-IP and per-address reconnect limits (section 6.1), backed by the same
  store as the HTTP limiters.
- Per-connection token bucket: `WS_MESSAGE_RATE_PER_SEC` (default 20) sustained
  and `WS_MESSAGE_BURST` (default 120) at once. Excess frames are dropped, not
  queued. The client gets one `throttled` frame per throttled spell and the
  connection stays open. It covers frames sent over the socket; `POST
/api/messages` has its own limits.
- To change the bucket limits without a restart, set `WS_MESSAGE_LIMITS_FILE` to a
  JSON file such as `{"rate_per_sec": 20, "burst": 120}`. Edits reach open
  connections within about 2 seconds. An invalid file is logged and ignored.
- Typing throttle (section 6.4).

### 7.3 Shared store

`src/config.ts` requires `REDIS_URL` when `NODE_ENV=production`, unless
`ALLOW_IN_MEMORY_RATE_LIMIT` is set. Without a shared store, each replica counts
separately, so the effective limit is the configured limit times the number of
replicas. The check runs through `resolveRateLimitEnv` in `@linkora/types`.

The per-conversation limiter in `middleware/rateLimit.ts` is process local.

---

## 8. Shutdown and in-flight work

`SIGTERM` or `SIGINT` starts a graceful shutdown with these steps:

1. Stop accepting new HTTP connections.
2. Wait for in-flight real-time work counted by `InflightCounter` (typing
   notifications, message delivery, and offline buffering), up to `SHUTDOWN_DRAIN_TIMEOUT_MS` (default 30 s).
3. Send close code `1001` to every WebSocket client and wait for the server to
   close.
4. Stop the cleanup cron, close the rate limiters, close the database pool, and
   exit with code `0`.

A hard timer forces `exit(1)` after the drain timeout plus 5 seconds. Shutdown
is therefore bounded.

---

## 9. Current status of the implementation

This section records what does and does not work on `main` as of this writing.
Check it before you rely on the sections above.

**Two entrypoints.** `Dockerfile` runs `src/server.ts`. `package.json` `dev` and
`main` point at `src/index.ts`, a small prototype that writes to the legacy
`messages` table, applies its own rate limiter, and has no WebSocket server.
Keep the two separate. Production behavior is described by `server.ts` and
`routes.ts`.

---

## 10. Configuration

| Variable                                                                                               | Default                    | Purpose                                              |
| ------------------------------------------------------------------------------------------------------ | -------------------------- | ---------------------------------------------------- |
| `PORT`                                                                                                 | `3001`                     | HTTP and WebSocket port                              |
| `DATABASE_URL`                                                                                         | required                   | PostgreSQL connection string                         |
| `REDIS_URL`                                                                                            | unset                      | Rate limits, offline buffer. Required in production  |
| `WS_AUTH_TIMEOUT_MS`                                                                                   | `10000`                    | Time to answer the WebSocket challenge               |
| `WS_MESSAGE_RATE_PER_SEC`, `WS_MESSAGE_BURST`                                                          | `20`, `120`                | Per-connection WebSocket limit                       |
| `WS_MESSAGE_LIMITS_FILE`                                                                               | unset                      | JSON file overriding that limit, reloaded live       |
| `OFFLINE_QUEUE_MAX_PER_CONVERSATION`                                                                   | `100`                      | Offline buffer cap                                   |
| `DELIVERY_RETRY_MAX_ATTEMPTS`                                                                          | `5`                        | Push attempts per message (#2083)                    |
| `DELIVERY_RETRY_BASE_BACKOFF_MS`, `DELIVERY_RETRY_MAX_BACKOFF_MS`                                      | `250`, `8000`              | Backoff for retried message pushes (#2083)           |
| `ALLOW_IN_MEMORY_RATE_LIMIT`                                                                           | unset                      | Explicit opt-out for single-replica production       |
| `CORS_ORIGIN`                                                                                          | `http://localhost:3000`    | Comma-separated allowed origins                      |
| `MESSAGE_TTL_DAYS`                                                                                     | `7`                        | Retention for stored messages                        |
| `IDEMPOTENCY_TTL_HOURS`                                                                                | `24`                       | Retention for idempotency keys                       |
| `MAX_TIMESTAMP_SKEW`                                                                                   | `300`                      | Allowed clock skew for signatures, in seconds        |
| `MAX_MESSAGE_BYTES`                                                                                    | `65536`                    | Max decoded ciphertext size, and max WebSocket frame |
| `STELLAR_NETWORK`                                                                                      | `Testnet`                  | Network label used by the auth service               |
| `SHUTDOWN_DRAIN_TIMEOUT_MS`                                                                            | `30000`                    | Drain window before forced exit                      |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`                                                               | `60`, `60000`              | Per-sender limit (prototype and design)              |
| `CONV_RATE_LIMIT_MAX`, `CONV_RATE_LIMIT_WINDOW_MS`                                                     | `20`, `60000`              | Per-conversation limit (prototype and design)        |
| `DB_POOL_MAX`, `DB_POOL_IDLE_TIMEOUT_MS`, `DB_POOL_CONNECTION_TIMEOUT_MS`, `DB_POOL_STATS_INTERVAL_MS` | `20`, `30000`, `2000`, `0` | PostgreSQL pool tuning                               |

Source of truth: `services/dm-relay/src/config.ts` and `.env.example`.

---

## 11. Known limitations

- **Replay cache is per process** (section 3.3).
- **Real-time delivery is per process.** A recipient connected to another replica
  counts as offline here, so the message is buffered until they reconnect. A
  shared pub/sub channel would close that gap.
- **Metadata is visible to the relay**: who talks to whom, when, how often, and
  how large the messages are.
- **Idempotency caches error responses too.** The idempotency layer stores
  whatever response the handler produces. A `500` produced for a given key is
  replayed for later retries with that key, until the key expires. A request
  that crashes before it responds leaves its key in progress until the key
  expires, and retries get `409` in the meantime.
- **Legacy tables and prototype entrypoint** described in sections 5.1 and 9.
