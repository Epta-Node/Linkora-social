# Contributor Onboarding

A linear walkthrough for a first-time contributor: from a fresh Ubuntu 22.04
machine to a running local stack, a passing contract test you wrote yourself,
and an open pull request. No prior Stellar or Soroban experience is assumed.

Follow the sections in order. Each one ends with a check so you know it worked
before moving on. For per-service detail beyond this walkthrough, see
[Getting Started](./GETTING_STARTED.md); for more fixes, see
[Troubleshooting](./TROUBLESHOOTING.md).

## Contents

1. [Prerequisites checklist](#1-prerequisites-checklist)
2. [Step-by-step setup](#2-step-by-step-setup)
3. [Common errors](#3-common-errors)
4. [First change walkthrough](#4-first-change-walkthrough)
5. [Architecture map](#5-architecture-map)

---

## 1. Prerequisites checklist

The versions below are the ones the repository itself pins or requires.

| Tool                       | Version                                   | Where the version comes from                                                                  |
| -------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------- |
| Node.js                    | 20.x                                      | `.node-version` (also used by CI and `scripts/setup.sh`)                                      |
| pnpm                       | 9.15.9                                    | `packageManager` in the root `package.json`                                                   |
| Rust                       | stable, **1.91.0 or newer**               | `soroban-sdk` 26 declares `rust-version = "1.91.0"`; CI uses stable                           |
| Rust targets               | `wasm32v1-none`, `wasm32-unknown-unknown` | `pnpm build:contracts` builds for `wasm32v1-none`; `setup.sh` checks `wasm32-unknown-unknown` |
| Stellar CLI                | 27.1.0                                    | `STELLAR_CLI_VERSION` in `.github/workflows/contract-gas-budget.yml`                          |
| Docker Engine + Compose v2 | any current release                       | needed for PostgreSQL 16 and Redis 7 (`docker-compose.yml`)                                   |
| C toolchain (`cc`)         | `build-essential`                         | Rust build scripts need a system linker                                                       |
| Git                        | any recent version                        |                                                                                               |

### Install on Ubuntu 22.04

Run these once. Open a new terminal afterwards so `PATH` changes apply.

```bash
# System packages: C toolchain (linker), curl, git
sudo apt-get update
sudo apt-get install -y build-essential curl git ca-certificates

# Rust (stable) and the two WASM targets
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
source "$HOME/.cargo/env"
rustup target add wasm32v1-none wasm32-unknown-unknown

# Node.js 20 via fnm (reads .node-version), and pnpm 9.15.9 via corepack
curl -fsSL https://fnm.vercel.app/install | bash
source ~/.bashrc
fnm install 20 && fnm use 20
corepack enable
corepack prepare pnpm@9.15.9 --activate

# Stellar CLI 27.1.0, prebuilt binary (the same one CI installs)
curl -fsSL -o /tmp/stellar-cli.tar.gz \
  https://github.com/stellar/stellar-cli/releases/download/v27.1.0/stellar-cli-27.1.0-x86_64-unknown-linux-gnu.tar.gz
sudo tar -xzf /tmp/stellar-cli.tar.gz -C /usr/local/bin stellar

# Docker Engine + Compose v2, then let your user run docker without sudo
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"
newgrp docker
```

**Check:**

```bash
node --version        # v20.x
pnpm --version        # 9.15.9
rustc --version       # 1.91.0 or newer
rustup target list --installed   # includes wasm32v1-none and wasm32-unknown-unknown
stellar --version     # stellar 27.1.0
docker compose version
```

---

## 2. Step-by-step setup

### 2.1 Fork and clone

Fork <https://github.com/Epta-Node/Linkora-social> on GitHub, then:

```bash
git clone https://github.com/<your-username>/Linkora-social.git
cd Linkora-social
git remote add upstream https://github.com/Epta-Node/Linkora-social.git
```

### 2.2 Run the setup script

```bash
./scripts/setup.sh
```

It checks the prerequisites above, runs `pnpm install`, and runs `cargo build`
in `packages/contracts`. It is safe to re-run after every pull.

**Check:** the script ends with `✅ Setup complete!`.

### 2.3 Run the contract tests

The contracts are the core of the project, and their tests need nothing but
Rust.

```bash
cd packages/contracts
cargo test -p linkora-contracts
cd ../..
```

**Check:** `test result: ok.` for the library and each integration test file.
The first run compiles the Soroban host and takes several minutes.

> Run `cargo test` directly rather than `pnpm test` here. The `contracts`
> package script catches a failing `cargo test` and prints
> `Cargo test skipped`, which hides real failures.

### 2.4 Build the contract WASM

```bash
pnpm build:contracts
ls packages/contracts/target/wasm32v1-none/release/*.wasm
```

**Check:** `linkora_contracts.wasm` is listed. If you only see
`Rust/wasm32v1-none build skipped`, see [Common errors](#3-common-errors).

### 2.5 Start PostgreSQL and Redis

```bash
docker compose up -d postgres redis
docker compose ps
```

**Check:** both services show `healthy`. PostgreSQL listens on
`127.0.0.1:5432` (user, password and database all `linkora`), Redis on
`127.0.0.1:6379`.

### 2.6 Run the indexer

```bash
cp services/indexer/.env.example services/indexer/.env
# From the host, the database is on localhost, not the "postgres" container name
export DATABASE_URL=postgresql://linkora:linkora@localhost:5432/linkora
export REDIS_URL=redis://localhost:6379
export PORT=3100   # keeps port 3000 free for the web app

bash services/indexer/migrate.sh
pnpm --filter @linkora/indexer dev
```

**Check:** in another terminal, `curl http://localhost:3100/health/ready`
returns a success response.

### 2.7 Run the web app

```bash
cat > apps/web/.env.local <<'EOF'
NEXT_PUBLIC_INDEXER_URL=http://localhost:3100
NEXT_PUBLIC_INDEXER_API_URL=http://localhost:3100
EOF
pnpm --filter apps-web dev
```

**Check:** `http://localhost:3000` loads the Linkora web app.

The DM relay (`@linkora/dm-relay`, port 3001), analytics oracle
(`@linkora/analytics-oracle`, port 4000) and mobile app (`@linkora/mobile`)
are optional for most changes; see [Getting Started](./GETTING_STARTED.md#component-quick-start-guides).

### 2.8 Run the TypeScript checks

```bash
pnpm typecheck
pnpm lint
pnpm test
```

---

## 3. Common errors

| Symptom                                                                                        | Cause                                                                                     | Fix                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `error: linker 'cc' not found` while building contracts                                        | No system C toolchain; Rust build scripts need a linker                                   | `sudo apt-get install -y build-essential`                                                                                                            |
| `rustc 1.xx is not supported by the following package: soroban-sdk@26.x requires rustc 1.91.0` | Rust toolchain older than the SDK's minimum                                               | `rustup update stable && rustup default stable`                                                                                                      |
| `pnpm build:contracts` prints `Rust/wasm32v1-none build skipped` and no `.wasm` appears        | The build script swallows the cargo error; usually the `wasm32v1-none` target is missing  | `rustup target add wasm32v1-none`, then run `cargo build --target wasm32v1-none --release --workspace` in `packages/contracts` to see the real error |
| `pnpm test` in `packages/contracts` prints `Cargo test skipped`                                | Same pattern: a failing `cargo test` is caught and hidden                                 | Run `cargo test -p linkora-contracts` in `packages/contracts` and read the actual failure                                                            |
| `pnpm: command not found`, or `ERR_PNPM_BAD_PM_VERSION`                                        | pnpm missing or a different major version                                                 | `corepack enable && corepack prepare pnpm@9.15.9 --activate`                                                                                         |
| `no such service: postgres-indexer`                                                            | Older docs used a service name that does not exist                                        | The Compose services are `postgres` and `redis`: `docker compose up -d postgres redis`                                                               |
| Indexer fails with `getaddrinfo ENOTFOUND postgres`                                            | `.env.example` uses the container hostname `postgres`, which only resolves inside Compose | When running the indexer on the host, set `DATABASE_URL=postgresql://linkora:linkora@localhost:5432/linkora`                                         |
| `Error: listen EADDRINUSE: address already in use :::3000`                                     | The indexer and the web app both default to port 3000                                     | Start the indexer with `PORT=3100` and point `NEXT_PUBLIC_INDEXER_URL` at it, as in step 2.6                                                         |
| `permission denied while trying to connect to the Docker daemon socket`                        | Your user is not in the `docker` group yet                                                | `sudo usermod -aG docker "$USER"`, then log out and back in (or `newgrp docker`)                                                                     |
| `stellar: command not found` after install                                                     | The binary is not on `PATH`                                                               | Re-run the Stellar CLI step from section 1; it installs to `/usr/local/bin`                                                                          |

---

## 4. First change walkthrough

This walks through adding one contract unit test, running it, and opening a
pull request. Use it as a template for your first real issue.

### 4.1 Pick an issue and branch

Comment on an issue to be assigned before you start, then:

```bash
git fetch upstream
git checkout -b test/<issue-number>-short-description upstream/main
```

### 4.2 Add a unit test

Contract unit tests live in
`packages/contracts/contracts/linkora-contracts/src/tests/`. Create
`src/tests/first_test.rs`:

```rust
//! Example first test: a new post starts with no likes.

use super::super::test::*;
use soroban_sdk::{testutils::Address as _, Address, Env, String};

#[test]
fn new_post_starts_with_zero_likes() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _treasury) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    assert_eq!(client.get_like_count(&post_id), 0);
}
```

Register it in `src/tests/mod.rs`:

```rust
pub mod first_test;
```

`setup_contract` (in `src/test.rs`) registers the contract and initialises it
with an admin, a treasury and a 0% fee. `env.mock_all_auths()` lets the test
skip real signatures.

### 4.3 Run just that test

```bash
cd packages/contracts
cargo test -p linkora-contracts --lib first_test
cargo fmt --all
```

**Check:** `test tests::first_test::new_post_starts_with_zero_likes ... ok`.

### 4.4 Commit and open a pull request

```bash
git add packages/contracts/contracts/linkora-contracts/src/tests/first_test.rs \
        packages/contracts/contracts/linkora-contracts/src/tests/mod.rs
git commit -m "test(contracts): cover like count of a new post"
git push -u origin HEAD
```

Open the pull request from your fork against `Epta-Node/Linkora-social`
`main`. In the description, put `Closes #<issue-number>`, say what changed,
and list the command you used to test it. Branch naming, commit style and the
PR checklist are in [CONTRIBUTING.md](../CONTRIBUTING.md).

---

## 5. Architecture map

### Who owns what

| Directory                   | Owns                                                                          |
| --------------------------- | ----------------------------------------------------------------------------- |
| `packages/contracts`        | Soroban smart contracts (Rust): profiles, posts, tips, pools, governance      |
| `packages/codegen`          | Generates TypeScript bindings from the compiled contract WASM                 |
| `packages/sdk`              | Typed TypeScript client for the contract, transaction queue, event subscriber |
| `packages/types`            | Shared TypeScript types and auth helpers                                      |
| `services/indexer`          | Reads contract events from Stellar RPC into PostgreSQL; serves REST/WebSocket |
| `services/dm-relay`         | End-to-end encrypted direct-message relay                                     |
| `services/analytics-oracle` | Computes analytics from indexed data and publishes them on-chain              |
| `apps/web`                  | Next.js web app                                                               |
| `apps/mobile`               | Expo / React Native app                                                       |
| `scripts/`                  | Setup, testnet deploy, release and contract cost measurement                  |
| `docs/`                     | Developer documentation, including this guide                                 |

### Data flow: contract to indexer to web

```mermaid
flowchart LR
    U[User wallet<br/>Freighter] -->|signs tx| W[apps/web<br/>apps/mobile]
    W -->|contract calls via| S[packages/sdk]
    S -->|XDR over Stellar RPC| C[packages/contracts<br/>Soroban contract]
    C -->|events| R[(Stellar RPC<br/>getEvents)]
    R -->|polled by| I[services/indexer]
    I --> P[(PostgreSQL)]
    I --> X[(Redis)]
    I -->|REST / WebSocket| W
    P -->|read by| O[services/analytics-oracle]
    O -->|publishes results| C
    W <-->|encrypted DMs| D[services/dm-relay]
    G[packages/codegen] -.->|bindings from WASM| S
```

Writes go straight from the app to the contract through the SDK. Reads for
feeds, search and profiles come from the indexer, which lags the chain by a few
ledgers. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the per-flow details.
