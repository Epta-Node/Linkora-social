# analytics-oracle

The Linkora analytics oracle signs creator analytics reports with Ed25519 and
submits attestations on-chain via Soroban. It reads aggregated creator data from
the shared PostgreSQL database populated by the [indexer](../indexer), computes
per-creator statistics on a configurable schedule, and writes signed attestations
to the smart contract.

---

## Quick Start

### Prerequisites

| Requirement | Minimum version | Notes |
| ----------- | --------------- | ----- |
| Node.js | 18 LTS | 20 LTS recommended |
| pnpm | 9+ | `npm i -g pnpm` |
| PostgreSQL | 14+ | shared with the indexer |
| Redis | 6+ | required in production; optional in single-replica local dev |
| Soroban RPC endpoint | — | testnet: `https://soroban-testnet.stellar.org` |
| **Indexer running** | — | the oracle reads from the indexer's PostgreSQL database; start it first |

> **Indexer dependency.** The oracle queries the same PostgreSQL instance the
> indexer writes to. Apply the indexer's migrations and confirm the indexer is
> running and in sync before starting the oracle, otherwise analytics windows
> will compute over empty or partial data.

---

### 1. Install dependencies

From the repo root (recommended — resolves workspace packages):

```bash
pnpm install
```

Or from the service directory:

```bash
cd services/analytics-oracle
pnpm install
```

---

### 2. Configure environment

```bash
cd services/analytics-oracle
cp .env.example .env
```

Open `.env` and fill in the required values:

```bash
# PostgreSQL — must point at the same database the indexer uses
DATABASE_URL=postgres://postgres:postgres@localhost:5432/linkora

# Soroban RPC and contract
SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
CONTRACT_ID=<your deployed contract ID>
NETWORK_PASSPHRASE=Test SDF Network ; September 2015

# Ed25519 signing key — for local development only, use the env-var loader:
SECRETS=env:ORACLE_PRIVATE_KEY_HEX
ORACLE_PRIVATE_KEY_HEX=$(node -e "require('crypto').randomBytes(32).toString('hex')" --print)

# Read API bearer token — protects /attestations, /analytics/*, /metrics/cache
ORACLE_API_TOKENS=$(node --print "require('crypto').randomBytes(32).toString('base64url')")

# Admin secret — protects POST /admin/rotate-key; leave empty to disable
ADMIN_SECRET=

# Redis — required when NODE_ENV=production; can be omitted for single-replica local dev
REDIS_URL=redis://localhost:6379

# HTTP port (default 4000)
PORT=4000
```

> **Security.** In production, never pass the signing key as an environment
> variable. Write it to a Docker/Kubernetes secret volume and set
> `SECRETS=file:///run/secrets/oracle-key.hex` instead.

---

### 3. Run locally

**Development** (TypeScript source, hot-reloadable):

```bash
cd services/analytics-oracle
pnpm dev
```

The service starts on `http://localhost:4000` by default.

**Production build:**

```bash
pnpm build      # compiles TypeScript to dist/
node dist/index.js
```

---

### 4. Verify the service is healthy

```bash
# Liveness — always 200 while the process is running
curl http://localhost:4000/health/live

# Readiness — 200 when PostgreSQL and the Soroban RPC are reachable
curl http://localhost:4000/health/ready

# Startup — 200 once the first analytics window has completed
curl http://localhost:4000/health/startup

# Aggregate status (includes DB latency, rate-limiter store, pool metrics)
curl http://localhost:4000/health
```

A ready service returns `{"status":"ready", ...}` from `/health/ready`.

---

### 5. Run the test suite

```bash
cd services/analytics-oracle
pnpm test
```

Tests use Jest and do not require a live database or Soroban RPC; all external
calls are mocked.

---

## Docker

```bash
# Build the image
docker build -t linkora-analytics-oracle .

# Run with environment variables
docker run --rm \
  -e DATABASE_URL=postgres://postgres:postgres@host.docker.internal:5432/linkora \
  -e SOROBAN_RPC_URL=https://soroban-testnet.stellar.org \
  -e CONTRACT_ID=<contract-id> \
  -e NETWORK_PASSPHRASE="Test SDF Network ; September 2015" \
  -e SECRETS=env:ORACLE_PRIVATE_KEY_HEX \
  -e ORACLE_PRIVATE_KEY_HEX=<hex-key> \
  -e ORACLE_API_TOKENS=<token> \
  -e REDIS_URL=redis://host.docker.internal:6379 \
  -p 4000:4000 \
  linkora-analytics-oracle
```

---

## Key environment variables

The defaults and constraints below follow the service configuration code.
`—` means unset; variables marked required must be set before startup.

| Variable | Purpose | Default | Constraints |
| -------- | ------- | ------- | ----------- |
| `DATABASE_URL` | PostgreSQL database shared with the indexer | — (required) | Must be a connection string accepted by `pg` and point to the indexer database. |
| `SOROBAN_RPC_URL` | Soroban RPC endpoint | — (required) | Must identify a reachable Soroban RPC endpoint. |
| `CONTRACT_ID` | Deployed Linkora contract address | — (required) | Must identify the contract deployed on the configured network. |
| `NETWORK_PASSPHRASE` | Stellar signing and transaction network | `Test SDF Network ; September 2015` | Use the passphrase for the same network as the RPC endpoint and contract. |
| `SECRETS` | Selects the signing-key source | `env:ORACLE_PRIVATE_KEY_HEX` | Use `file:///absolute/path` for a mounted secret or `env:NAME` (or a bare environment-variable name) for local development. Prefer a secret file in production. |
| `ORACLE_PRIVATE_KEY_HEX` | Signing key used when `SECRETS` selects the environment backend | — | Must contain a 32-byte hex seed. Environment-backed keys are intended for local development only. |
| `ORACLE_NAME` | Oracle identity included with attestations | `default` | Free-form name identifying this oracle. |
| `WINDOW_LEDGERS` | Ledger range used for analytics polling | `1000` | Parsed as a `BigInt`; use a positive integer ledger count. |
| `PORT` | HTTP listen port | `4000` | Parsed as an integer; use a valid TCP port (1–65535). |
| `SHUTDOWN_DRAIN_TIMEOUT_MS` | Maximum graceful-shutdown drain time | `30000` | Integer milliseconds. |
| `NODE_ENV` | Selects production, test, or development behavior | Unset | Set to `production` in production; that mode requires `REDIS_URL` unless the in-memory rate-limit opt-out is explicit. |
| `LOG_LEVEL` | Pino logging threshold | `info` | Use a Pino level such as `fatal`, `error`, `warn`, `info`, `debug`, `trace`, or `silent`. |
| `TRUSTED_PROXIES` | Proxies trusted when resolving client IPs | `127.0.0.1/32,127.0.0.1,::1/128,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16` | Comma-separated IP addresses or CIDRs. Setting this replaces the built-in list. |
| `ORACLE_API_TOKENS` | Active bearer tokens for protected read endpoints | — (no tokens) | Comma- or newline-separated tokens; optionally append `@<ISO-8601 expiry>` to an entry. With no valid token configured, protected requests fail closed. |
| `ORACLE_API_TOKEN` | Primary bearer token during rotation | Unset | Optional single token; supports the same optional `@<ISO-8601 expiry>` suffix. |
| `ORACLE_API_PREVIOUS_TOKEN` | Previous bearer token during rotation overlap | Unset | Optional single token; supports the same optional `@<ISO-8601 expiry>` suffix. |
| `ORACLE_API_TOKENS_FILE` | Mounted file containing read API bearer tokens | Unset | Optional file path; entries may be comma- or newline-separated and are reloaded when the file changes. |
| `ADMIN_SECRET` | Bearer secret for `POST /admin/rotate-key` | Unset (empty disables admin routes) | Use a high-entropy secret; an empty value disables admin routes. |
| `REDIS_URL` | Shared rate-limit store | Unset | Required when `NODE_ENV=production`, unless `ALLOW_IN_MEMORY_RATE_LIMIT` explicitly permits a single-replica in-memory store. |
| `ALLOW_IN_MEMORY_RATE_LIMIT` | Explicitly permits per-process rate limiting | `false` | `1`, `true`, or `yes` (case-insensitive) enables it. Only use for a deliberately single-replica production deployment. |
| `ORACLE_RATE_LIMIT_WINDOW_MS` | Per-IP rate-limit window | `60000` | Integer milliseconds; use a positive value. |
| `ORACLE_RATE_LIMIT_MAX_REQUESTS` | Maximum requests per IP per window | `10` | Integer request count; use a positive value. |
| `ORACLE_RATE_LIMIT_BYPASS_IPS` | IPs exempt from rate limiting | Empty list | Comma-separated IP addresses; whitespace and empty entries are ignored. |
| `ORACLE_RATE_LIMIT_MAX_ENTRIES` | Maximum tracked keys in the in-memory rate limiter | `100000` | Use a positive integer; excess keys are evicted by LRU. |
| `ORACLE_RATE_LIMIT_CLEANUP_INTERVAL_MS` | In-memory rate-limit stale-entry sweep interval | `300000` | Integer milliseconds; `0` disables periodic cleanup. |
| `ATTESTATION_CACHE_MAX_SIZE` | Maximum cached signed attestations | `10000` | Integer; must be at least `1`. |
| `ATTESTATION_CACHE_TTL_MS` | Attestation cache time-to-live | `3600000` | Integer milliseconds; must be non-negative. `0` disables TTL expiry. |
| `ATTESTATION_CACHE_STATS_INTERVAL_MS` | Cache hit/miss and eviction logging interval | `300000` | Integer milliseconds; `0` disables periodic stats logging. |
| `DB_POOL_MAX` | Maximum PostgreSQL pool connections | `20` | Integer accepted by `pg.Pool`; use a positive value. |
| `DB_POOL_IDLE_TIMEOUT_MS` | Idle connection lifetime | `10000` | Integer milliseconds passed to `pg.Pool`; `0` disables idle timeout. |
| `DB_POOL_CONNECTION_TIMEOUT_MS` | Maximum wait for a PostgreSQL connection | `5000` | Integer milliseconds passed to `pg.Pool`; `0` disables the timeout. |
| `DB_POOL_STATS_INTERVAL_MS` | PostgreSQL pool utilization logging interval | `0` | Integer milliseconds; `0` disables periodic pool stats. |
| `DAILY_STATS_CRON` | Daily creator-stats schedule | `0 0 * * *` | Must be a valid cron expression or the literal `off` to disable the job. |
| `DAILY_STATS_INTERVAL_MS` | Width of each daily stats aggregation window | `86400000` | Positive finite integer milliseconds. |
| `ORACLE_MAX_CATCHUP_RUNS` | Maximum missed daily runs recovered at startup | `7` | Non-negative integer; older missed runs are skipped with a warning. |
| `AGGREGATION_WINDOWS` | Earnings breakdown windows, in ascending order | `24h,7d,30d` | Comma-separated unique `<count><m, h, or d>` values; each must be 1 minute–10 years and the list must be non-empty and ascending. |
| `AGGREGATION_SERIES_WINDOW` | Horizon of the by-day earnings series | `30d` | One `<count><m, h, or d>` window (1 minute–10 years); must cover the largest `AGGREGATION_WINDOWS` entry. |
| `AGGREGATION_CONTRACT_WINDOW` | Window posted to the on-chain aggregate slot | `24h` | One valid aggregation window; it must also appear in `AGGREGATION_WINDOWS`. |
| `LEADERBOARD_PERIODS` | Calendar leaderboard periods served | `weekly,monthly` | Comma-separated, unique, non-empty list containing only `weekly` and/or `monthly`. |
| `TEST_DATABASE_URL` | External PostgreSQL used by the oracle test database helper | Unset | Test-only connection string; tests create an isolated schema. If unset, the helper requires local `initdb` and `pg_ctl` binaries. |

See [`.env.example`](./.env.example) for a commented local-development
configuration and secret-handling guidance.

---

## Related services

- **[services/indexer](../indexer)** — must be running and synced; populates the
  database the oracle reads from.
- **[packages/contracts](../../packages/contracts)** — the Soroban contract that
  receives on-chain attestations.
- **[packages/sdk](../../packages/sdk)** — typed client for interacting with the
  oracle's read API from application code.
