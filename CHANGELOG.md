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
- Analytics oracle: paginated weekly and monthly creator leaderboards at
  `/analytics/leaderboard/creators/{weekly,monthly}`, over UTC calendar windows
  (#2091)
- Mini apps: `pools.list` bridge method and permission, and a `pool-stats`
  example app that uses it (#2096)
- Indexer: pool membership from `PoolJoined` events, exposed as `member_count` on
  pool responses. Requires migration `030_pool_members.sql` (#2096)
- Mini apps: `bridge.getVersion` reports the bridge version, supported methods
  and deprecations; the versioning and deprecation policy is in
  `docs/mini-apps/BRIDGE_VERSIONING.md` (#2098)
- Docs: review checklist template for submitted mini apps (#2097)
- Mobile: network screens and tips share one error view whose retry repeats the
  failed request, and failures are logged once with their context (#2071)
- Mobile: `toHaveNoA11yViolations()` and `toHaveFocusOrder()` Jest matchers, and
  labels for the tip panel, message input and loading spinners (#2072)
- Mobile: tests for post cards, empty states and the network hooks; CI runs the
  suite in its own job, so a lint or type error no longer skips it (#2073)

### Fixed

- Analytics oracle: a missing brace in `src/index.ts` kept the service from
  compiling, and the weekly tipper leaderboard reported the current time as
  `week_start` instead of the start of the week (#2091)
- Web: the copied post link pointed at `/post/<id>`, which had no page; it now
  redirects to `/posts/<id>`, so the same link opens the post on the web and in
  the mobile app (#2057)
- Mobile: the tip sheet did not compile and the post card could not render; a tip
  whose outcome is unknown can no longer be sent twice (#2071)
- Mobile: a syntax error in `utils/biometric-signer.ts`; a transaction that fails
  when biometrics are unavailable and optional now returns an error (#2073)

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
