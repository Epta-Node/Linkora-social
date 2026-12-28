# Contributing to Linkora-socials

Thank you for contributing to Linkora! This document covers everything you need to know from initial development setup to opening a pull request, with detailed conventions for testing and code quality across our monorepo.

> ⭐ **Star the repo** — [Epta-Node/Linkora-social](https://github.com/Epta-Node/Linkora-social)  
> 💬 **Join Telegram** — [t.me/+13csp8G4ccRhY2Zk](https://t.me/+13csp8G4ccRhY2Zk)
>
> Please introduce yourself in Telegram before opening a PR to coordinate and avoid duplicate work.

> 🚀 **New contributors:** Start with the **[Getting Started Guide](./docs/GETTING_STARTED.md)** for a complete walkthrough from clone to first PR.

For naming, layout, error handling, typing, imports, and test conventions, see [Code Style](#code-style).

---

## Prerequisites

Install the following tools before working on the project:

| Tool                    | Version                            | Install Link / Command                                                    |
| ----------------------- | ---------------------------------- | ------------------------------------------------------------------------- |
| **Node.js**             | `>=20` (pinned in `.node-version`) | [nodejs.org](https://nodejs.org)                                          |
| **pnpm**                | `9.15.9+`                          | `npm install -g pnpm`                                                     |
| **Rust toolchain**      | latest stable                      | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh`         |
| **Stellar CLI**         | latest                             | `cargo install --locked stellar-cli`                                      |
| **Docker & Compose v2** | latest                             | [docker.com](https://www.docker.com/) (required for DB migration harness) |

Add the Wasm target required for Soroban contract builds:

```bash
rustup target add wasm32-unknown-unknown
# For current Soroban SDK target:
rustup target add wasm32v1-none
```

---

## Repository Structure

```text
.
├── apps/
│   ├── web/                # Next.js 15 web application
│   └── mobile/             # Expo / React Native mobile application
├── packages/
│   ├── contracts/          # Soroban smart contracts (Rust / Cargo workspace)
│   │   └── contracts/
│   │       ├── linkora-contracts/ # Core social and DeFi primitives
│   │       └── token-factory/    # Token factory contract
│   ├── sdk/                # Typed TypeScript contract client & transaction queue
│   └── types/              # Shared TypeScript type definitions
├── services/
│   ├── indexer/            # PostgreSQL event indexer & full-text search API
│   ├── dm-relay/           # E2EE direct-message relay service
│   └── analytics-oracle/   # Analytics oracle service
├── tests/
│   ├── migrations/         # PostgreSQL migration test harness & schema verification
│   └── integration/        # Sandbox-backed end-to-end integration test scripts
├── docs/                   # Architecture decision records (ADR) and API specifications
├── scripts/                # Environment setup, code generation, and deployment scripts
├── .github/                # GitHub Actions CI workflows, issue/PR templates, CODEOWNERS
├── Makefile
├── turbo.json
└── pnpm-workspace.yaml
```

---

## Local Setup

```bash
# 1. Clone your fork
git clone https://github.com/YOUR-USERNAME/Linkora-social.git
cd Linkora-social

# 2. Run automated setup (checks prerequisites, installs pnpm dependencies, builds contracts)
./scripts/setup.sh

# Or install dependencies manually:
pnpm install

# 3. Build contracts and generate SDK bindings
pnpm build:contracts
pnpm codegen
```

---

## Code Style

Follow nearby code when adding a module or feature. CI enforces formatting, lint, and type checks; run the relevant commands before opening a PR.

### Rust contracts

- **Naming:** use `snake_case` for modules, functions, and variables; `UpperCamelCase` for types and traits; and `SCREAMING_SNAKE_CASE` for constants. These are Rust's standard naming conventions, checked by [`cargo clippy`](https://doc.rust-lang.org/clippy/) and the Rust compiler.
- **Module layout:** keep contract entry points and shared types in the crate's `src/lib.rs`; place focused unit tests in `src/tests/` and register test modules from `src/tests/mod.rs`. Put integration or property tests under `tests/`. Follow existing modules such as `src/tests/batch_tip.rs` for fixture and assertion patterns.
- **Error handling:** use the contract's typed `ContractError` codes for expected contract failures and `require_with_error!` for preconditions. Use `env.panic_with_error` for aborting contract calls, rather than string panics, so callers receive stable error codes. For off-chain Rust helpers, return `Result` when callers can handle failure.
- **Formatting and checks:** use `cargo fmt` (enforced by `cargo fmt --check`) and fix all Clippy warnings (`cargo clippy -- -D warnings`). The contract lint job in [CI](./.github/workflows/ci.yml) runs both checks.

### TypeScript packages

- **Naming:** use `camelCase` for values and functions, `PascalCase` for types, interfaces, classes, and React components, and `UPPER_SNAKE_CASE` for true module-level constants. ESLint's recommended rules and `@typescript-eslint` catch unsafe or unused patterns; naming style is reviewed consistently with the surrounding package.
- **Module layout:** keep package code under `src/`, with tests beside the code or in the package's established test directory. Separate transport, domain logic, and UI concerns along the existing package structure; keep public exports in that package's entry point or established barrel file.
- **Typing:** prefer explicit domain types and narrow unions at package boundaries. Avoid `any`; use `unknown` and narrow it when the input is not known. The shared ESLint config extends `plugin:@typescript-eslint/recommended`, and package `typecheck` scripts enforce each package's TypeScript configuration.
- **Imports:** use `import type` for type-only dependencies where supported, and keep imports grouped by external package, workspace package, then relative module. Remove unused imports; `@typescript-eslint/no-unused-vars` is an error. Import sorting is not currently enforced, so follow the file's existing grouping.
- **Testing:** use Jest tests named `*.test.ts` or `*.test.tsx`, colocated with the implementation or in the package's established test folder. Mock network, RPC, filesystem, and database boundaries in unit tests; assert observable outcomes and failure cases. Run the package's `test`, `typecheck`, and `lint` scripts through pnpm.
- **Formatting and checks:** use Prettier for consistent formatting and the package ESLint configuration for lint rules. The CI lint matrix runs `pnpm lint` for each package; the root `pnpm typecheck` runs package type checks.

---

## Testing

Linkora uses a multi-tiered testing strategy spanning unit, property-based/fuzzing, integration, database migration, and end-to-end (E2E) suites across all packages.

### Testing Conventions

- **Unit Tests**:
  - Focus on isolated business logic, data models, state transitions, and edge cases.
  - Rust contract unit tests live in `src/test.rs` and leverage Soroban SDK test utilities (`Env::default()`, `mock_all_auths()`).
  - TypeScript unit tests use Jest (`*.test.ts` or `*.test.tsx`) with mocks for external network and blockchain dependencies.
- **Integration & Property-Based Tests**:
  - Property-based tests use [`proptest`](https://docs.rs/proptest) in `packages/contracts/contracts/linkora-contracts/tests/` to verify mathematical and state machine invariants under arbitrary sequences of calls.
  - Integration suites in `tests/integration/` validate cross-component interactions using a local standalone network or Docker container.
- **End-to-End (E2E) Tests**:
  - Web UI flows are validated using Playwright (`apps/web/tests/e2e`), simulating real user journeys including authentication, wallet interactions, post creation, and tipping.
  - SDK E2E tests (`packages/sdk`) verify full transaction lifecycle against simulated or live RPC nodes.
- **Database Migration Invariants**:
  - Indexer migrations are verified against strict schema snapshots and idempotency tests before merge.

---

### Coverage Targets per Package

Contributors are expected to maintain or improve code coverage when adding new features or fixing bugs:

| Package              | Minimum Target | Focus Areas                                                                            |
| -------------------- | -------------- | -------------------------------------------------------------------------------------- |
| `packages/contracts` | **80%+**       | Core social primitives, balance conservation, authorization gates, rent & fee splits   |
| `packages/sdk`       | **85%+**       | Transaction building, RPC simulation, serialization, error classification, retry logic |
| `services/indexer`   | **75%+**       | Event parsing, DB migration scripts, API route handlers, full-text queries             |
| `apps/web`           | **70%+**       | User journeys, state hooks, form validations, wallet connection & signers              |
| `apps/mobile`        | **65%+**       | Navigation flows, secure keystore storage, wallet connect integration, UI rendering    |

---

### Per-Package Test Commands

#### 1. Smart Contracts (`packages/contracts`)

```bash
# Run all contract unit tests via root pnpm filter:
pnpm --filter contracts test

# Or run directly via Cargo inside packages/contracts:
cd packages/contracts
cargo test

# Run specific fuzz and invariant property tests:
cargo test -p linkora-contracts --test fuzz_social_graph
cargo test -p linkora-contracts --test invariant_social_graph
cargo test -p linkora-contracts --test fuzz_pools
cargo test -p linkora-contracts --test fuzz_rent
cargo test -p linkora-contracts --test fuzz_tip
cargo test -p linkora-contracts --test fuzz_credential
cargo test -p linkora-contracts --test fuzz_governance
cargo test -p linkora-contracts --test fuzz_oracle

# Run fuzz tests with the fuzz feature flag (if applicable):
cargo test --features fuzz
```

> For details on property-based test design and shrinking regressions, refer to [`packages/contracts/contracts/linkora-contracts/tests/FUZZING.md`](./packages/contracts/contracts/linkora-contracts/tests/FUZZING.md).

#### 2. TypeScript SDK (`packages/sdk`)

```bash
# Run SDK unit tests:
pnpm --filter linkora-sdk test
# or:
pnpm --filter @linkora/sdk test

# Run SDK E2E tests:
pnpm --filter linkora-sdk test:e2e

# Run bundle size and tree-shaking check:
pnpm --filter linkora-sdk check:bundle
```

#### 3. Web Application (`apps/web`)

```bash
# Run Jest unit and component tests:
pnpm --filter apps-web test
# or:
pnpm --filter web test

# Run Playwright E2E tests headlessly:
pnpm --filter apps-web test:e2e
# or:
pnpm --filter web e2e

# Run Playwright with interactive UI mode:
pnpm --filter apps-web test:e2e:ui

# Run Playwright in headed mode:
pnpm --filter apps-web test:e2e:headed
```

#### 4. Mobile Application (`apps/mobile`)

```bash
# Run mobile unit tests with Jest:
pnpm --filter @linkora/mobile test
# or:
pnpm --filter mobile test

# Run TypeScript typecheck:
pnpm --filter @linkora/mobile typecheck
```

#### 5. Indexer Service (`services/indexer`)

```bash
# Run indexer unit tests:
pnpm --filter @linkora/indexer test
# or:
pnpm --filter indexer test

# Run TypeScript typecheck:
pnpm --filter @linkora/indexer typecheck
```

#### 6. Monorepo Root Suite

```bash
# Run all unit tests across the entire monorepo using Turborepo:
pnpm test

# Run all TypeScript typechecks across the monorepo:
pnpm typecheck

# Run linter across all workspaces:
pnpm lint
```

---

### Mocking Patterns for Stellar RPC in Tests

Unit tests in `@linkora/sdk` and `apps/web` must not make real network calls to Stellar RPC nodes. Instead, mock `@stellar/stellar-sdk/rpc` and `@stellar/stellar-base` using Jest mocks.

#### Example: Mocking RPC Simulation and Transaction Building

```typescript
import { LinkoraClient } from "../client";
import { Server, Api, assembleTransaction } from "@stellar/stellar-sdk/rpc";

const mockSimulateTransaction = jest.fn();
const mockAssembleBuild = jest.fn();

jest.mock("@stellar/stellar-sdk/rpc", () => ({
  Server: jest.fn(() => ({
    simulateTransaction: mockSimulateTransaction,
  })),
  Api: {
    isSimulationError: jest.fn((res) => res._isError === true),
    isSimulationSuccess: jest.fn((res) => res._isSuccess === true),
  },
  assembleTransaction: jest.fn(() => ({
    build: mockAssembleBuild,
  })),
}));

jest.mock("@stellar/stellar-base", () => ({
  Contract: jest.fn(() => ({
    call: jest.fn(),
    address: () => ({ toScAddress: () => ({ _scAddress: true }) }),
  })),
  nativeToScVal: jest.fn((val) => ({ _type: "scval", _val: val })),
  scValToNative: jest.fn((scVal) => scVal._val),
  TransactionBuilder: jest.fn(() => ({
    addOperation: jest.fn().mockReturnThis(),
    setTimeout: jest.fn().mockReturnThis(),
    setSorobanData: jest.fn().mockReturnThis(),
    build: jest.fn(),
  })),
  Operation: {
    invokeHostFunction: jest.fn(),
  },
  Keypair: {
    random: jest.fn(() => ({ publicKey: () => "GWRITEKEYMOCK1234567890" })),
  },
}));

describe("LinkoraClient RPC simulation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("handles simulation success correctly", async () => {
    mockSimulateTransaction.mockResolvedValueOnce({
      _isSuccess: true,
      minResourceFee: "100",
      results: [{ auth: [], retval: { _val: 42 } }],
    });

    // Invoke client method and assert expected result
  });
});
```

---

### Playwright E2E Setup for Web

The web application uses Playwright for end-to-end browser testing (`apps/web/playwright.config.ts`).

1. **Install Browser Dependencies**:

   ```bash
   pnpm exec playwright install --with-deps
   ```

2. **Configuration Overview**:
   - `testDir`: `./tests/e2e`
   - `baseURL`: `http://127.0.0.1:3000`
   - `webServer`: Automatically starts `pnpm start --hostname 127.0.0.1` on port 3000 with a 120s startup timeout.
   - `timeout`: 15,000ms default assertion timeout to prevent flakiness under CI resource constraints.

3. **Running with Mock Backend**:
   Before running E2E tests locally or in CI, start the lightweight mock server:

   ```bash
   # Start mock server
   node apps/web/e2e-mocks/server.js &

   # Build web app
   pnpm --filter apps-web build

   # Run tests
   pnpm --filter apps-web test:e2e
   ```

4. **Debugging E2E Tests**:
   - Inspect failed test artifacts in `apps/web/playwright-report/`.
   - Open test report in browser: `npx playwright show-report apps/web/playwright-report`.

---

### Jest Configuration for Mobile (Expo)

The mobile application uses `jest-expo` to run React Native component and unit tests in a simulated Node environment (`apps/mobile/jest.config.js`).

Key configuration settings:

- **Preset**: `jest-expo` provides preconfigured mocks for Expo modules.
- **Transform Ignore Patterns**: Customized to ensure ESM React Native packages inside the pnpm virtual store (`.pnpm/`) are properly transpiled by Babel:
  ```javascript
  transformIgnorePatterns: [
    "node_modules/(?!.pnpm/|(?:.pnpm/[^/]+/node_modules/)?(jest-)?react-native|(?:.pnpm/[^/]+/node_modules/)?@react-native(-community)?/|(?:.pnpm/[^/]+/node_modules/)?@react-native[/+]js-polyfills|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|lucide-react-native)",
  ];
  ```
- **Module Mappers**:
  - `expo-router` is mapped to `<rootDir>/jest.expo-router-mock.js`.
  - `@stellar/wallet-kit` is mapped to `<rootDir>/jest.wallet-kit-mock.js`.
  - `linkora-sdk` points to source `<rootDir>/../../packages/sdk/src/index.ts` to test uncompiled TypeScript.
- **Running in CI**:
  Always use `--forceExit --passWithNoTests` to cleanly terminate pending timer handles in React Native tests:
  ```bash
  cd apps/mobile && pnpm exec jest --forceExit --passWithNoTests
  ```

---

### Migration Test Harness (`tests/migrations/test-migrations.sh`)

The indexer database migrations must be verifiably safe, backward-compatible, and idempotent. We provide an automated test harness in [`tests/migrations/test-migrations.sh`](./tests/migrations/test-migrations.sh).

#### What the Harness Verifies

1. **Clean Forward Application**: Every SQL migration in `services/indexer/migrations/` applies cleanly on a fresh PostgreSQL instance.
2. **Schema Snapshot Parity**: The resulting schema matches `services/indexer/migrations/schema.snapshot.sql` byte-for-byte.
3. **Structural Invariants**: Runs `tests/migrations/verify-schema.sql` to verify indexes, foreign keys, and column constraints.
4. **Idempotency & Data Survival**: Inserts seed data (`tests/migrations/seed-data.sql`), re-runs all migrations, and verifies that the seed data survives unmodified.
5. **Rollback & Resilience**: Simulates interrupted migration runs to ensure no partial state corrupts the database.
6. **Concurrent Migration Locks**: Verifies that concurrent migration processes do not collide or produce race conditions.

#### Running Migration Tests Locally

Prerequisites: Docker with Compose v2 installed and running.

```bash
# Execute the migration test suite:
bash tests/migrations/test-migrations.sh
```

The script manages its own throwaway container (`docker-compose.migrations.yml`) on project `linkora-migrations` and cleans up on exit.

> **Modifying Indexer Migrations**: If your PR intentionally changes the indexer database schema, you must update the committed schema snapshot. See [`services/indexer/migrations/README.md`](./services/indexer/migrations/README.md) for the snapshot refresh workflow.

---

## Third-party scripts

Scripts loaded from other origins are the single biggest source of main-thread jank and
of privacy surprises, so they follow a strict policy.

### Load third-party code through `next/script`

Never add a bare `<script src="…">` tag. Use the component in
`apps/web/src/components/ThirdPartyScripts.tsx`, which pins every script to the lowest
priority it can get away with:

| Priority            | Use it for                                              | Why                                                        |
| ------------------- | ------------------------------------------------------- | ---------------------------------------------------------- |
| `beforeInteractive` | Wallet SDK — the app is unusable until it exists        | Hoisted into `<head>`, fetched before hydration            |
| `afterInteractive`  | Analytics, chat widgets                                 | Loaded once the page is usable; never blocks first paint   |
| `lazyOnload`        | IPFS pinning, web-vitals beacons, "nice to have" embeds | Idle-time only; never competes with app code for bandwidth |

Existing cases: wallet SDK → `beforeInteractive`, analytics → `afterInteractive`,
IPFS/vitals helpers → `lazyOnload`. The inline theme bootstrap in `app/layout.tsx` is
intentionally **not** a third-party script: it is inlined precisely so it cannot add a
network round-trip before first paint.

### Keep scripts opt-in

Each script is gated behind a `NEXT_PUBLIC_*` URL:

| Env var                            | Priority            |
| ---------------------------------- | ------------------- |
| `NEXT_PUBLIC_WALLET_SDK_URL`       | `beforeInteractive` |
| `NEXT_PUBLIC_ANALYTICS_SCRIPT_URL` | `afterInteractive`  |
| `NEXT_PUBLIC_IPFS_SCRIPT_URL`      | `lazyOnload`        |

Self-hosted deployments must never be forced to call a vendor they did not configure, so
an unset variable means "do not load this script at all".

### Ship connection hints with the scripts

Origins the app is guaranteed to talk to are warmed up in `app/layout.tsx` with
`<link rel="preconnect">` (and `dns-prefetch` as a fallback). Add a hint whenever you add
a new first-party origin that is hit on most page loads — TLS and DNS setup are the
expensive parts of the first RPC call. Keep the list short: hinting too many origins makes
every hint less effective.

### Checklist for a new third-party script

1. Is it really necessary? Prefer a first-party implementation or a server-side call.
2. Give it the lowest priority that still works (`lazyOnload` > `afterInteractive` >
   `beforeInteractive`).
3. Gate it behind a `NEXT_PUBLIC_*` env var and document the variable.
4. Add the origin to the preconnect list if it is on the critical path.
5. Note the change in the pull request so reviewers can weigh the performance cost.

---

## Images and input responsiveness (web)

### Render images through `ResponsiveImage`

`apps/web/src/components/ui/ResponsiveImage.tsx` wraps `next/image` and adapts to the
user's data-saver preference (`navigator.connection.saveData`, or the `Save-Data: on`
header mirrored into a cookie by `src/middleware.ts`):

- `sizes` is required: describe the slot the image renders into, not the source size.
- Pass `priority` only for above-the-fold images (profile avatar/cover, the first three
  feed posts via `isAboveTheFold(index)`); everything else is `loading="lazy"`.
- Quality drops from 75 to 40 in save-data mode and a blurred placeholder is shown.
  Content images can opt into `deferOnSaveData`, which only fetches them on tap.

The optimizer only fetches remote images from the indexer host
(`NEXT_PUBLIC_INDEXER_API_URL`) and from hosts listed in `NEXT_PUBLIC_IMAGE_HOSTS`
(comma separated). Images from other hosts are served `unoptimized`.

### Measure input latency

Under `next dev`, the search input records keystroke-to-paint time as
`search-input-latency` Performance API measures (see `useInputLatency`) and warns in the
console when a keystroke misses the 16 ms budget. For a summary in the browser console:

```js
performance.getEntriesByName("search-input-latency", "measure").map((e) => e.duration);
```

Keep expensive result updates in a `startTransition` so they never block typing.

---

## Accessibility (mobile)

The mobile app is audited for accessibility on every pull request that touches
`apps/mobile`. The **Mobile Build Check** workflow fails when any of these
checks regress.

### What is checked

| Check           | Where                                                                                  | Fails when                                                                                 |
| --------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Static audit    | `apps/mobile/scripts/a11y-lint.js` (`pnpm --filter @linkora/mobile a11y:lint`)         | A `Pressable` / `Touchable*` element has no `accessibilityLabel` or no `accessibilityRole` |
| Render audit    | `findInaccessibleTouchables()` in `apps/mobile/utils/a11y.ts`, used by component tests | A rendered interactive element is not exposed with a label and role                        |
| Colour contrast | `apps/mobile/theme/__tests__/contrast.test.ts`                                         | A text/background token pair drops below WCAG AA (4.5:1 for normal text)                   |

`jest-axe` targets the DOM and cannot inspect React Native trees, so the mobile
audit is built on the React Native accessibility props and
`@testing-library/react-native` role/label queries instead.

### Rules for new UI

- Every `Pressable`, `TouchableOpacity`, `TouchableHighlight`,
  `TouchableWithoutFeedback` and `TouchableNativeFeedback` needs an
  `accessibilityRole` (`button`, `link`, `tab`, `radio`, …) **and** an
  `accessibilityLabel` that describes the action ("Retry loading profile", not
  "Retry").
- Reflect state with `accessibilityState` (`disabled`, `busy`, `selected`,
  `checked`) instead of only changing styles.
- Use theme tokens for text colours. When you add a token, add its pairing to
  `theme/__tests__/contrast.test.ts`. Use `text.onBrand` on `brand.primary`
  and `text.onSemantic` on filled `semantic.*` surfaces.
- Prefer the shared `BottomSheet` component for sheets: it traps screen-reader
  focus and closes on the Android back button.
- Elements spreading props (`{...rest}`) are skipped by the static audit; the
  component that renders them is responsible for passing a label and role.
- Query by role and label in tests (`getByRole("button", { name: "…" })`), and
  add `expect(findInaccessibleTouchables(screen.UNSAFE_root)).toEqual([])` to
  tests for new interactive components.

### Running the audit locally

```bash
pnpm --filter @linkora/mobile a11y:lint
```

```bash
pnpm --filter @linkora/mobile exec jest theme utils/__tests__/a11y.test.ts components
```

## Pre-commit Hook

Linkora uses [Husky](https://typicode.github.io/husky/) and [lint-staged](https://github.com/lint-staged/lint-staged) to enforce formatting before every commit. The hook is installed automatically when you run `pnpm install` (via the `prepare` script).

### What the hook does

The pre-commit hook runs lint-staged, reading the `"lint-staged"` configuration in the root `package.json` and applying checks **only to the files you have staged** (`git add`). Unstaged files, tracked files you have not modified, and files outside the staged set are never touched — lint-staged stashes unstaged changes for the duration of the run and restores them afterwards.

The hook resolves lint-staged in version order: the repository's pinned copy in `node_modules/.bin` (what you get after `pnpm install`), then `pnpm exec lint-staged`, and only as a last resort the pinned upstream version via `npx --yes lint-staged@15.2.10`. It never invokes an unpinned `npx lint-staged`, which can resolve to a cached version the configuration was not written for.

| Glob | Command | Effect |
|---|---|---|
| `*.{ts,tsx}` | `eslint --fix` then `prettier --write` | Auto-fixes lint and formatting issues in staged TypeScript files |
| `*.{js,jsx,json,md,yaml,yml}` | `prettier --write` | Auto-formats staged JS, JSON, Markdown, and YAML files |
| `*.rs` | `rustfmt --edition 2021` | Formats each staged Rust file in-place |

After lint-staged runs, any auto-fixed files are re-staged automatically before the commit is recorded.

### Why the Rust entry uses `rustfmt` directly

Earlier versions of the config used `bash -c 'cd packages/contracts && cargo fmt'`, which ran `cargo fmt` over the entire workspace regardless of which files were staged. The current config passes each staged `.rs` file directly to `rustfmt --edition 2021` (matching the `edition = "2021"` of every crate in `packages/contracts`), and `rustfmt` picks up `packages/contracts/rustfmt.toml` (`max_width = 100`) from the file's own directory chain.

### Skipping the hook

If you need to commit without running the hook (for example, a work-in-progress commit on a local branch), use the `--no-verify` flag:

```bash
git commit --no-verify -m "wip: in-progress"
```

Do not use `--no-verify` on commits intended for review. CI enforces the same formatting and lint rules, so a commit that bypasses the hook locally will fail CI.

### Testing the hook configuration

A self-test script verifies that the hook and lint-staged configuration are wired correctly:

```bash
bash tests/hooks/test-pre-commit.sh
```

It combines static assertions (the hook delegates to lint-staged, the globs cover TypeScript and Rust, the Rust entry is per-file `rustfmt` rather than workspace `cargo fmt`) with functional checks executed in a throwaway git repository seeded with this repository's lint-staged configuration, so your working tree is never modified:

- a staged well-formatted file produces a lint-staged exit 0 and the simulated commit proceeds,
- a staged unparseable JSON file produces a non-zero lint-staged exit, which is what the hook turns into a rejected commit,
- a misformatted tracked file that is **not staged** is left byte-for-byte untouched, proving staged-only scoping,
- when `rustfmt` is on PATH, a misformatted staged `.rs` file is reformatted in place by the `*.rs` entry.

CI runs the same script on every pull request that touches the hook, `package.json`, or the test itself (`.github/workflows/hook-self-test.yml`), installing the pinned `prettier` and `lint-staged` versions first so CI and local runs behave identically. Note that lint-staged 15 refuses to run on Git older than 2.32; on such machines the functional checks are reported as skipped with that reason.

---

## Branch Naming

| Prefix   | Use for                             |
| -------- | ----------------------------------- |
| `feat/`  | New features                        |
| `fix/`   | Bug fixes                           |
| `docs/`  | Documentation changes               |
| `test/`  | Adding or updating tests            |
| `chore/` | Tooling, config, dependency updates |

Example: `feat/add-repost-function`, `fix/tip-cooldown-overflow`, `docs/testing-conventions-coverage`

Always branch from `main`:

```bash
git checkout main && git pull
git checkout -b feat/your-feature-name
```

---

## Commit Message Format

This project uses [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short description>

[optional body]

[optional footer: Closes #issue]
```

**Types:** `feat`, `fix`, `docs`, `test`, `chore`, `refactor`, `ci`

**Examples:**

```
feat(contracts): add repost function with author attribution
fix(contracts): prevent tip cooldown bypass on deleted posts
docs(contributing): document testing conventions and coverage targets
test(mobile): add jest tests for wallet connection flow
```

---

## Pull Request Checklist

Before opening a PR, ensure:

- [ ] All tests pass locally (`pnpm test`, `cargo test`, `pnpm --filter contracts test`)
- [ ] New behaviour is covered by tests matching coverage targets
- [ ] Code formatting passes (`pnpm format` and `cargo fmt`)
- [ ] TypeScript type checks pass (`pnpm typecheck`)
- [ ] If contract functions or events were added/modified, `docs/CONTRACT_API.md` and `README.md` are updated
- [ ] If indexer migrations were added, `bash tests/migrations/test-migrations.sh` passes
- [ ] Commit messages follow Conventional Commits format
- [ ] PR branch is rebased on latest upstream `main`
- [ ] PR description links the target issue (e.g. `Closes #1720`)

---

## Code Review Expectations

**As an author:**

- Keep PRs small and focused — one clear concern per PR makes reviews faster.
- Respond to review feedback constructively.
- Do not force-push after a review has started; push incremental commits.
- Mark conversations as resolved only after addressing the reviewer's comment.

**As a reviewer:**

- Provide actionable feedback within 2–3 business days.
- Distinguish blocking change requests from non-blocking suggestions.
- Verify test coverage and CI status before approving.

---

## Getting Help

- 💬 **Telegram Community**: [t.me/+13csp8G4ccRhY2Zk](https://t.me/+13csp8G4ccRhY2Zk)
- 🐛 **GitHub Issues**: [Epta-Node/Linkora-social/issues](https://github.com/Epta-Node/Linkora-social/issues)
- 🔒 **Security Disclosures**: Please see [`SECURITY.md`](./SECURITY.md) for private reporting.

---

## Soroban Smart Contract Development

This section supplements the general Rust and test setup above with the conventions expected for changes under `packages/contracts/`.

### Toolchain and local environment

1. Install Rust with rustup and select the stable toolchain: `rustup toolchain install stable` and `rustup default stable`.
2. Install both WebAssembly targets used by this workspace: `rustup target add wasm32-unknown-unknown wasm32v1-none`.
3. Install the Stellar CLI: `cargo install --locked stellar-cli`.
4. From the repository root, install JavaScript workspace dependencies with `pnpm install`; then build contract artifacts and SDK bindings with `pnpm build:contracts` and `pnpm codegen`.
5. Check the workspace's `rust-toolchain.toml`, Cargo manifests, and CI workflow before changing toolchain versions. Do not silently upgrade the Soroban SDK or Rust version as part of an unrelated feature.

### Build and test contracts

Run the full contract crate suite before submitting a contract change:

```bash
cd packages/contracts
cargo test
cargo check --workspace
cargo build --workspace --target wasm32v1-none --release
```

From the monorepo root, the equivalent workspace test entry point is:

```bash
pnpm --filter contracts test
```

Add unit tests beside the contract implementation (the existing crate uses `src/test.rs` and Soroban's `Env::default()` test utilities). Tests should cover successful calls, authorization failures, invalid inputs, boundary values, storage initialization, and state changes. Use `mock_all_auths()` only when the test is intentionally exercising logic independently of authorization; add separate tests that prove the correct signer is required.

### Guidelines for new contract functions

- Keep each public entry point small and explicit. Validate caller authorization and all user-controlled inputs before mutating persistent state.
- Define and document the function's arguments, return value, authorization rules, emitted events, and failure conditions.
- Use the Soroban SDK types and storage APIs already established in the target contract; avoid introducing custom serialization or ad-hoc storage keys without a compatibility reason.
- Make arithmetic checked and explicit. Define token units and precision, avoid lossy integer conversions, and test overflow, underflow, zero, and maximum supported values.
- Emit stable, structured events for state transitions. Include enough identifiers for the indexer to reconstruct the change, but never put secrets or private message contents in events.
- Preserve existing contract interfaces and storage layouts unless the issue explicitly requires a migration. Explain any breaking change and update SDK bindings and API/event documentation in the same PR, regenerating the contract reference with `pnpm contract-docs`.
- Treat all cross-contract calls and external values as untrusted. Check returned results and ensure a failed call cannot leave partially updated state.
- Prefer deterministic behavior. Do not depend on wall-clock time, random values, or network state unless the contract design explicitly requires it and the dependency is testable.
- Add a focused regression test for every reported bug and keep tests independent of live RPC endpoints.

### Contract version and storage layout revision

`linkora-contracts` exposes `get_contract_version()`, which returns the crate's semantic version
and a storage layout revision (see [Contract Version Metadata](./docs/CONTRACT_API.md#22-contract-version-metadata)).

- The semantic version is generated from `version` in
  `packages/contracts/contracts/linkora-contracts/Cargo.toml`. Bump it there, following the
  [release bump rules](./docs/RELEASE_PROCESS.md#bump-rules); there is no second copy to edit.
- **Bump `STORAGE_LAYOUT_REVISION` in `src/version.rs` by one in the same PR** whenever a change
  alters how existing storage is encoded or keyed: adding, removing, reordering, or retyping a
  field of a `#[contracttype]` that is persisted; renaming, removing, or changing the payload of
  a `StorageKey` variant or an instance-storage `Symbol` key; or changing the value type stored
  under an existing key. Purely additive keys that older code never reads do not need a bump.
- A layout revision bump is a breaking change for clients and the indexer. Call it out in the PR
  description and the changelog, use a `!` commit (e.g. `feat(contracts)!: ...`), and include
  the migration path (a migration entry point such as `migrate_follow_graph`, or a fresh
  deployment).
- Never decrease or reuse a revision number.

### Contract reference generation

The function and event reference in [`docs/CONTRACT_API.md`](./docs/CONTRACT_API.md) is generated from the Rust doc comments in `packages/contracts` by `packages/codegen/generate-contract-docs.ts` — it is not hand-maintained.

```bash
pnpm contract-docs          # regenerate the reference from the contract sources
pnpm contract-docs:check    # what CI runs: fail if the committed file is stale
```

The rules that keep the reference from drifting:

- **Every public contract entry point and every `#[contractevent]` declaration must carry a `///` doc comment.** Generation fails with the exact list of undocumented items (`crate: function \`name\`` / `crate: event \`Name\``), so an undocumented public signature cannot reach the reference — or CI — silently.
- The generator reads `<crate>/src/lib.rs` directly; it does not build the workspace, so regeneration is fast and works without cargo. Contract crates are discovered the same way the TypeScript codegen discovers them: workspace members whose `crate-type` includes `cdylib`.
- Rendered per crate: the `//!` module documentation as the introduction, every `pub fn` inside a contract `impl` with its full signature and doc comment, and an event table with doc comment, payload fields, and the fields marked `#[topic]`.
- The output is written between two HTML markers in `docs/CONTRACT_API.md` (`generated-contract-reference-begin` / `-end`). Everything outside the markers — storage layout, version metadata, error codes, the HTTP authentication sections — remains hand-written. Do not edit content between the markers; document the contract source and regenerate.
- CI (`.github/workflows/contract-docs.yml`) runs `pnpm contract-docs:check` on every pull request touching `packages/contracts/**`, `docs/CONTRACT_API.md`, or the generator itself.
- The storage-layout and error-code tables are guarded separately: the error table is enforced by `src/tests/error_codes.rs`, and the `StorageKey` inventory follows `src/lib.rs` — update both together when keys change.

### Property-based and fuzz testing

Use the existing `proptest` integration tests in `packages/contracts/contracts/linkora-contracts/tests/` as the model for invariant-driven testing. Start with the relevant target, then run the broader suite:

```bash
cd packages/contracts
cargo test -p linkora-contracts --test fuzz_social_graph
cargo test -p linkora-contracts --test invariant_social_graph
cargo test -p linkora-contracts --test fuzz_pools
cargo test -p linkora-contracts --test fuzz_rent
cargo test -p linkora-contracts --test fuzz_tip
cargo test -p linkora-contracts --test fuzz_credential
cargo test -p linkora-contracts --test fuzz_governance
cargo test -p linkora-contracts --test fuzz_oracle
```

For a new fuzz target, generate valid and invalid call sequences, assert protocol invariants after every operation, and keep a minimized regression case for every discovered failure. Document any required feature flags and seed controls in the test module. See [the contract fuzzing guide](./packages/contracts/contracts/linkora-contracts/tests/FUZZING.md) for corpus and shrinking conventions.
