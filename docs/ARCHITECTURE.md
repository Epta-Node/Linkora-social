# Linkora System Architecture

This document describes the **component topology** and the **end-to-end data flow** for the Linkora SocialFi platform built on Stellar / Soroban.

---

## Table of Contents

1. [Component Overview](#1-component-overview)
2. [Package and Service Map](#2-package-and-service-map)
3. [Request Lifecycle](#3-request-lifecycle)
   - [3.1 Shared Pipeline Invariants](#31-shared-pipeline-invariants)
   - [3.2 Post Creation Flow](#32-post-creation-flow)
   - [3.3 Tip Flow](#33-tip-flow)
   - [3.4 Follow Flow](#34-follow-flow)
   - [3.5 Pool Deposit / Withdraw Flow](#35-pool-deposit--withdraw-flow)
   - [3.6 Analytics Oracle Flow](#36-analytics-oracle-flow)
   - [3.7 DM Relay Flow](#37-dm-relay-flow)
   - [3.8 Mini App Bridge Flow](#38-mini-app-bridge-flow)
4. [Error Paths and Retry Logic](#4-error-paths-and-retry-logic)
5. [Eventual Consistency Guarantees](#5-eventual-consistency-guarantees)
6. [Authentication](#6-authentication)

---

## 1. Component Overview

```
┌────────────────────────────────────────────────────────────────────────────┐
│  Soroban Smart Contracts  (packages/contracts)                             │
│  Profiles · Posts · Tips · Pools · Governance · Moderation                │
│  Token Factory · Vesting · Referral · Multicall                           │
└──────┬──────────────────────────┬─────────────────────────────────────────┘
       │ contract calls (XDR)     │ events (Stellar RPC getEvents)
       ▼                          ▼
┌─────────────────────┐  ┌───────────────────────────────────────────────┐
│  SDK (packages/sdk) │  │  Indexer (services/indexer)                   │
│  LinkoraClient      │  │  PostgreSQL · Redis cache · full-text search  │
│  TransactionQueue   │  │  REST API · WebSocket                          │
│  EventSubscriber    │  └──────────────┬────────────────────────────────┘
│  FeeEstimator       │                 │
│  Multicall          │                 │  REST / WebSocket
│  Mini-app validator │                 │
└──────┬──────────────┘                 ▼
       │                  ┌─────────────────────────────────────────────┐
       └─────────────────►│  Web (apps/web) · Mobile (apps/mobile)      │
                          │  Next.js 15 · Expo / React Native           │
                          └──────────┬──────────────────────────────────┘
                                     │
                    ┌────────────────┴────────────────┐
                    ▼                                 ▼
      ┌─────────────────────────┐     ┌──────────────────────────────────┐
      │  DM Relay               │     │  Analytics Oracle                │
      │  (services/dm-relay)    │     │  (services/analytics-oracle)     │
      │  E2EE WebSocket relay   │     │  Aggregates on-chain stats,      │
      │  X25519 + ChaCha20      │     │  submits signed attestations     │
      │  PostgreSQL · Redis     │     │  back to the contract            │
      └─────────────────────────┘     └──────────────────────────────────┘
                                                │
                              ┌─────────────────┘
                              │ verify_analytics_attestation (XDR)
                              ▼
                    Soroban Contract (on-chain)
```

---

## 2. Package and Service Map

| Package / Service            | Language                | Responsibility                                                                              |
| ---------------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| `packages/contracts`         | Rust                    | On-chain logic: profiles, posts, tips, pools, governance, moderation                        |
| `packages/contracts` — token-factory | Rust            | Deploys SEP-41 creator tokens                                                               |
| `packages/contracts` — vesting | Rust                  | Time-locked token vesting schedules                                                         |
| `packages/contracts` — referral | Rust                 | On-chain referral tracking and reward splits                                                |
| `packages/contracts` — multicall | Rust                | Batches multiple contract calls in a single transaction                                     |
| `packages/sdk`               | TypeScript              | Typed contract client, `TransactionQueue`, `LinkoraEventSubscriber`, `FeeEstimator`, multicall, offline queue, mini-app manifest validator |
| `packages/types`             | TypeScript              | Shared type definitions, `StellarSig` auth helpers, rate-limit env types                   |
| `packages/codegen`           | TypeScript              | Generates SDK bindings from ABI JSON                                                        |
| `services/indexer`           | TypeScript / Node       | Polls `getEvents`, ingests into PostgreSQL, serves REST + WebSocket API with Redis cache and full-text search; gossip replication and state-root verification. Ships a GraphQL schema (`src/graphql/schema.ts`) and webhook subscription routes (`/api/webhooks`, migration 024) ahead of their dispatch wiring — neither is a live query path yet |
| `services/dm-relay`          | TypeScript / Node       | Transport-only E2EE DM relay (X25519 + ChaCha20-Poly1305); never decrypts message content  |
| `services/analytics-oracle`  | TypeScript / Node       | Aggregates creator tips and social stats from the indexer database, submits signed attestations to the contract, serves earnings / leaderboard / admin REST routes, and records integrity checksums |
| `apps/web`                   | TypeScript / Next.js 15 | Web frontend with PWA support, Storybook, Playwright E2E                                    |
| `apps/mobile`                | TypeScript / Expo       | React Native mobile app with mini-app host bridge, biometric signer, offline sync, i18n    |

---

## 3. Request Lifecycle

### 3.1 Shared Pipeline Invariants

All user-initiated write flows share the same indexer ingestion path
(`services/indexer/src/pipeline.ts`):

1. **Exactly-once ingest** — every RPC event is inserted into `raw_events`
   with `ON CONFLICT (ledger_sequence, event_index) DO NOTHING`.
2. **Atomic batch** — the raw insert, domain projection
   (`posts` / `follows` / `tips` / `pools`), cursor advance, and
   `raw_events.processed_at` stamp all execute inside a **single PostgreSQL
   transaction**. Either everything commits or nothing does.
3. **Idempotent domain handlers** — every handler (`handlePostCreated`,
   `handleTip`, `handleFollow`, `handlePoolDeposit`, …) uses
   `ON CONFLICT DO NOTHING` or `INSERT … ON CONFLICT DO UPDATE` so replaying
   the same event is safe.
4. **Redis cache invalidation** — after each committed batch the indexer
   invalidates affected Redis cache keys so subsequent REST reads reflect
   the new state within one TTL cycle.
5. **WebSocket fanout** — after each committed batch the indexer emits
   a `BusEvent` onto an in-process `EventBus`; `ws.ts` fans it out as
   `{ type, payload }` JSON frames to authenticated WebSocket clients.
6. **Webhook subscriptions** — webhook endpoints can be registered and
   deactivated through `POST/DELETE /api/webhooks` (backed by migration 024).
   Dispatching committed events to subscriber URLs is **not yet implemented** —
   the pipeline currently only persists subscriptions.
7. **Adaptive polling** — the stream layer uses a token-bucket rate limiter
   and an `AdaptivePoll` that speeds up under load and backs off when the
   RPC returns empty pages.

---

### 3.2 Post Creation Flow

```mermaid
sequenceDiagram
    actor User
    participant Wallet as Freighter / WalletConnect
    participant SDK as LinkoraClient (SDK)
    participant RPC as Stellar Soroban RPC
    participant Contract as Linkora Contract
    participant Indexer as Indexer (stream + pipeline)
    participant Cache as Redis Cache
    participant DB as PostgreSQL
    participant WS as Indexer WebSocket
    participant Frontend as Web / Mobile

    User->>Wallet: Sign "Create Post" action
    Wallet-->>SDK: Ed25519 signature (XDR)

    SDK->>RPC: simulateTransaction (TransactionQueue)
    RPC-->>SDK: simulation result + resource fee

    SDK->>RPC: sendTransaction (signed XDR)
    RPC-->>SDK: txHash, status=PENDING

    loop Poll until finalized (≤30 s timeout)
        SDK->>RPC: getTransaction(txHash)
        RPC-->>SDK: status (PENDING | SUCCESS | FAILED)
    end

    Note over RPC,Contract: Soroban executes contract::create_post()
    Contract-->>RPC: emits PostCreated { id, author } event

    Note over Indexer: getEvents polling loop (AdaptivePoll)
    Indexer->>RPC: getEvents(contractId, cursor, limit=100)
    RPC-->>Indexer: [ PostCreated { id, author, ledger } ]

    Note over Indexer,DB: Single atomic transaction
    Indexer->>DB: INSERT INTO raw_events … ON CONFLICT DO NOTHING
    Indexer->>DB: INSERT INTO posts (id, author, content, …) ON CONFLICT DO NOTHING
    Indexer->>DB: UPDATE indexer_cursor SET processed_cursor = ledger
    DB-->>Indexer: COMMIT

    Indexer->>Cache: Invalidate posts feed cache keys
    Indexer->>WS: EventBus.emit(PostCreated)
    WS-->>Frontend: { type: "PostCreated", payload: { id, author } }

    Frontend->>Indexer: GET /api/posts?limit=20  (REST poll fallback)
    Indexer->>Cache: Cache hit? Return cached response
    Cache-->>Indexer: miss → query DB
    Indexer->>DB: SELECT … FROM posts ORDER BY created_at DESC
    DB-->>Indexer: rows
    Indexer-->>Frontend: { posts: [ … ] }

    Frontend-->>User: Feed updates with new post
```

**Key notes:**

- The SDK's `TransactionQueue` serialises concurrent writes from the same
  source account — it re-fetches the account sequence number before each
  submission so two parallel calls do not collide.
- Post `content` reaches the indexer through the event payload (with a
  contract-state fetch as fallback — see `handlers/post.ts`); the indexer does
  not fetch IPFS. Authors can additionally anchor an off-chain content hash
  (e.g. a digest binding an IPFS CID) via `set_post_content_hash`, stored
  under a parallel key so older posts read back unchanged.
- If the WebSocket connection is absent or the client misses a frame, the
  next REST poll will catch up.

---

### 3.3 Tip Flow

```mermaid
sequenceDiagram
    actor Tipper
    participant Wallet as Freighter / WalletConnect
    participant SDK as LinkoraClient (SDK)
    participant TokenContract as SAC Token Contract
    participant RPC as Stellar Soroban RPC
    participant Contract as Linkora Contract
    participant Indexer as Indexer (pipeline)
    participant DB as PostgreSQL
    participant WS as Indexer WebSocket
    participant Frontend as Web / Mobile

    Tipper->>Wallet: Approve "Send Tip" (amount, token)
    Wallet-->>SDK: signature

    Note over SDK,TokenContract: Step 1 — token allowance
    SDK->>RPC: simulateTransaction(token::increase_allowance)
    RPC-->>SDK: simulation OK
    SDK->>RPC: sendTransaction(allowance XDR)
    RPC-->>SDK: allowance txHash PENDING → SUCCESS

    Note over SDK,Contract: Step 2 — tip call
    SDK->>RPC: simulateTransaction(linkora::tip)
    RPC-->>SDK: simulation OK + resource fee
    SDK->>RPC: sendTransaction(tip XDR)
    RPC-->>SDK: txHash PENDING

    loop Poll until finalized
        SDK->>RPC: getTransaction(txHash)
        RPC-->>SDK: status
    end

    Contract-->>RPC: emits Tip { tipper, post_id, amount, fee } event

    Note over Indexer: getEvents polling loop
    Indexer->>RPC: getEvents(contractId, cursor)
    RPC-->>Indexer: [ Tip { tipper, post_id, amount, fee, ledger } ]

    Note over Indexer,DB: Single atomic transaction
    Indexer->>DB: INSERT INTO raw_events … ON CONFLICT DO NOTHING
    Indexer->>DB: INSERT INTO tips (tx_hash, tipper, post_id, amount, fee, …) ON CONFLICT (tx_hash) DO NOTHING
    Indexer->>DB: UPDATE posts SET tip_total = tip_total + amount WHERE id = post_id
    Indexer->>DB: UPDATE indexer_cursor …
    DB-->>Indexer: COMMIT

    Indexer->>WS: EventBus.emit(Tip)
    WS-->>Frontend: { type: "Tip", payload: { post_id, tipper, amount } }

    Frontend-->>Tipper: Transaction hash + explorer link shown
    Frontend-->>Frontend: Post tip_total counter incremented optimistically
```

**Key notes:**

- The protocol fee is a governance-set `fee_bps` value (0–10_000 BPS, capped by
  `MAX_FEE_BPS`): `math::split_fee` divides each tip into a treasury fee and an
  author amount, and only the author amount increments `post.tip_total`.
- The allowance step uses a separate SAC (`stellarAssetContractId`) for
  whichever token is being tipped.
- `tips` deduplication is keyed on `tx_hash` so network-level retries never double-count.
- There is a per-tipper, per-post, per-token cooldown enforced on-chain via a
  temporary-storage ledger watermark
  (`Error(Contract, #126)` / `TipCooldownActive`). The web frontend maps this
  to a readable message with `classifyTipError` (`apps/web/src/lib/tipValidation.ts`).

---

### 3.4 Follow Flow

```mermaid
sequenceDiagram
    actor Follower
    participant Wallet as Freighter / WalletConnect
    participant SDK as LinkoraClient (SDK)
    participant RPC as Stellar Soroban RPC
    participant Contract as Linkora Contract
    participant Indexer as Indexer (pipeline)
    participant DB as PostgreSQL
    participant WS as Indexer WebSocket
    participant NotifSvc as Notification Service
    participant Frontend as Web / Mobile

    Follower->>Wallet: Sign "Follow" action
    Wallet-->>SDK: signature

    SDK->>RPC: simulateTransaction(linkora::follow)
    RPC-->>SDK: simulation OK
    SDK->>RPC: sendTransaction(follow XDR)
    RPC-->>SDK: txHash PENDING

    loop Poll until finalized
        SDK->>RPC: getTransaction(txHash)
        RPC-->>SDK: status
    end

    Contract-->>RPC: emits Follow { follower, followee } event

    Note over Indexer: getEvents polling loop
    Indexer->>RPC: getEvents(contractId, cursor)
    RPC-->>Indexer: [ Follow { follower, followee, ledger } ]

    Note over Indexer,DB: Single atomic transaction
    Indexer->>DB: INSERT INTO raw_events … ON CONFLICT DO NOTHING
    Indexer->>DB: INSERT INTO follows (follower, followee, created_at) ON CONFLICT DO NOTHING
    Indexer->>DB: followers / following rows + profile counters (trigger-maintained)
    Indexer->>DB: UPDATE indexer_cursor …
    DB-->>Indexer: COMMIT

    Indexer->>NotifSvc: notify followee of new follower
    NotifSvc-->>DB: INSERT INTO notifications …

    Indexer->>WS: EventBus.emit(Follow)
    WS-->>Frontend: { type: "Follow", payload: { follower, followee } }

    Frontend->>Indexer: GET /api/follows/:address/followers
    Indexer->>DB: SELECT follower FROM follows WHERE followee = :address
    DB-->>Indexer: rows
    Indexer-->>Frontend: { followers: [ … ] }

    Frontend-->>Follower: Follow count updates
```

**Key notes:**

- `follows` uses `ON CONFLICT (follower, followee) DO NOTHING` — replaying
  a Follow event never creates a duplicate edge.
- An `Unfollow` event (`handleUnfollow`) issues `DELETE FROM follows WHERE
  follower = $1 AND followee = $2` and is idempotent.
- The directional follow graph is maintained by PostgreSQL triggers, not a
  scheduled refresh: writes to `follows` propagate into the `followers` /
  `following` paging tables and the profile `follower_count` /
  `following_count` counters (migration 029). Social-graph and feed fanout
  queries read those projections.
- `NotificationService` fires asynchronously; a failure there does **not**
  roll back the follow record.

---

### 3.5 Pool Deposit / Withdraw Flow

```mermaid
sequenceDiagram
    actor Member
    participant Wallet as Freighter / WalletConnect
    participant SDK as LinkoraClient (SDK)
    participant TokenContract as SAC Token Contract
    participant RPC as Stellar Soroban RPC
    participant Contract as Linkora Contract
    participant Indexer as Indexer (pipeline)
    participant DB as PostgreSQL
    participant WS as Indexer WebSocket
    participant Frontend as Web / Mobile

    Member->>Wallet: Sign "Deposit to Pool" (pool_id, amount, token)
    Wallet-->>SDK: signature

    Note over SDK,TokenContract: Token allowance (same as tip flow)
    SDK->>RPC: simulateTransaction(token::increase_allowance)
    RPC-->>SDK: simulation OK
    SDK->>RPC: sendTransaction(allowance XDR)
    RPC-->>SDK: SUCCESS

    Note over SDK,Contract: Pool deposit call
    SDK->>RPC: simulateTransaction(linkora::pool_deposit)
    RPC-->>SDK: simulation OK + resource fee
    SDK->>RPC: sendTransaction(deposit XDR)
    RPC-->>SDK: txHash PENDING

    loop Poll until finalized
        SDK->>RPC: getTransaction(txHash)
        RPC-->>SDK: status
    end

    Contract-->>RPC: emits PoolDeposit { depositor, pool_id, token, amount } event

    Note over Indexer: getEvents polling loop
    Indexer->>RPC: getEvents(contractId, cursor)
    RPC-->>Indexer: [ PoolDeposit { … } ]

    Note over Indexer,DB: Single atomic transaction
    Indexer->>DB: INSERT INTO raw_events … ON CONFLICT DO NOTHING
    Indexer->>DB: UPDATE pools SET balance = balance + amount WHERE id = pool_id
    Indexer->>DB: INSERT INTO pool_members … ON CONFLICT DO UPDATE
    Indexer->>DB: UPDATE indexer_cursor …
    DB-->>Indexer: COMMIT

    Indexer->>WS: EventBus.emit(PoolDeposit)
    WS-->>Frontend: { type: "PoolDeposit", payload: { pool_id, amount } }

    Frontend-->>Member: Pool balance updates in real time
```

**Key notes:**

- `PoolCreated` and `PoolAdminAdded/Removed` events are handled by the same
  `handlePool*` family; each is idempotent.
- The contract enforces the withdrawal threshold and admin list on-chain.
- Pool member records are tracked in `pool_members` (migration 030).
- Pool analytics (TVL history, deposit counts) are served from PostgreSQL
  aggregates by `GET /api/pools/:id/analytics`.

---

### 3.6 Analytics Oracle Flow

The analytics oracle (`services/analytics-oracle`) reads the indexer's projected
domain tables (`posts`, `tips`, `follows`) over PostgreSQL, aggregates creator
statistics per ledger window, and posts both window aggregates and signed
per-creator attestations to the Linkora contract. The contract verifies the
signature against the registered oracle public key and stores a nullifier for
each report hash, preventing replay. Before attesting, the oracle re-runs an
integrity checksum over the same tables and records the outcome in its own
`oracle_integrity_checks` table.

```mermaid
sequenceDiagram
    participant Oracle as Analytics Oracle (cron)
    participant RPC as Stellar Soroban RPC
    participant IndexerDB as Indexer PostgreSQL (posts · tips · follows)
    participant OracleDB as Oracle PostgreSQL
    participant Contract as Linkora Contract
    participant Cache as Attestation Cache

    Note over Oracle: Scheduled cron window opens (WINDOW_LEDGERS cadence)

    Oracle->>IndexerDB: fetchCreatorStats(window_start..window_end)
    IndexerDB-->>Oracle: creator aggregate rows (tips, posts, follower delta)

    Oracle->>OracleDB: Stage window aggregates
    OracleDB-->>Oracle: stored rows

    Note over Oracle: Integrity checksum — recompute control totals from indexer rows
    Oracle->>IndexerDB: Recompute aggregates (creator count, totals, checksum)
    IndexerDB-->>Oracle: recomputed rows
    Oracle->>Oracle: verifyWindowIntegrity(storedRows, recomputedRows)
    Oracle->>OracleDB: Record outcome in oracle_integrity_checks

    alt Integrity check fails
        Oracle->>Oracle: Log mismatch, skip attestation, alert
    else Integrity check passes
        Oracle->>Oracle: encodeReport(stats) → deterministic payload bytes
        Oracle->>Oracle: sign(reportHash, oracleKeypair) → Ed25519 signature
        Oracle->>Cache: Check attestation cache (deduplicate within TTL)
        alt Already attested this window
            Oracle->>Oracle: Skip submission (idempotent)
        else
            Oracle->>RPC: simulateTransaction(contract::verify_analytics_attestation)
            RPC-->>Oracle: simulation OK
            Oracle->>RPC: sendTransaction(attestation XDR)
            RPC-->>Oracle: txHash PENDING → SUCCESS
            Oracle->>Cache: Store attestation hash in cache
            Oracle->>OracleDB: Record cron run state (CronRecoveryScheduler)
        end
    end
```

**Key notes:**

- The oracle never modifies social state — its only contract interactions are
  window-aggregate postings and `verify_analytics_attestation` submissions.
- Integrity checksums (`integrity-checksum.ts`) recompute control totals
  (creator count, total tips, total posts, follower delta, unique tippers,
  plus a canonical SHA-256 digest) over the indexer's `posts` / `tips` /
  `follows` tables and compare them with the stored aggregates before anything
  is attested. Results are recorded in `oracle_integrity_checks` for both
  `window_processing` and `daily_creator_stats` run types.
- On-chain aggregate payloads embed the active window label
  (`AGGREGATION_CONTRACT_WINDOW`, e.g. `total_posts_24h` / `total_tips_7d`)
  so consumers never have to infer the period from the field suffix.
- The `AttestationCache` (in-memory LRU, sized by `ATTESTATION_CACHE_MAX_SIZE`
  and `ATTESTATION_CACHE_TTL_MS`) prevents duplicate on-chain submissions and
  is re-scoped each window so stale attestations are dropped.
- `CronRecoveryScheduler` persists run state to PostgreSQL so a restarted
  oracle does not re-attest completed windows; daily creator stats run on the
  `DAILY_STATS_CRON` schedule.
- Attestation submission (`submitter.ts`) retries transient network and RPC
  failures with backoff, but never retries a failed simulation — an invalid
  transaction cannot succeed on retry.
- The oracle also serves its own REST API: `/health`, earnings, leaderboard,
  and `ADMIN_SECRET`-protected admin routes (`src/routes/`).

---

### 3.7 DM Relay Flow

The DM relay (`services/dm-relay`) is a **transport-only** service. It never
decrypts message content. All messages are encrypted client-side using
X25519 key agreement and ChaCha20-Poly1305 AEAD before being sent to the
relay, either over WebSocket or via the REST `POST /messages` route — both
paths share the same persistence, idempotency, and delivery machinery.

```mermaid
sequenceDiagram
    actor Sender
    actor Recipient
    participant SenderApp as Sender App (SDK crypto)
    participant RelayWS as DM Relay (WebSocket)
    participant RelayDB as Relay PostgreSQL
    participant OfflineQ as Offline Queue (Redis or in-memory)
    participant RecipientApp as Recipient App (SDK crypto)

    Note over SenderApp: Derive shared secret via X25519(senderPriv, recipientPub)
    SenderApp->>SenderApp: encrypt(plaintext, sharedSecret) → ciphertext + nonce

    SenderApp->>RelayWS: WS connect + auth frame { address, timestamp, signature }
    RelayWS->>RelayWS: Verify StellarSig auth

    SenderApp->>RelayWS: { action: "send", to: recipientAddr, ciphertext, nonce }
    RelayWS->>RelayDB: INSERT INTO dm_messages (idempotency_key, sender, recipient, ciphertext, nonce)
    Note over RelayDB: ON CONFLICT (idempotency_key) DO NOTHING — deduplicates retries

    alt Recipient connected
        RelayWS-->>RecipientApp: { action: "message", from: senderAddr, ciphertext, nonce }
        RelayWS->>RelayDB: Mark message as delivered
    else Recipient offline
        RelayWS->>OfflineQ: Enqueue { recipient, messageId } for delivery on reconnect
    end

    Note over RecipientApp: On (re)connect, relay drains offline queue
    RecipientApp->>RelayWS: WS connect + auth
    RelayWS->>OfflineQ: Dequeue pending messages for recipient
    RelayWS-->>RecipientApp: Deliver queued ciphertext frames

    RecipientApp->>RecipientApp: decrypt(ciphertext, nonce, sharedSecret) → plaintext
```

**Key notes:**

- The relay has no access to plaintext — ciphertext is passed through opaquely.
- DM key registration (the recipient's X25519 public key) is stored in the
  indexer's `dm_keys` table (`migration 015`), not in the relay.
- Idempotency is enforced per `(idempotency_key, sender)` (relay migration
  `002_scope_idempotency_by_sender`) to prevent double delivery on client retries.
- Conversation history is served over REST: `GET /messages/conversation/:conversationId`
  and its `/history` variant require authenticating as one of the conversation's
  participants, and paginate on the monotonic `seq` column added by relay
  migration `006_conversation_history_seq`.
- Delivery and read receipts (`receipts.ts`) are routed back to the sender's
  WebSocket connections; pending acknowledgements are tracked for 24 h per message.
- Typing indicators (`typing-session.ts`) expire after 6 s and are rate-limited
  (`typing-rate-limit.ts`).
- Transient delivery failures are retried with capped exponential backoff
  (`delivery-retry.ts`: 5 attempts, 250 ms base, 8 s cap by default).
- Every connection, send, queue, delivery, and receipt log line carries a
  correlation trace ID (`tracing.ts`, `docs/dm-relay/TRACING.md`).
- The offline queue is Redis-backed in production (`RedisOfflineQueue`) and
  falls back to an in-memory queue in development (`InMemoryOfflineQueue`).
- Presence tracking (`presence.ts`) lets the relay check whether a recipient
  is connected before enqueuing.
- TTL expiry (`jobs/purgeTtl.ts`, relay migration `003_ttl_expiry`) removes
  messages older than the configured retention window from the relay database.

---

### 3.8 Mini App Bridge Flow

Mini apps run as web content inside a host-controlled WebView. The host
(`apps/mobile/mini-apps/bridge.ts`) injects a typed bridge that gate-checks
each call against the permissions declared in the app's manifest.

```mermaid
sequenceDiagram
    participant MiniApp as Mini App (WebView JS)
    participant Bridge as Host Bridge (bridge.ts)
    participant Permissions as Permission Gate
    participant WalletCtx as WalletContext
    participant ConfirmUI as Confirm Sheet (UI)
    participant SDK as LinkoraClient (SDK)
    participant RPC as Stellar Soroban RPC

    MiniApp->>Bridge: linkora.tip.send({ recipient, amount, asset })

    Bridge->>Permissions: hasPermission(manifest, "tip.send")
    alt Permission denied
        Permissions-->>Bridge: false
        Bridge-->>MiniApp: Error("permission denied: tip.send")
    else Permission granted
        Permissions-->>Bridge: true
        Bridge->>WalletCtx: getConnectedAddress()
        WalletCtx-->>Bridge: G... address

        Bridge->>ConfirmUI: Show TipConfirmSheet { recipient, amount, asset }
        Note over ConfirmUI: User reviews and confirms (or cancels)
        alt User cancels
            ConfirmUI-->>Bridge: cancelled
            Bridge-->>MiniApp: Error("user cancelled")
        else User confirms
            ConfirmUI-->>Bridge: confirmed
            Bridge->>SDK: client.tip({ tipper, recipient, amount, asset })
            SDK->>RPC: simulateTransaction + sendTransaction
            RPC-->>SDK: txHash
            SDK-->>Bridge: { txHash }
            Bridge-->>MiniApp: { txHash, recipient, amount, asset }
        end
    end
```

**Key notes:**

- Every privileged bridge call (`wallet.sign`, `wallet.signTransaction`,
  `tip.send`, `post.create`) requires explicit user confirmation in a
  host-rendered sheet — the mini app cannot bypass the confirmation UI.
- The bridge version and supported methods are reported by the
  `linkora.bridge.version` handler, which requires no permission (see
  [`docs/mini-apps/BRIDGE_VERSIONING.md`](./mini-apps/BRIDGE_VERSIONING.md)).
  Mini apps negotiate capabilities against the declared version.
- Manifests are validated against the published JSON schema
  (`docs/mini-apps/manifest.schema.json`) before an app is loaded.
- `profile.read` and `wallet.getAddress` calls are non-destructive and do not
  require a confirmation sheet, but are still permission-gated.

---

## 4. Error Paths and Retry Logic

### 4.1 Transaction submission failures

| Failure point                             | Behaviour                                                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `simulateTransaction` returns error       | `SimulationError` thrown by `TransactionQueue`; SDK caller receives typed error, no state change on-chain.                                         |
| `sendTransaction` → network timeout       | `NetworkError`; the caller should retry with the **same signed XDR** — the contract is idempotent via Soroban's sequence-number replay protection. |
| `getTransaction` poll timeout (30 s)      | SDK throws; frontend shows "Transaction timed out — check Stellar Explorer" and presents the hash.                                                 |
| Contract error (e.g. `TipCooldownActive`) | `Error(Contract, #N)` surfaces through `simulateTransaction`; the SDK's `classifyTipError` / `classifyError` maps it to a human-readable string.   |
| Token allowance insufficient              | Soroban simulation fails before broadcast; UI shows "approve token spending first".                                                                |

### 4.2 Indexer stream failures

| Failure point                                 | Behaviour                                                                                                                                                                                           |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stellar RPC returns 429 Too Many Requests     | Exponential backoff with jitter inside `stream.ts`; the same cursor window is re-fetched — no events are dropped.                                                                                   |
| RPC returns 5xx / network timeout             | `StreamCircuitBreaker` counts consecutive failures; after `threshold` trips (default 5) the circuit opens and the poller pauses for `probeIntervalMs` (default 60 s) before attempting a probe.     |
| Gap detected (ledger jump > 1)                | `detectGap()` fires; the `BackfillCoordinator` fetches the missing ledger range before processing the current batch.                                                                                |
| PostgreSQL transaction serialization conflict | Pipeline retries up to `maxRetries` (default 3) with exponential backoff before placing the batch on the dead-letter queue.                                                                         |
| Dead-letter queue non-empty                   | `deadLetterEventsTotal` Prometheus counter increments; an on-call alert fires. The indexer continues processing subsequent batches — the missed events must be manually replayed from `raw_events`. |

### 4.3 WebSocket delivery failures

| Failure point                                                  | Behaviour                                                                                                            |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Client send queue full (default 256 frames)                    | Head-drop: the oldest undelivered frame is discarded; `droppedFrames` counter increments.                            |
| Client accumulates > 1024 dropped frames                       | Connection is terminated (code 1008); client should reconnect and re-sync via REST.                                  |
| Client never sends `auth` frame (when `WS_AUTH_REQUIRED=true`) | Connection closed with code 1008 after `authDeadlineMs` (`WS_AUTH_TIMEOUT_MS`, default 10 s).                       |

### 4.4 DM relay failures

| Failure point                        | Behaviour                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Recipient offline at send time       | Message enqueued in `OfflineQueue` (Redis or in-memory); delivered on recipient reconnect.                  |
| Redis offline queue unavailable      | Falls back to in-memory queue; messages may be lost on relay restart — alerts fire on Redis connection loss. |
| Duplicate send (client retry)        | `ON CONFLICT (idempotency_key, sender) DO NOTHING` prevents double delivery.                                |
| Transient delivery failure           | Retried with capped exponential backoff (`delivery-retry.ts`); exhaustion is logged with the message trace ID. |
| Auth failure                         | Connection rejected immediately; sender receives close code 1008.                                           |

### 4.5 Analytics oracle failures

| Failure point                        | Behaviour                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Integrity check mismatch             | Attestation skipped; mismatch logged and alerted; cron window marked failed in `CronRecoveryScheduler`.     |
| Attestation transaction failure      | `submitter.ts` retries up to configured limit with backoff; failed windows are recorded for manual review.   |
| Duplicate attestation attempt        | `AttestationCache` deduplicates within TTL; contract also rejects replayed nullifiers on-chain.             |

### 4.6 Frontend resilience

- **Optimistic updates** — the feed applies writes locally before the
  WebSocket echo arrives, using `optimisticStore.ts`. If the transaction
  ultimately fails, the optimistic update is rolled back.
- **REST fallback** — if the WebSocket is disconnected, the frontend falls
  back to periodic REST polling (`GET /api/posts`, `GET /api/follows`, etc.).
- **Offline sync** — the mobile app (`utils/sync.ts`) persists a local SQLite
  cache and syncs with the indexer when connectivity is restored.
- **Error boundary** — `ErrorBoundary.tsx` catches unhandled render errors
  and shows a recovery UI without crashing the whole app.

---

## 5. Eventual Consistency Guarantees

Linkora is **eventually consistent** between on-chain state and what the
frontend displays.

| Layer                            | Latency                                              | Guarantee                                                                                                    |
| -------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Soroban transaction finalization | ~5–10 s on Testnet (1 ledger ≈ 5 s)                  | Hard finality — once `SUCCESS`, the state change is irreversible.                                            |
| Indexer polling to DB commit     | `minPollMs` (100 ms) to `maxPollMs` (5 s) + DB write | At-least-once delivery into `raw_events`; exactly-once projection into domain tables via idempotent upserts. |
| Redis cache invalidation         | Immediate after DB commit                            | Cache entries invalidated synchronously; subsequent reads reflect new state within one TTL cycle.            |
| WebSocket fanout to frontend     | < 100 ms after DB commit (in-process bus)            | At-most-once per frame (head-drop under backpressure); clients must tolerate gaps and re-sync via REST.      |
| REST poll fallback               | Configurable poll interval (default 30 s)            | Eventually consistent; stale reads possible up to one poll interval.                                         |
| Notification delivery            | Async after DB commit                                | Best-effort; a notification service failure does not roll back the domain write.                             |
| Analytics oracle attestation     | One cron window (default 1,000 ledgers ≈ 1.4 h)     | Attestations are on-chain after the oracle's window closes and integrity check passes.                       |
| DM relay delivery                | Near-real-time when both parties connected; queued otherwise | At-least-once to the relay DB; at-most-once WebSocket delivery to the recipient per session.         |

---

## 6. Authentication

### 6.1 On-chain (Soroban)

All writes to the contract are authorized by an **Ed25519 Stellar keypair**
embedded in the transaction's `auth_entries`. Soroban's native authorization
framework validates the signature on-chain; there is no separate API key.

### 6.2 Indexer REST API (StellarSig v1)

Protected indexer endpoints use the `StellarSig` scheme:

```
Authorization: StellarSig <base64(JSON { address, timestamp, signature })>
```

The signature covers `v1:{METHOD}:{canonicalPath}:{address}:{timestamp}:{bodyHash}`.
The server verifies in order: header format → timestamp freshness (≤30 s) →
Ed25519 signature.

### 6.3 Indexer WebSocket

When `WS_AUTH_REQUIRED=true`, the first frame from a new connection must be:

```json
{ "action": "auth", "address": "G...", "timestamp": 1735689600000, "signature": "<base64>" }
```

The signature covers `WS:AUTH:{address}:{timestamp}`. Replay protection is
provided by the ±30 s timestamp window.

### 6.4 DM Relay WebSocket

The relay uses the same `StellarSig` scheme for the initial auth frame.
The relay validates the signature but never associates it with message
plaintext — the auth address is used only to route offline-queued messages
to the correct recipient on reconnect. Incoming trace/request ID headers are
resolved as correlation IDs across connection, delivery, queue, and receipt
logs (`tracing.ts`); see
[`docs/dm-relay/TRACING.md`](./dm-relay/TRACING.md).

### 6.5 SDK credentials

`packages/types/src/auth.ts` exports `buildAuthMessage` and
`canonicalizeAuthPath` — the canonical client-side implementation shared by
all first-party consumers. See [`docs/MIGRATION_AUTH_V1.md`](./MIGRATION_AUTH_V1.md)
for a self-contained reference.

### 6.6 Analytics Oracle

The oracle signs attestations with a dedicated Ed25519 keypair loaded through
the secrets backend (`SECRETS=env:ORACLE_PRIVATE_KEY_HEX`, or a `file://`
hex path). The contract stores named oracle public keys — registered and
rotated admin-only via `register_oracle` / `rotate_oracle` — and
`verify_analytics_attestation` rejects any report signed by another key or
whose report-hash nullifier has already been spent.

---

_For contract function signatures, storage layout, and event schema, see
[`docs/CONTRACT_API.md`](./CONTRACT_API.md).  
For the indexer REST API, see
[`docs/api/indexer.openapi.yaml`](./api/indexer.openapi.yaml).  
For the DM relay protocol, see [`docs/dm-relay/PROTOCOL.md`](./dm-relay/PROTOCOL.md).  
For the mini-app bridge API, see [`docs/mini-apps/BRIDGE_API.md`](./mini-apps/BRIDGE_API.md).  
For the WebSocket protocol, see `services/indexer/src/ws.ts`._
