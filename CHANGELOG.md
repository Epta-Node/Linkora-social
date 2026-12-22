# Changelog

All notable changes to the Linkora monorepo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> For the full release workflow — including how to cut a release, bump versions,
> and publish the SDK — see [`docs/RELEASE_PROCESS.md`](docs/RELEASE_PROCESS.md).

---

## [Unreleased]

### Added

- Contracts: `get_contract_version()` read function returning the crate's semantic
  version (from Cargo metadata) and the storage layout revision (#2011)
- Docs: `docs/RELEASE_PROCESS.md` — full release workflow, versioning strategy,
  contract versioning guidance, and npm publish steps (#1721)
- Docs: `CHANGELOG.md` — initial changelog following Keep a Changelog format (#1721)
- Contracts: `gov_get_all_config()` returns every governance-tunable value
  (governance config, fee, treasury, tip cooldown, moderation slash) in one
  call; the individual getters are unchanged (#2012)
- Mobile: EAS `development`, `preview` and `production` build profiles, each on
  its own channel and EAS environment, and a `Mobile Preview Build (EAS)` workflow
  that starts a preview build on every merge to `main` touching the app and links
  the build page and install artifact in the run summary (#2074)
- Mobile: three-slide first-launch walkthrough (what Linkora is, wallet setup,
  tipping); completion is stored on the device and Settings can replay it (#2075)
- Mobile: `i18n` module with typed message keys and an English catalog. The tab
  bar, the five tab screens, Settings, the walkthrough and the stack titles read
  their copy from it; missing keys fall back to English with a warning in
  development, and a new locale is a catalog file plus one registry line (#2076)
- Web: "Copy profile link" in the profile header. Copying a post or profile link
  uses the async clipboard API with a `document.execCommand` fallback, and a toast
  confirms it and dismisses itself (#2057)
- DM relay: per-connection token bucket for WebSocket frames, with a `throttled`
  control frame and limits that reload from a file without a restart (#2078)
- DM relay: messages for offline recipients are buffered in Redis, capped per
  conversation, and delivered in order on reconnect. Senders get a
  `message_dropped` frame when the oldest is evicted (#2079)
- DM relay: `typing_start` and `typing_stop` control frames (#2080)

### Changed

- DM relay: **breaking** — WebSocket clients must sign a single-use nonce
  challenge after connecting. The `timestamp` and `signature` query parameters
  are no longer accepted (#2077)

### Fixed

- DM relay: `src/server.ts` compiles again. The shared Redis rate limiter that had
  been overwritten is restored, and a block duplicated by a merge is removed
- Web: the copied post link pointed at `/post/<id>`, which had no page; it now
  redirects to `/posts/<id>`, so the same link opens the post on the web and in
  the mobile app (#2057)

---

## [0.1.0] - 2026-10-19

### Added

- **Soroban smart contracts** (`packages/contracts`) — Linkora on-chain social
  graph: profile registration, follow/unfollow, post, tip, and governance modules
- **TypeScript SDK** (`packages/sdk`, `linkora-sdk@0.1.0`) — typed client for all
  Linkora contract entrypoints; ships dual CJS + ESM builds with full type
  declarations; Ledger hardware-wallet support via optional peer dependencies
- **Code generation** (`packages/codegen`) — automated generation of SDK bindings
  from compiled contract WASM; run via `pnpm codegen`
- **Web app** (`apps/web`) — Next.js social feed, profile pages, DM inbox,
  governance voting UI, and analytics dashboard
- **Mobile app** (`apps/mobile`) — React Native companion app with push
  notifications and Ledger wallet support
- **Off-chain services**:
  - `services/indexer` — Soroban event indexer with REST + WebSocket API,
    adaptive polling, Redis-backed rate limiting
  - `services/dm-relay` — transport-only E2EE direct-message relay; zero
    message persistence
  - `services/analytics-oracle` — Ed25519 attestation oracle for on-chain
    analytics scores
- **Deployment infrastructure** — Docker Compose and Kubernetes manifests;
  documented in `docs/deployment.md`
- **Testnet deployment** — initial contract deployed on Stellar Testnet;
  contract ID and ledger recorded in `docs/deployment.md`
- **Documentation**:
  - `docs/deployment.md` — production deployment guide for all services
  - `docs/CONTRACT_API.md` — full contract ABI reference
  - `docs/MIGRATION_AUTH_V1.md` — auth migration guide
  - `docs/adr/` — architectural decision records

### Changed

- N/A (initial release)

### Fixed

- N/A (initial release)

---

[Unreleased]: https://github.com/Epta-Node/Linkora-social/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Epta-Node/Linkora-social/releases/tag/v0.1.0
