# Linkora

[![CI](https://github.com/ijayabby/Linkora-social/actions/workflows/ci.yml/badge.svg)](https://github.com/ijayabby/Linkora-social/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Telegram](https://img.shields.io/badge/Telegram-Join-blue?logo=telegram)](https://t.me/+13csp8G4ccRhY2Zk)

---

## What is Linkora?

Linkora is an open-source SocialFi platform built on Stellar and Soroban. It combines social networking with on-chain financial primitives — creator profiles, follow graphs, posts, token tipping, community pools, and a mini app ecosystem — for creators, communities, and investors. The protocol is governed on-chain and designed to give creators direct ownership of their audience and revenue.

---

## Status

| Package                     | State                                           |
| --------------------------- | ----------------------------------------------- |
| `packages/contracts`        | ✅ Core social + DeFi primitives, unit tested   |
| `packages/sdk`              | 🔧 In progress — typed contract client          |
| `apps/web`                  | 🔧 In progress — Next.js web frontend           |
| `apps/mobile`               | 🔧 In progress — Expo / React Native mobile app |
| `services/indexer`          | 🔧 In progress — off-chain event indexer        |
| `services/dm-relay`         | 🔧 In progress — E2EE direct-message relay      |
| `services/analytics-oracle` | 🔧 In progress — on-chain analytics oracle      |
| `examples/mini-apps`        | ✅ Example mini apps available                  |

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Soroban Smart Contract  (packages/contracts)                    │
│  Profiles · Posts · Tips · Pools · Governance · Moderation      │
│  Token Factory · Vesting · Referral · Multicall                 │
│  Oracle attestation (verify_analytics_attestation)              │
└───────────┬────────────────────────┬────────────────────────────┘
            │ contract calls (XDR)   │ events (Stellar RPC getEvents)
            ▼                        ▼
┌──────────────────────┐   ┌─────────────────────────────────────┐
│  SDK (packages/sdk)  │   │  Indexer (services/indexer)          │
│  LinkoraClient       │   │  PostgreSQL · Redis cache · search    │
│  TransactionQueue    │   │  REST API · WebSocket                  │
│  EventSubscriber     │   └──────────────┬──────────────────────┘
│  FeeEstimator        │                  │
│  Multicall           │                  │  REST / WebSocket
│  Mini-app validator  │                  ▼
└──────┬───────────────┘   ┌────────────────────────────────────┐
       │                   │  Web (apps/web) · Mobile (apps/mobile) │
       └──────────────────►│  Next.js 15 · Expo / React Native  │
                           └──────────────┬───────────────────────┘
                                          │
                        ┌────────────────┴────────────────┐
                        ▼                                  ▼
      ┌──────────────────────────┐      ┌────────────────────────────────┐
      │  DM Relay                │      │  Analytics Oracle              │
      │  (services/dm-relay)     │      │  (services/analytics-oracle)   │
      │  E2EE WebSocket + REST   │      │  Reads indexer PostgreSQL,      │
      │  X25519 + ChaCha20      │      │  signs attestations back to    │
      │  PostgreSQL · Redis      │      │  the contract; serves earnings │
      │  offline queue · TTL     │      │  and leaderboard routes         │
      └──────────────────────────┘      └────────────────────────────────┘
                                                 │
                               ┌─────────────────┘
                               │ verify_analytics_attestation (XDR)
                               ▼
                     Soroban Contract (on-chain)
```

---

## Quick Start

```bash
# 1. Clone and run the setup script (checks prerequisites, installs deps, builds contracts)
./scripts/setup.sh

# 2. Web frontend
cd apps/web && pnpm dev           # http://localhost:3000

# 3. Mobile app
cd apps/mobile && pnpm start      # press 'a' (Android) or 'i' (iOS)

# 4. Indexer
cd services/indexer
cp .env.example .env              # fill in DATABASE_URL and SOROBAN_RPC_URL
pnpm dev

# 5. Contract tests
pnpm --filter contracts test      # or: cd packages/contracts && cargo test
```

---

## Testing

```bash
# Contract unit tests
pnpm --filter contracts test

# Indexer database migrations (requires Docker + Compose v2)
# Spins up a throwaway PostgreSQL, applies all migrations forward, checks the
# schema against the committed snapshot, verifies idempotency on re-apply, and
# tears the database down. Runs in well under a minute.
bash tests/migrations/test-migrations.sh
```

### Contract coverage

From `packages/contracts`, generate an LCOV artifact or a terminal summary:

```bash
cd packages/contracts
cargo llvm-cov --workspace --lcov --output-path coverage/lcov.info
cargo llvm-cov --workspace --summary-only
```

See [`services/indexer/migrations/README.md`](./services/indexer/migrations/README.md)
for the migration authoring rules, reversibility policy, and how to refresh the
schema snapshot after an intentional change.

---

## 🚀 New Contributors Start Here

**Never contributed to Linkora before?** Follow the **[Contributor Onboarding guide](./docs/ONBOARDING.md)** for a tested, step-by-step setup on a fresh machine, then use the **[Getting Started Guide](./docs/GETTING_STARTED.md)** — a complete, step-by-step walkthrough from cloning the repo to running the full stack locally and opening your first PR.

It covers:

- ✅ Prerequisites (Rust, Node 20+, pnpm 9+, Docker)
- ✅ Automated setup with `./scripts/setup.sh`
- ✅ Running web, mobile, indexer, DM relay, analytics oracle, and contracts
- ✅ Contract build & test cycle
- ✅ Making your first contribution (branch conventions, PR checklist)
- ✅ Where to get help (Telegram, GitHub Issues)

---

## Documentation

The complete, organized documentation index lives at [`docs/INDEX.md`](./docs/INDEX.md) — start there for a full table of contents covering Getting Started, Architecture, Smart Contracts, SDK, Backend Services, Frontend, Mini Apps, Security, and Release & Deployment.

| Document                                                             | Description                                                           |
| -------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [🚀 Getting Started Guide](./docs/GETTING_STARTED.md)                | **Start here** — zero to first PR walkthrough                         |
| [Contributor Onboarding](./docs/ONBOARDING.md)                       | Fresh Ubuntu 22.04 to running stack, common errors, architecture map  |
| [Documentation Index](./docs/INDEX.md)                               | Master table of contents for all developer docs                       |
| [Monorepo Developer Guide](./docs/MONOREPO_GUIDE.md)                 | pnpm workspace structure, dependency management, and filter commands  |
| [Contract API Reference](./docs/CONTRACT_API.md)                     | Generated function/event reference, storage layout, error codes        |
| [Governance Guide](./docs/GOVERNANCE.md)                             | On-chain governance: proposals, voting, quorum, and execution         |
| [SDK Reference](./docs/SDK_REFERENCE.md)                             | Typed TypeScript client, transaction queue, and event API             |
| [SDK Quickstart](./docs/sdk/QUICKSTART.md)                           | Initialize the client and call profile, post, follow, and tip methods |
| [Contract Archival ADR](./docs/adr/ADR-002-tombstone-archival.md)    | Tombstone lifecycle, cleanup permissions, and rent policy             |
| [System Architecture](./docs/ARCHITECTURE.md)                        | Component overview and data flows                                     |
| [Design System](./docs/design/README.md)                             | UI/UX specifications and brand identity                               |
| [Mobile UI Spec](./docs/design/MOBILE_SPEC.md)                       | Screen inventory, components, tokens, accessibility                   |
| [Mobile Developer Guide](./docs/mobile/DEVELOPER_GUIDE.md)           | Expo setup, simulators, EAS builds                                    |
| [Indexer Design](./docs/indexer/INDEXER_DESIGN.md)                   | Event indexing strategy and search API                                |
| [Indexer OpenAPI Spec](./docs/api/indexer.openapi.yaml)              | REST API schema, authentication, and response definitions             |
| [Indexer Migrations](./services/indexer/migrations/README.md)        | Migration rules, reversibility policy, and testing                    |
| [Mini Apps Developer Guide](./docs/mini-apps/DEVELOPER_GUIDE.md)     | Build and submit a Linkora mini app                                   |
| [Mini Apps Bridge API](./docs/mini-apps/BRIDGE_API.md)               | Bridge method reference                                               |
| [Troubleshooting](./docs/TROUBLESHOOTING.md)                         | Common Rust, Soroban CLI, pnpm, and PostgreSQL setup fixes            |
| [Mini Apps Bridge Versioning](./docs/mini-apps/BRIDGE_VERSIONING.md) | Bridge version scheme, feature negotiation, and deprecation policy    |
| [Mini Apps Submission Guide](./docs/mini-apps/SUBMISSION_GUIDE.md)   | Submission, security review, publication, and revocation              |
| [Mini Apps Review Checklist](./docs/mini-apps/REVIEW_CHECKLIST.md)   | Copyable checklist for reviewing submitted mini apps                  |
| [Security Policy](./SECURITY.md)                                     | Vulnerability disclosure guidance                                     |
| [Security Audit Reference](./docs/SECURITY_AUDIT.md)                 | Threat model, pre-deployment checklist, and incident response runbook |

---

## Contributing

New to the project? Read [`docs/INDEX.md`](./docs/INDEX.md) first — it is the primary entry point for all developer documentation.

See [CONTRIBUTING.md](./CONTRIBUTING.md) for how to set up your environment, branch conventions, and the PR process.

---

## License

[MIT](./LICENSE)
