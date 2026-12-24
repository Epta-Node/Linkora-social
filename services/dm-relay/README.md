# Linkora DM relay

Transport-only relay for Linkora direct messages. It stores and forwards
end-to-end encrypted messages between Stellar accounts.

## Role in the system

The DM relay carries end-to-end encrypted direct messages between Stellar
accounts. Clients encrypt each message before sending it to
`POST /api/messages`; the relay stores only the opaque `ciphertext_b64` value
in PostgreSQL and pushes it to the recipient over the `/ws` WebSocket if that
recipient is online. If the recipient is offline, the relay buffers the
message and flushes it on the next authenticated connection, and the client can
also catch up over HTTP. The relay authenticates every request and every
socket with the account's Ed25519 Stellar key, applies sender and conversation
rate limits, and deletes messages after a bounded retention period. It never
has the plaintext content or the session keys.

For the protocol and design, see
[`docs/dm-relay/DM_RELAY_DESIGN.md`](../../docs/dm-relay/DM_RELAY_DESIGN.md)
and [`docs/dm-relay/PROTOCOL.md`](../../docs/dm-relay/PROTOCOL.md).

## Prerequisites

- Node.js 20 (see `.node-version`).
- pnpm 9 (see `packageManager` in the root `package.json`).
- PostgreSQL 16. The Docker Compose file in the repository root starts one.
- Redis 7 (optional locally, required in production).

## 1. Install

From the repository root:

```bash
git clone https://github.com/Epta-Node/Linkora-social.git
cd Linkora-social
pnpm install --frozen-lockfile
```

## 2. Configure

The service reads its settings from a local `.env` file:

```bash
cd services/dm-relay
cp .env.example .env
```

`DATABASE_URL` is required and has no default. The other values in
`.env.example` have working defaults, so you can start without changes for
local development.

Start PostgreSQL and create the relay database named in `.env.example`:

```bash
# From the repository root.
docker compose up -d postgres
docker compose exec postgres createdb -U linkora linkora_dm
```

Then apply the SQL migrations from `migrations/`:

```bash
# From services/dm-relay.
pnpm exec tsx src/migrate.ts
```

The runner records applied files in `schema_migrations`, so it is safe to run
again. To undo the last migration, run:

```bash
pnpm exec tsx src/migrate.ts rollback
```

## 3. Run

Start the service:

```bash
# From services/dm-relay.
pnpm exec tsx src/server.ts
```

The server mounts the HTTP API under `/api` and the WebSocket endpoint at
`/ws`. It listens on `PORT`, which is 3001 by default; the sample `.env` sets
it to 4000. Check that it is ready:

```bash
curl http://localhost:4000/health/ready
```

You can also build and run the Docker image. The Dockerfile runs
`src/server.ts`, exposes port 3001, and uses `/health/ready` as its health
check.

### Optional: Redis

With `REDIS_URL` unset, rate-limit counters and the offline message queue stay
in process memory. That is fine for one local instance. To use Redis:

```bash
# From the repository root.
docker compose up -d redis
```

Then set `REDIS_URL=redis://localhost:6379` in `services/dm-relay/.env` and
restart the service. Production requires `REDIS_URL` when more than one
replica runs, because each replica otherwise keeps its own counters. A
single-replica production deployment can opt out with
`ALLOW_IN_MEMORY_RATE_LIMIT=true`.

## Development notes

- `pnpm dev` starts `src/index.ts`, a minimal HTTP-only server. It does not
  include authentication, WebSockets, or migrations. Use
  `pnpm exec tsx src/server.ts` for the full service.
- `pnpm test` runs the Jest suite.
- `pnpm lint` runs ESLint.

## Further reading

- [`docs/dm-relay/DM_RELAY_DESIGN.md`](../../docs/dm-relay/DM_RELAY_DESIGN.md) —
  routes, authentication, storage, and rate limits.
- [`docs/dm-relay/PROTOCOL.md`](../../docs/dm-relay/PROTOCOL.md) — encryption
  and message envelope.
- [`docs/dm-relay/MULTI-DEVICE.md`](../../docs/dm-relay/MULTI-DEVICE.md) —
  multi-device model.
- [`docs/dm-relay/TRACING.md`](../../docs/dm-relay/TRACING.md) —
  request and WebSocket correlation tracing guide.
