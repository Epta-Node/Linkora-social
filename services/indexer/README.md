# Linkora Indexer

Off-chain indexer service for Linkora contract events. It ingests Soroban events into PostgreSQL and exposes a read API for profiles, posts, feeds, search, pools, notifications, and health/metrics.

For full request/response details, see [`docs/indexer/API_REFERENCE.md`](../../docs/indexer/API_REFERENCE.md) and the OpenAPI contract at [`docs/api/indexer.openapi.yaml`](../../docs/api/indexer.openapi.yaml).

## Scripts

Run scripts from `services/indexer` (or via workspace filtering, e.g. `pnpm --filter @linkora/indexer <script>`).

| Script | Command (`package.json`) | When to use |
| --- | --- | --- |
| `dev` | `ts-node src/index.ts` | Run the indexer API/worker locally in TypeScript (no build step). Use during development with a configured `.env`/database/RPC. |
| `build` | `tsc` | Compile TypeScript sources to `dist/` for production or local Node runs. |
| `start` | `node dist/index.js` | Run the compiled indexer from `dist/` (after `build`). |
| `typecheck` | `tsc --noEmit` | Type-check the package without emitting build output. |
| `lint` | `eslint . --ext .ts,.tsx` | Lint indexer source files. |
| `format` | `prettier --write "src/**/*.{ts,tsx}"` | Format indexer source files in place. |
| `test` | `jest` | Run the indexer Jest test suite. |

Migration commands (SQL migrations are applied by the app on startup; there is no separate package migration script):

- `pnpm --filter @linkora/indexer dev` applies pending SQL migrations from `services/indexer/migrations` during startup when a database is configured.
- For containerized local setup, use `docker-compose.migrations.yml` / project Docker workflows to run the indexer with PostgreSQL.

## Endpoint summary

| Method | Path | Purpose | Auth |
| --- | --- | --- | --- |
| GET | `/health` | Service health/status summary | Optional |
| GET | `/health/live` | Liveness probe | Optional |
| GET | `/health/ready` | Readiness probe (DB/RPC/stream checks) | Optional |
| GET | `/health/startup` | Startup/bootstrap probe | Optional |
| GET | `/metrics` | Prometheus metrics | Optional |
| GET | `/api/profiles` | List profiles (cursor paginated) | Optional |
| GET | `/api/profiles/search` | Search profiles by query | Optional |
| GET | `/api/profiles/{address}` | Get a profile by address | Optional |
| GET | `/api/posts` | List posts (optional author filter) | Optional |
| GET | `/api/posts/{id}` | Get a post by id | Optional |
| GET | `/api/posts/{id}/reports` | List reports for a post | Optional |
| GET | `/api/posts/media/config` | Get upload limits/types | Optional |
| POST | `/api/posts/media` | Upload post media | **Required (StellarSig)** |
| GET | `/api/posts/media/{filename}` | Fetch uploaded media | Optional |
| GET | `/api/feed` | Home feed | Optional |
| GET | `/api/feed/explore` | Explore feed (cursor/tag) | Optional |
| GET | `/api/feed/following/{address}` | Following feed for address | Optional |
| GET | `/api/search` | Unified search (posts/profiles/pools) | Optional |
| GET | `/api/search/posts` | Search posts by query/tag | Optional |
| GET | `/api/follows/{address}/followers` | List followers | Optional |
| GET | `/api/follows/{address}/following` | List following | Optional |
| GET | `/api/users/{address}/blocked` | List blocked users | Optional |
| GET | `/api/users/{address}/dm-key` | Get DM public key | Optional |
| GET | `/api/pools` | List pools | Optional |
| GET | `/api/pools/search` | Search pools | Optional |
| GET | `/api/pools/{id}` | Get pool by id | Optional |
| GET | `/api/pools/{id}/analytics` | Get pool analytics | Optional |
| GET | `/api/governance/proposals` | List governance proposals | Optional |
| GET | `/api/events` | List indexed events | Optional |
| GET | `/api/events/replay` | Replay events as NDJSON (when PostgreSQL configured) | Optional |
| GET | `/api/state-root` | Get state root for ledger (when PostgreSQL configured) | Optional |
| POST | `/api/notifications/register` | Register push/device token | **Required (StellarSig)** |
| POST | `/api/notifications/deregister` | Deregister push/device token | **Required (StellarSig)** |
| GET | `/api/notifications/preferences` | Get notification preferences | **Required (StellarSig)** |
| POST | `/api/notifications/preferences` | Set notification preferences | **Required (StellarSig)** |
| GET | `/api/notifications/inbox/{address}` | Get notification inbox (when PostgreSQL configured) | Optional |
| POST | `/api/notifications/inbox/read-all` | Mark inbox as read | **Required (StellarSig)** |
| POST | `/api/messages` | Submit encrypted DM payload | **Required (StellarSig)** |
| GET | `/api/tips/{post_id}` | Get tip summary for a post | Optional |

> Notes: "Optional" means the route can be called without a signature (some routes may still use auth context when provided). Some routes are only mounted in specific configurations (e.g. PostgreSQL-backed replay/state-root/inbox).
