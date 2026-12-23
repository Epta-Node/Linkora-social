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

| Variable | Required | Default | Description |
| -------- | -------- | ------- | ----------- |
| `DATABASE_URL` | ✅ | — | PostgreSQL connection string (shared with indexer) |
| `SOROBAN_RPC_URL` | ✅ | — | Soroban RPC endpoint |
| `CONTRACT_ID` | ✅ | — | Deployed Linkora contract address |
| `NETWORK_PASSPHRASE` | ✅ | Testnet | Stellar network passphrase |
| `SECRETS` | ✅ | — | Key loader URI (`env:VAR` or `file:///path`) |
| `ORACLE_API_TOKENS` | ✅ | — | Bearer tokens for oracle read endpoints |
| `REDIS_URL` | prod only | — | Redis for shared rate-limit store |
| `ADMIN_SECRET` | optional | — | Bearer token for `POST /admin/rotate-key` |
| `PORT` | optional | `4000` | HTTP listen port |
| `WINDOW_LEDGERS` | optional | `1000` | Ledgers per analytics computation window |
| `DAILY_STATS_CRON` | optional | `0 0 * * *` | Cron schedule for daily creator stats |

See [`.env.example`](./.env.example) for the full list including rate-limit
tuning, attestation cache sizing, and connection pool options.

---

## Related services

- **[services/indexer](../indexer)** — must be running and synced; populates the
  database the oracle reads from.
- **[packages/contracts](../../packages/contracts)** — the Soroban contract that
  receives on-chain attestations.
- **[packages/sdk](../../packages/sdk)** — typed client for interacting with the
  oracle's read API from application code.
