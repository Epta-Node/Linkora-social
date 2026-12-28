# Linkora API Reference

> **Scope note.** This document covers indexer HTTP authentication, the Soroban contract
> storage layout, and the generated contract reference below. The functions and events
> sections are rendered from the Rust doc comments in `packages/contracts` by
> `packages/codegen/generate-contract-docs.ts` — regenerate with `pnpm contract-docs` and
> never edit them by hand; document the contract source instead. Generation fails when a
> public contract function or event has no doc comment, so the reference cannot drift from
> the implementation.

---

## Table of Contents

1. [Stellar HTTP Authentication (v1)](#1-stellar-http-authentication-v1)
2. [Soroban Storage Layout](#2-soroban-storage-layout)
   - [Contract Version Metadata](#22-contract-version-metadata)
   - [Contract Error Codes](#contract-error-codes)
   - [Contract Functions and Events (generated)](#contract-functions-and-events-generated)
3. [The Signed Message](#3-the-signed-message)
4. [Canonical Path](#4-canonical-path)
5. [Body Hash](#5-body-hash)
6. [The Authorization Header](#6-the-authorization-header)
7. [Verification Order and Error Codes](#7-verification-order-and-error-codes)
8. [Worked Example](#8-worked-example)
9. [Protected Endpoints](#9-protected-endpoints)
10. [Known Limitations of v1](#10-known-limitations-of-v1)

---

## 2. Soroban Storage Layout

The contract uses typed `StorageKey` values for persistent and temporary domain data. Instance
storage is reserved for counters, configuration, roles, pause flags, and contract state.

```text
┌──────────────────────── Instance storage ────────────────────────┐
│ POST_CT  PROFILE_CREATED_CT  ADMIN  TREASURY  FEE_BPS  INIT     │
│ TIP_CD_W  R_USERS  RENT_BPS  MOD_SL_B  CT_STATE  ROLES          │
│ PAUSED  P_MASK  APL_CFG  APL_CT  upgrade state in CT_STATE      │
└─────────────────────────────────────────────────────────────────┘
                                   │
        ┌──────────────────────────┴──────────────────────────┐
        ▼                                                     ▼
┌── Persistent Storage ──┐                         ┌─ Temporary Storage ─┐
│ Post/profile records   │                         │ Tip cooldown ledger │
│ Governance and appeals │                         │ sequences           │
│ Social graph/indexes   │                         └─────────────────────┘
│ Reports, moderation    │
│ Credentials and DMs    │
└────────────────────────┘
```

### 2.1 `StorageKey` variants

| Variant                                  | Key format                                 | Value type                        |
| ---------------------------------------- | ------------------------------------------ | --------------------------------- |
| `Post(u64)`                              | `(Post, post_id)`                          | `Post`                            |
| `Profile(Address)`                       | `(Profile, user)`                          | `Profile`                         |
| `Following(Address)`                     | `(Following, user)`                        | `Vec<Address>` legacy             |
| `Followers(Address)`                     | `(Followers, user)`                        | `Vec<Address>` legacy             |
| `Pool(Symbol)`                           | `(Pool, pool_id)`                          | `Pool`                            |
| `Like(u64, Address)`                     | `(Like, post_id, user)`                    | `bool`                            |
| `AuthorPosts(Address)`                   | `(AuthorPosts, author)`                    | `Vec<u64>`                        |
| `Blocks(Address)`                        | `(Blocks, blocker)`                        | `Map<Address, ()>`                |
| `UsernameIndex(String)`                  | `(UsernameIndex, username)`                | `Address`                         |
| `TipCooldown(u64, Address, Address)`     | `(TipCooldown, post_id, tipper, token)`    | `u32` last tip ledger             |
| `Edge(Address, Address)`                 | `(Edge, follower, followee)`               | `bool`                            |
| `FollowingCount(Address)`                | `(FollowingCount, user)`                   | `u32`                             |
| `FollowersCount(Address)`                | `(FollowersCount, user)`                   | `u32`                             |
| `FollowingIdx(Address, u32)`             | `(FollowingIdx, user, sequence)`           | `Address`                         |
| `FollowersIdx(Address, u32)`             | `(FollowersIdx, user, sequence)`           | `Address`                         |
| `FollowingPos(Address, Address)`         | `(FollowingPos, follower, followee)`       | `u32`                             |
| `FollowersPos(Address, Address)`         | `(FollowersPos, followee, follower)`       | `u32`                             |
| `GraphMigrated(Address)`                 | `(GraphMigrated, user)`                    | `bool`                            |
| `DmPublicKey(Address)`                   | `(DmPublicKey, user)`                      | `BytesN<32>` X25519 key           |
| `CredentialRoot(Address)`                | `(CredentialRoot, user)`                   | `BytesN<32>`                      |
| `NullifierSet(Address, u32, BytesN<32>)` | `(NullifierSet, user, epoch, nullifier)`   | `bool`                            |
| `CredentialEpoch(Address)`               | `(CredentialEpoch, user)`                  | `u32`                             |
| `CredentialAuthority`                    | `(CredentialAuthority)`                    | `BytesN<32>` Ed25519 authority    |
| `GovProposal(u64)`                       | `(GovProposal, proposal_id)`               | `GovProposal`                     |
| `GovVote(u64, Address)`                  | `(GovVote, proposal_id, voter)`            | `bool`                            |
| `GovConfig`                              | `(GovConfig)`                              | `GovConfig`                       |
| `GovProposalCount`                       | `(GovProposalCount)`                       | `u64`                             |
| `GovDelegation(Address)`                 | `(GovDelegation, delegator)`               | `Address`                         |
| `OracleKey(Symbol)`                      | `(OracleKey, oracle_name)`                 | `BytesN<32>` Ed25519 key          |
| `AttestationNullifier(BytesN<32>)`       | `(AttestationNullifier, report_hash)`      | `bool`                            |
| `Report(u64, Address)`                   | `(Report, post_id, reporter)`              | `Report`                          |
| `ReportCount(u64)`                       | `(ReportCount, post_id)`                   | `u32`                             |
| `ReporterReputation(Address)`            | `(ReporterReputation, reporter)`           | `i32`                             |
| `DeletedPost(u64)`                       | `(DeletedPost, post_id)`                   | `bool`                            |
| `DeletedProfile(Address)`                | `(DeletedProfile, user)`                   | `bool`                            |
| `PostLikersCount(u64)`                   | `(PostLikersCount, post_id)`               | `u32`                             |
| `PostLikersIdx(u64, u32)`                | `(PostLikersIdx, post_id, sequence)`       | `Address`                         |
| `PostReportersIdx(u64, u32)`             | `(PostReportersIdx, post_id, sequence)`    | `Address`                         |
| `PostTipCooldownsCount(u64)`             | `(PostTipCooldownsCount, post_id)`         | `u32`                             |
| `PostTipCooldownsIdx(u64, u32)`          | `(PostTipCooldownsIdx, post_id, sequence)` | `(Address, Address)` tipper/token |
| `PostContentHash(u64)`                   | `(PostContentHash, post_id)`               | `BytesN<32>`                      |
| `CommittedPost(u64)`                     | `(CommittedPost, post_id)`                 | `CommittedPost`                   |
| `RemovedPost(u64)`                       | `(RemovedPost, post_id)`                   | `Post`                            |
| `ModerationRecord(u64)`                  | `(ModerationRecord, post_id)`              | `ModerationRecord`                |
| `Appeal(u64)`                            | `(Appeal, post_id)`                        | `Appeal`                          |
| `GovAppeal(u64)`                         | `(GovAppeal, appeal_id)`                   | `GovAppeal`                       |
| `PostGovAppeal(u64)`                     | `(PostGovAppeal, post_id)`                 | `u64` appeal ID                   |
| `GovAppealVote(u64, Address)`            | `(GovAppealVote, appeal_id, voter)`        | `AppealVote`                      |
| `ModerationModerator(u64)`               | `(ModerationModerator, post_id)`           | `Address`                         |
| `ModeratorBond(Address)`                 | `(ModeratorBond, moderator)`               | `ModeratorBond`                   |
| `ModeratorOpenAppeals(Address)`          | `(ModeratorOpenAppeals, moderator)`        | `u32`                             |

Persistent keys are bumped to `LEDGER_THRESHOLD`/`LEDGER_BUMP` on writes and reads.
Temporary tip-cooldown keys use the same lifecycle helpers in temporary storage.

#### Cursor-based global post feed

`get_recent_posts_page(start_after, limit)` returns a tuple of post IDs and a next cursor.
Pass `start_after = 0` to begin with the newest post, then pass the returned cursor to
continue. The cursor tracks the last raw post ID scanned, so tombstoned posts are skipped
without introducing repeats or gaps. A `limit` of zero selects the default page size of
20; explicit page sizes may be from 1 through 50. The terminal cursor is zero, and a call
with that cursor after exhaustion returns an empty page and zero again. Each invocation
scans at most 500 raw IDs.
### 2.2 Contract version metadata

`get_contract_version() -> ContractVersion` reports which build of `linkora-contracts` is
deployed and which storage layout it expects. It takes no arguments, needs no authorization,
reads no storage, and can be called before `initialize`.

| Field             | Type     | Meaning                                                                                    |
| ----------------- | -------- | ------------------------------------------------------------------------------------------ |
| `semver`          | `String` | Semantic version of the crate, generated from `version` in `linkora-contracts/Cargo.toml`. |
| `major`           | `u32`    | Major component of `semver` (from `CARGO_PKG_VERSION_MAJOR`).                              |
| `minor`           | `u32`    | Minor component of `semver` (from `CARGO_PKG_VERSION_MINOR`).                              |
| `patch`           | `u32`    | Patch component of `semver` (from `CARGO_PKG_VERSION_PATCH`).                              |
| `layout_revision` | `u32`    | Storage layout revision (`STORAGE_LAYOUT_REVISION` in `src/version.rs`). Starts at `1`.    |

- **`semver`** describes the code and its public API, following the bump rules in
  [`RELEASE_PROCESS.md`](./RELEASE_PROCESS.md#bump-rules). Two builds with the same `semver`
  expose the same entry points.
- **`layout_revision`** describes how persisted data is encoded and keyed. It changes only when
  a build can no longer read storage written by the previous revision the same way (for example
  a new field in a stored `#[contracttype]` or a renamed `StorageKey` variant). Clients and the
  indexer should record the revision they were built against and stop decoding stored values
  when the deployed contract reports a different one.
- Neither field is the upgrade counter `ContractState.version` stored under `CT_STATE`, which
  starts at `1` on `initialize` and increments on every `upgrade` of that instance.

The rules for bumping `layout_revision` are in
[`CONTRIBUTING.md`](../CONTRIBUTING.md#contract-version-and-storage-layout-revision).

### Contract Error Codes

Every failure path in `LinkoraContract` aborts with a typed `ContractError`
(defined in `packages/contracts/contracts/linkora-contracts/src/errors.rs`), so a
failed invocation surfaces to clients as `Error(Contract, #<code>)` — there are no
free-form panic strings left to parse. The SDK maps each code to a typed error in
`packages/sdk/src/errors.ts` (`ContractErrorCode`, `CONTRACT_ERROR_MESSAGES`).

Codes are **stable**: a code is never renumbered or reused, and new variants are
appended at the end. The message column is the human-readable text for the code
(`ContractError::message()` in Rust); the trigger column is the smallest call that
produces it. A unit test (`src/tests/error_codes.rs`) fails if this table drifts
from the enum.

| Code | Variant                     | Message                                                                            | Trigger                                                                                                                                   |
| ---- | --------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 100  | `AlreadyInitialized`        | contract already initialized                                                       | Call `initialize` a second time after the first call sets `INIT`.                                                                         |
| 101  | `NotInitialized`            | contract not initialized                                                           | Call an admin-only entry point before `initialize`.                                                                                       |
| 102  | `UsernameTaken`             | username taken                                                                     | Call `set_profile` with a username already owned by another address.                                                                      |
| 103  | `UsernameTooShort`          | username must be at least 3 characters                                             | Call `set_profile` with a two-character username.                                                                                         |
| 104  | `UsernameTooLong`           | username must be at most 32 characters                                             | Call `set_profile` with a 33-character username.                                                                                          |
| 105  | `ContentTooLong`            | content must be at most 280 characters                                             | Call `create_post` with 281 characters of content.                                                                                        |
| 106  | `ContentEmpty`              | content cannot be empty                                                            | Call `create_post` with an empty content string.                                                                                          |
| 107  | `Blocked`                   | blocked                                                                            | Call `follow`, `tip`, or `like_post` across an existing block edge.                                                                       |
| 108  | `NotBlocked`                | user is not blocked                                                                | Call `unblock_user` for a user who was never blocked.                                                                                     |
| 109  | `Unauthorized`              | unauthorized                                                                       | Call `remove_post` as neither the author nor a moderator.                                                                                 |
| 110  | `PostNotFound`              | post not found                                                                     | Call `tip`, `like_post` or `delete_post` with an ID that has no `Post` record.                                                            |
| 111  | `ProfileNotFound`           | profile not found                                                                  | Call a profile-dependent entry point (e.g. `pay_rent`) for an address with no profile.                                                    |
| 112  | `PoolNotFound`              | pool not found                                                                     | Call `pool_deposit` with an unregistered pool symbol, or moderate before the `mods` pool exists.                                          |
| 113  | `PoolExists`                | pool exists                                                                        | Call `create_pool` twice with the same symbol.                                                                                            |
| 114  | `InvalidThreshold`          | invalid threshold                                                                  | Call `create_pool` with threshold `0` or `3` for two admins, or remove an admin below the threshold.                                      |
| 115  | `InsufficientSigners`       | insufficient signers                                                               | Call `pool_withdraw` with one signer when the pool threshold is two.                                                                      |
| 116  | `UnauthorizedSigner`        | unauthorized signer                                                                | Include an address outside the pool (or `mods`) admin set as a signer or reviewer.                                                        |
| 117  | `LowBalance`                | low balance                                                                        | Withdraw more from a pool than its recorded balance.                                                                                      |
| 118  | `WrongToken`                | wrong token                                                                        | Deposit a token that is not the pool's token, pay rent or bond in a token other than the configured one.                                  |
| 119  | `AlreadyPaused`             | already paused                                                                     | Pause the contract or a module that is already paused.                                                                                    |
| 120  | `NotPaused`                 | not paused                                                                         | Unpause the contract or a module that is running.                                                                                         |
| 121  | `ContractPaused`            | contract is paused                                                                 | Call an entry point while the contract or its module is paused.                                                                           |
| 122  | `AlreadyFollowing`          | already following                                                                  | Call `follow` twice for the same follower/followee pair.                                                                                  |
| 123  | `NotFollowing`              | not following                                                                      | Call `unfollow` when no follow edge exists.                                                                                               |
| 124  | `SelfInteractionNotAllowed` | self interaction not allowed                                                       | Follow, block or delegate to yourself, report your own post, or vote on your own appeal.                                                  |
| 125  | `InvalidAmount`             | invalid amount                                                                     | Tip, deposit, withdraw, stake or bond `0`, a negative amount, or more than `MAX_PROTOCOL_AMOUNT`.                                         |
| 126  | `TipCooldownActive`         | tip cooldown not expired                                                           | Tip the same post again before the tipper cooldown window passes.                                                                         |
| 127  | `InvalidCooldown`           | invalid cooldown                                                                   | Configure a tip cooldown of `0` ledgers.                                                                                                  |
| 128  | `GraphEntryExpired`         | graph entry expired - pay rent                                                     | Traverse a follow-graph edge whose TTL lapsed before it was bumped.                                                                       |
| 129  | `UnauthorizedRole`          | role required                                                                      | Call an admin, pauser or moderator entry point without the required role.                                                                 |
| 130  | `PoolAdminNotFound`         | pool admin not found                                                               | Remove an address that is not in the pool admin list.                                                                                     |
| 131  | `PoolAdminExists`           | pool admin already exists                                                          | Add an address already present in the pool admin list.                                                                                    |
| 132  | `ProposalNotFound`          | proposal not found                                                                 | Call `gov_vote` or `gov_execute` with an unused proposal ID.                                                                              |
| 133  | `ProposalExpired`           | proposal has expired                                                               | Vote after the vote window closes, or execute after the execution deadline.                                                               |
| 134  | `TimeLockNotExpired`        | time-lock not expired                                                              | Execute a proposal or a pinned upgrade before its time-lock elapses.                                                                      |
| 135  | `QuorumNotMet`              | quorum not met                                                                     | Execute a proposal with one approval and two rejections at 60% quorum.                                                                    |
| 136  | `AlreadyVoted`              | already voted                                                                      | Vote twice from the same address on one proposal or appeal.                                                                               |
| 137  | `ReportNotFound`            | report not found                                                                   | Resolve or expire a post/reporter pair with no stored report.                                                                             |
| 138  | `InvalidVerdict`            | verdict must be upheld or dismissed                                                | Resolve a report with `ReportStatus::Pending`.                                                                                            |
| 139  | `InvalidPostId`             | post id must be positive                                                           | Call a post entry point with ID `0`.                                                                                                      |
| 140  | `ZeroAddress`               | address must not be the zero address                                               | Pass the all-zero account or contract address to an entry point.                                                                          |
| 141  | `CannotRemoveLastAdmin`     | cannot revoke last admin                                                           | Revoke `Role::Admin` from the final admin.                                                                                                |
| 142  | `CannotRemoveLastUpgrader`  | cannot revoke last upgrader                                                        | Revoke `Role::Upgrader` from the final upgrader.                                                                                          |
| 143  | `MathOverflow`              | arithmetic overflow                                                                | A balance, total, counter or fee calculation would overflow its integer type (e.g. tipping a post whose `tip_total` is near `i128::MAX`). |
| 144  | `RateLimited`               | rate limited                                                                       | Call `create_post` again before the author's minimum post interval elapses.                                                               |
| 145  | `NotPostAuthor`             | only the post author can do this                                                   | Delete, set the content hash of, reveal, or appeal a post you did not author.                                                             |
| 146  | `InvalidRevealTime`         | reveal time must be in the future                                                  | Call `commit_post` with a reveal time at or before the current timestamp.                                                                 |
| 147  | `PostNotCommitted`          | post is not committed                                                              | Call `reveal_post` for an ID with no committed post.                                                                                      |
| 148  | `RevealTimeNotReached`      | reveal time not reached                                                            | Call `reveal_post` before the committed reveal time.                                                                                      |
| 149  | `ContentHashMismatch`       | content hash mismatch                                                              | Call `reveal_post` with content whose sha256 differs from the committed hash.                                                             |
| 150  | `NotDeleted`                | entry is not deleted                                                               | Run tombstone cleanup for a post or profile that was never deleted.                                                                       |
| 151  | `InvalidPageLimit`          | limit must be between 1 and 50                                                     | Call a paginated getter with `limit` `0` or above `50`.                                                                                   |
| 152  | `InvalidBatchSize`          | invalid batch size                                                                 | Batch-follow more than 10 users, batch-post 0 or more than 10 posts, query more than 50 users, or prune more than 50 nullifiers.          |
| 153  | `InvalidReason`             | invalid reason length                                                              | Block with a reason over 280 characters, or appeal with an empty or over-500-byte reason.                                                 |
| 154  | `TreasuryNotSet`            | treasury not set                                                                   | Trigger a fee, rent, stake or slash transfer before a treasury is configured.                                                             |
| 155  | `GateBalanceTooLow`         | insufficient balance for pool entry                                                | Join a token-gated pool while holding less than its minimum gate balance.                                                                 |
| 156  | `AlreadyMember`             | already a member                                                                   | Join a pool you already belong to.                                                                                                        |
| 157  | `DeadlineExpired`           | deadline expired                                                                   | Call `pool_withdraw` with a `deadline` earlier than the current timestamp.                                                                |
| 158  | `DuplicateSigner`           | signers must not contain duplicate addresses                                       | Pass the same address twice in a `signers` list.                                                                                          |
| 159  | `SlippageExceeded`          | slippage exceeded                                                                  | Call `pool_withdraw` with `min_out_amount` above the amount that would be received.                                                       |
| 160  | `InvalidBps`                | basis points out of range                                                          | Set a fee, slash, rent, decay or pool fee rate above `10_000` bps (or `0` where a positive rate is required).                             |
| 161  | `GovernanceNotConfigured`   | governance not configured                                                          | Propose, vote or execute before `gov_init_config`.                                                                                        |
| 162  | `InvalidProposalValue`      | proposal value out of range                                                        | Propose or execute a parameter change whose value is outside the parameter's allowed range.                                               |
| 163  | `MissingProposalAddress`    | treasury proposals require new_address                                             | Propose a `Treasury` change without `new_address`.                                                                                        |
| 164  | `InvalidProposalMetadata`   | invalid proposal metadata                                                          | Propose with an empty or over-100-character title, an empty or over-1000-character description, or a rationale over 5000 characters.      |
| 165  | `InvalidProposalId`         | proposal id must be positive                                                       | Call a governance entry point with proposal ID `0`.                                                                                       |
| 166  | `ProposalNotActive`         | proposal not active                                                                | Vote on, execute or veto a proposal that was already executed, rejected or vetoed.                                                        |
| 167  | `NoVotesCast`               | no votes cast                                                                      | Execute a proposal that received no votes.                                                                                                |
| 168  | `VetoWindowClosed`          | veto only during time-lock window                                                  | Veto a proposal outside its time-lock window.                                                                                             |
| 169  | `OracleAlreadyRegistered`   | oracle already registered; use rotate_oracle                                       | Call `register_oracle` for a name that is already registered.                                                                             |
| 170  | `OracleNotRegistered`       | oracle not registered                                                              | Rotate or submit an attestation for an unknown oracle name.                                                                               |
| 171  | `InvalidAttestationWindow`  | attestation outside time window                                                    | Submit an attestation whose window is inverted or does not contain the current time.                                                      |
| 172  | `AttestationReplayed`       | attestation already submitted                                                      | Submit the same attestation report twice.                                                                                                 |
| 173  | `InvalidWasmHash`           | wasm hash must not be empty                                                        | Propose an upgrade to the all-zero WASM hash.                                                                                             |
| 174  | `UpgradeHashMismatch`       | wasm hash does not match proposed hash                                             | Call `execute_upgrade_pinned` with a hash other than the proposed one.                                                                    |
| 175  | `UpgradeNotProposed`        | no upgrade proposal found                                                          | Execute or cancel an upgrade when none is proposed.                                                                                       |
| 176  | `AlreadyReported`           | already reported                                                                   | Report the same post twice from one reporter.                                                                                             |
| 177  | `TooManyOpenReports`        | open reports limit reached                                                         | File a report while the reporter already has the maximum number of open reports.                                                          |
| 178  | `InvalidReportExpiry`       | report expiry must be positive                                                     | Set the report expiry to `0` ledgers.                                                                                                     |
| 179  | `ReportAlreadyResolved`     | report already resolved                                                            | Resolve or expire a report that is no longer pending.                                                                                     |
| 180  | `ReportNotExpired`          | report has not expired                                                             | Expire a report before its expiry ledger.                                                                                                 |
| 181  | `NoModerationDecision`      | no moderation decision to appeal                                                   | Appeal a post that has no recorded moderation removal.                                                                                    |
| 182  | `AppealWindowClosed`        | appeal window has closed                                                           | Appeal after the appeal deadline ledger.                                                                                                  |
| 183  | `AppealAlreadyFiled`        | appeal already filed                                                               | Appeal the same removal twice.                                                                                                            |
| 184  | `AppealNotFound`            | appeal not found                                                                   | Vote on, resolve or review an appeal ID that does not exist.                                                                              |
| 185  | `AppealAlreadyResolved`     | appeal already resolved                                                            | Vote on or resolve an appeal that is no longer pending.                                                                                   |
| 186  | `AppealsInProgress`         | moderator has appeals in progress                                                  | Withdraw a moderator bond while appeals against that moderator are being voted on.                                                        |
| 187  | `BondNotFound`              | no moderator bond                                                                  | Withdraw a bond for a moderator who never posted one.                                                                                     |
| 188  | `AmountExceedsBond`         | amount exceeds bond                                                                | Withdraw more than the moderator's bonded amount.                                                                                         |
| 189  | `VotingClosed`              | voting period has ended                                                            | Vote on an appeal after its voting period ends.                                                                                           |
| 190  | `VotingStillOpen`           | voting period still open                                                           | Resolve an appeal before its voting period ends.                                                                                          |
| 191  | `PartyCannotVote`           | parties to the appeal cannot vote                                                  | Vote on an appeal as its appellant or its moderator.                                                                                      |
| 192  | `NoVotingPower`             | only governance token holders can vote                                             | Vote on an appeal with a zero governance-token balance.                                                                                   |
| 193  | `AppealNotResolved`         | appeal not resolved yet                                                            | Withdraw an appeal vote while the appeal is still being voted on.                                                                         |
| 194  | `VoteNotFound`              | no vote to withdraw                                                                | Withdraw an appeal vote that was never cast.                                                                                              |
| 195  | `VoteAlreadyWithdrawn`      | vote already withdrawn                                                             | Withdraw the same appeal vote twice.                                                                                                      |
| 196  | `AppealsNotConfigured`      | appeal voting not configured                                                       | File a governance appeal before the appeal configuration is set.                                                                          |
| 197  | `CredentialAuthorityNotSet` | credential authority not set                                                       | Update a credential root before a credential authority is registered.                                                                     |
| 198  | `InvalidPublicKey`          | public key must not be all-zero                                                    | Register an all-zero credential authority or Ed25519 key.                                                                                 |
| 199  | `InvalidCredentialRoot`     | credential root must not be all-zero                                               | Update a credential root to all-zero bytes.                                                                                               |
| 200  | `ProofTooDeep`              | credential proof exceeds the maximum supported depth                               | Verify a credential with a Merkle proof deeper than the supported maximum.                                                                |
| 201  | `EpochStillActive`          | credential epoch is still active                                                   | Prune nullifiers for the current credential epoch.                                                                                        |
| 202  | `InvalidSignature`          | signature must not be all-zero                                                     | Pass an all-zero signature.                                                                                                               |
| 203  | `InvalidUsernameFormat`     | username must start with a letter and contain only letters, digits and underscores | Call `set_profile` with `1abc` or `bad-name`.                                                                                             |
| 204  | `UsernameReserved`          | username is reserved                                                               | Call `set_profile` with a reserved name such as `admin`.                                                                                  |
| 205  | `EmptyList`                 | list cannot be empty                                                               | Pass an empty `signers`, `followees`, `users` or `initial_admins` list.                                                                   |
| 206  | `TooManyPoolAdmins`         | too many pool admins                                                               | Create a pool with more than `MAX_POOL_ADMINS` initial admins.                                                                            |
| 207  | `InvalidQuorum`             | quorum out of range                                                                | Configure governance with a quorum of `0` or above `100`.                                                                                 |
| 208  | `InvalidQuorumFloor`        | invalid quorum floor                                                               | Configure a quorum decay floor of `0` or above the initial quorum.                                                                        |
| 209  | `InvalidTimeLock`           | time-lock out of range                                                             | Configure a governance or upgrade time-lock of `0` or above its maximum.                                                                  |
| 210  | `InvalidVoteWindow`         | vote window must be positive                                                       | Configure a governance vote window of `0` ledgers.                                                                                        |
| 211  | `IndexCorrupted`            | storage index entry missing                                                        | Internal invariant: a follow-graph index entry is missing during removal.                                                                 |
| 212  | `BatchTotalMismatch`        | batch amounts must sum to the deposit                                              | Call `batch_tip` with payout amounts whose sum differs from `deposit`.                                                                    |
| 213  | `PostNotEditable`           | post cannot be edited                                                              | Call `edit_post` on a post removed by moderation, or on a committed post before `reveal_post`.                                           |

`RentError::Expired` (code `1`) is reserved for the storage-rent guard path when an entry's
TTL lapsed before it could be bumped.

<!-- generated-contract-reference-begin — regenerate with `pnpm contract-docs` (packages/codegen/generate-contract-docs.ts) -->

## Contract Functions and Events (generated)

This section is generated from the Rust doc comments in `packages/contracts` by
`packages/codegen/generate-contract-docs.ts`. Regenerate it with `pnpm contract-docs`;
CI runs `pnpm contract-docs:check` and fails when the committed file is stale.
Generation itself fails when any public contract function or `#[contractevent]`
declaration lacks a doc comment, so an undocumented signature cannot ship silently.

### linkora-contracts

`LinkoraContract` — the core social and DeFi primitives of the Linkora
protocol in a single Soroban contract: profiles, posts and tips, pools,
governance, moderation and appeals, credentials and DM keys, storage-rent
management, and analytics-oracle attestation verification.

The generated function and event reference for every contract crate lives
in `docs/CONTRACT_API.md`; regenerate it with `pnpm contract-docs`.

Entry points: **145** · Events: **71**

#### Functions

**`initialize`**

```rust
pub fn initialize(env: Env, admin: Address, treasury: Address, fee_bps: u32)
```

Initializes the contract with an admin, treasury, and protocol fee.
- `admin`: Admin address authorizing the action.
- `treasury`: Treasury address receiving protocol fees.
- `fee_bps`: Fee in basis points.

**`grant_role`**

```rust
pub fn grant_role(env: Env, admin: Address, account: Address, role: Role)
```

Grants a role to an account.
- `admin`: Admin address authorizing the action.
- `account`: Account to update.
- `role`: Role to grant or revoke.

**`revoke_role`**

```rust
pub fn revoke_role(env: Env, admin: Address, account: Address, role: Role)
```

Revokes a role from an account.
- `admin`: Admin address authorizing the action.
- `account`: Account to update.
- `role`: Role to grant or revoke.

**`has_role`**

```rust
pub fn has_role(env: Env, account: Address, role: Role) -> bool
```

Returns whether an account holds the given role.
- `account`: Account to update.
- `role`: Role to grant or revoke.

Returns: `bool`.

**`get_admin`**

```rust
pub fn get_admin(env: Env) -> Address
```

Returns the current active admin (the `ADMIN` instance slot set at
`initialize`). Used to assert that proposing a transfer does not by
itself change the active admin.

**`get_pending_admin`**

```rust
pub fn get_pending_admin(env: Env) -> Option<Address>
```

Returns the pending admin candidate, if a two-step transfer is
currently proposed and not yet expired.

**`propose_admin`**

```rust
pub fn propose_admin(env: Env, admin: Address, proposed_admin: Address)
```

Propose a new admin (step 1 of a two-step admin transfer).

The caller must hold the Admin role. Proposing records a pending
candidate plus an expiry, but does NOT change the active admin. The
pending candidate must call `accept_admin` before the timeout to
finalize the transfer. A second proposal overwrites the pending
candidate.

**`accept_admin`**

```rust
pub fn accept_admin(env: Env, admin: Address)
```

Accept a pending admin transfer (step 2). Only the pending admin may
call this. Finalizes the transfer by installing the pending admin as
the active admin and clearing the pending state. Rejects when there is
no pending transfer, the caller is not the pending admin, or the
transfer has expired.

**`revoke_admin`**

```rust
pub fn revoke_admin(env: Env, admin: Address)
```

Revoke (cancel) a pending admin transfer. Only an admin may call this.
Clears the pending state without changing the active admin.

**`set_profile`**

```rust
pub fn set_profile(env: Env, user: Address, username: String, creator_token: Address)
```

Creates or updates a user profile.
- `user`: User address.
- `username`: Username to set or look up.
- `creator_token`: Creator token address associated with the profile.

**`get_profile`**

```rust
pub fn get_profile(env: Env, user: Address) -> Option<Profile>
```

Returns a user profile, if present.
- `user`: User address.

Returns: `Option<Profile>`.

**`get_profile_count`**

```rust
pub fn get_profile_count(env: Env) -> u64
```

Returns the total number of unique addresses that have ever called `set_profile`,
i.e. the number of profiles ever created. This counter is never decremented —
updating an existing profile does not increment it again.

**`delete_profile`**

```rust
pub fn delete_profile(env: Env, user: Address)
```

Deletes a user profile and associated data.
- `user`: User address.

**`batch_cleanup_profile`**

```rust
pub fn batch_cleanup_profile(env: Env, user: Address, max_entries: u32)
```

Cleans up profile-related storage entries in batches.
- `user`: User address.
- `max_entries`: Maximum number of entries to process.

**`get_address_by_username`**

```rust
pub fn get_address_by_username(env: Env, username: String) -> Option<Address>
```

Returns the address that owns a username, if any.
- `username`: Username to set or look up.

Returns: `Option<Address>`.

**`set_credential_authority`**

```rust
pub fn set_credential_authority(env: Env, admin: Address, pubkey: BytesN<32>)
```

Register or rotate the trusted Ed25519 authority key that signs credential
root updates. Admin only.

**`update_credential_root`**

```rust
pub fn update_credential_root(env: Env, user: Address, new_root: BytesN<32>, signature: BytesN<64>)
```

Replace a user's credential root with `new_root`. The call must
carry an Ed25519 `signature` from the registered credential authority binding
the user to the new root; all-zero roots are rejected.

**`verify_credential`**

```rust
pub fn verify_credential(env: Env, user: Address, proof: Vec<BytesN<32>>, leaf: BytesN<32>, nullifier: BytesN<32>) -> bool
```

Verify a Merkle proof that `leaf` is committed by the user's current
credential root, then record `nullifier` so the same proof cannot be replayed
within the epoch. Returns whether the proof verified.

**`prune_nullifiers`**

```rust
pub fn prune_nullifiers(env: Env, user: Address, epoch: u32, nullifiers: Vec<BytesN<32>>)
```

Remove nullifiers from a superseded credential epoch. This is safe to
call permissionlessly because a nullifier in an old epoch can never be
accepted against the user's current credential root.

**`get_credential_root`**

```rust
pub fn get_credential_root(env: Env, user: Address) -> Option<BytesN<32>>
```

Returns the credential root for a user, if set.
- `user`: User address.

Returns: `Option<BytesN<32>>`.

**`publish_dm_key`**

```rust
pub fn publish_dm_key(env: Env, user: Address, x25519_pubkey: BytesN<32>)
```

Publish a user's X25519 public key for encrypted direct messages.
This key is separate from the Stellar signing key for security reasons.

**`get_dm_key`**

```rust
pub fn get_dm_key(env: Env, user: Address) -> Option<BytesN<32>>
```

Retrieve a user's X25519 public key for encrypted direct messages.
Returns None if the user has not published a DM key.

**`follow`**

```rust
pub fn follow(env: Env, follower: Address, followee: Address)
```

Creates a follow edge from follower to followee.
- `follower`: Address performing the follow.
- `followee`: Address being followed.

**`batch_follow`**

```rust
pub fn batch_follow(env: Env, follower: Address, followees: Vec<Address>)
```

Follow a bounded set of users after validating every relationship.
An invalid or blocked target fails before the first edge is written.

**`unfollow`**

```rust
pub fn unfollow(env: Env, follower: Address, followee: Address)
```

Removes a follow edge from follower to followee.
- `follower`: Address performing the follow.
- `followee`: Address being followed.

**`get_following`**

```rust
pub fn get_following(env: Env, user: Address, offset: u32, limit: u32) -> Vec<Address>
```

Returns a paginated list of addresses a user follows.
- `user`: User address.
- `offset`: Pagination offset.
- `limit`: Maximum number of items to return.

Returns: `Vec<Address>`.

**`get_followers`**

```rust
pub fn get_followers(env: Env, user: Address, offset: u32, limit: u32) -> Vec<Address>
```

Returns a paginated list of a user's followers.
- `user`: User address.
- `offset`: Pagination offset.
- `limit`: Maximum number of items to return.

Returns: `Vec<Address>`.

**`get_suggested_follows`**

```rust
pub fn get_suggested_follows(env: Env, user: Address, offset: u32, limit: u32) -> Vec<Address>
```

Read-only "who to follow" discovery: distinct accounts followed by the
user's followees (2-hop), excluding the user and anyone the user already
follows. Paginated; at most `MAX_SUGGEST_SCAN` graph edges are inspected
per call, so a page can come back short on dense graphs.

**`migrate_follow_graph`**

```rust
pub fn migrate_follow_graph(env: Env, admin: Address, users: Vec<Address>)
```

Admin function to migrate users from the legacy Vec-based social graph
to the new adjacency-set layout. Processable in chunks of up to 50
users per call. Idempotent: already-migrated edges are skipped.

**`block_user`**

```rust
pub fn block_user(env: Env, blocker: Address, blocked: Address, reason: Option<String>)
```

Blocks a user and records an optional reason.
- `blocker`: Address creating the block.
- `blocked`: Address being blocked.
- `reason`: Optional reason for the block.

**`unblock_user`**

```rust
pub fn unblock_user(env: Env, blocker: Address, blocked: Address)
```

Unblocks a previously blocked user.
- `blocker`: Address creating the block.
- `blocked`: Address being blocked.

**`is_blocked`**

```rust
pub fn is_blocked(env: Env, blocker: Address, blocked: Address) -> bool
```

Returns whether one user has blocked another.
- `blocker`: Address creating the block.
- `blocked`: Address being blocked.

Returns: `bool`.

**`create_post`**

```rust
pub fn create_post(env: Env, author: Address, content: String) -> u64
```

Creates a new post for the author.
- `author`: Post author address.
- `content`: Post content.

Returns: `u64`.

**`batch_create_post`**

```rust
pub fn batch_create_post(env: Env, author: Address, contents: Vec<String>) -> Vec<u64>
```

Create up to `MAX_BATCH_POST_SIZE` posts in one call. Each content is
validated with the same rules as `create_post`, and every post emits its
own `PostCreatedEvent`. Returns the new post IDs in input order. The batch
is atomic: one invalid content reverts the whole call.

**`get_post_count`**

```rust
pub fn get_post_count(env: Env) -> u64
```

Returns the total number of posts ever created, not the current active count.
This counter is never decremented when posts are deleted.

**`get_post`**

```rust
pub fn get_post(env: Env, id: u64) -> Option<Post>
```

Returns a post by ID, if present.
- `id`: Post ID.

Returns: `Option<Post>`.

**`set_post_content_hash`**

```rust
pub fn set_post_content_hash(env: Env, author: Address, post_id: u64, content_hash: BytesN<32>)
```

Anchor an off-chain content hash (e.g. a digest binding an IPFS CID) to
a post the caller authored. Stored under a parallel key, so the `Post`
layout is untouched and posts created before this feature read back
unchanged (with no hash).

**`get_post_content_hash`**

```rust
pub fn get_post_content_hash(env: Env, post_id: u64) -> Option<BytesN<32>>
```

Read the off-chain content hash anchored to a post, if one was set.

**`verify_post_content_hash`**

```rust
pub fn verify_post_content_hash(env: Env, post_id: u64, expected: BytesN<32>) -> bool
```

True when `expected` matches the content hash anchored to `post_id`.

**`edit_post`**

```rust
pub fn edit_post(env: Env, author: Address, post_id: u64, content: String) -> BytesN<32>
```

Edit a post's content in place, keeping a hash chain of prior versions.

The sha256 of the content being replaced is appended to the post's
edit history (oldest first) so earlier versions can be audited
without storing their text. The history holds at most
`MAX_POST_EDIT_HISTORY` hashes; beyond that the oldest is dropped.
Publishes `PostEditedEvent` and returns the new content hash.

Only the author can edit. Posts removed by moderation and committed
posts that are not revealed yet cannot be edited (`PostNotEditable`).

**`get_post_edit_history`**

```rust
pub fn get_post_edit_history(env: Env, post_id: u64) -> Vec<BytesN<32>>
```

Content hashes of a post's prior versions, oldest first. Empty when
the post was never edited.

**`commit_post`**

```rust
pub fn commit_post(env: Env, author: Address, content_hash: BytesN<32>, reveal_time: u64) -> u64
```

Commit to the content of a new post without publishing it yet.

The author commits `content_hash` — the sha256 of the bytes that will be
revealed — and the earliest `reveal_time` at which the content may be
revealed. The hash is the sha256 of the exact string passed to
`reveal_post`, so a salt can be used by prefixing it to the content
(`sha256(salt || content)`).

A placeholder post is created right away, so the post is visible in
feeds and indexers while it is committed. Reveal it with
`reveal_post` once `reveal_time` has passed.

**`reveal_post`**

```rust
pub fn reveal_post(env: Env, author: Address, post_id: u64, content: String)
```

Reveal the content of a committed post.

Reverts when the post was not committed ("post is not committed"), when
the caller is not the author ("only author can reveal post"), before
`reveal_time` ("reveal time not reached") and when the revealed
content does not hash to the committed hash ("content hash mismatch").

**`get_committed_post`**

```rust
pub fn get_committed_post(env: Env, post_id: u64) -> Option<CommittedPost>
```

The commit state of a post, or `None` when the post is not committed
(never committed, or already revealed).

**`delete_post`**

```rust
pub fn delete_post(env: Env, author: Address, post_id: u64)
```

Deletes a post authored by the caller.
- `author`: Post author address.
- `post_id`: Post ID.

**`remove_post`**

```rust
pub fn remove_post(env: Env, caller: Address, post_id: u64)
```

Removes a post through moderation.
- `caller`: Caller address.
- `post_id`: Post ID.

**`set_min_post_interval_seconds`**

```rust
pub fn set_min_post_interval_seconds(env: Env, admin: Address, interval: u64)
```

Sets the minimum interval between posts by the same author.
- `admin`: Admin address authorizing the action.
- `interval`: Minimum interval in seconds.

**`set_config`**

```rust
pub fn set_config(env: Env, admin: Address, interval: u64)
```

Sets the minimum post interval (legacy config entry point).
- `admin`: Admin address authorizing the action.
- `interval`: Minimum interval in seconds.

**`get_min_post_interval_seconds`**

```rust
pub fn get_min_post_interval_seconds(env: Env) -> u64
```

Returns the minimum interval between posts.

Returns: `u64`.

**`batch_cleanup_post`**

```rust
pub fn batch_cleanup_post(env: Env, post_id: u64, max_entries: u32)
```

Cleans up post-related storage entries in batches.
- `post_id`: Post ID.
- `max_entries`: Maximum number of entries to process.

**`get_posts_by_author`**

```rust
pub fn get_posts_by_author(env: Env, author: Address, offset: u32, limit: u32) -> Vec<u64>
```

Returns a paginated list of post IDs for an author.
- `author`: Post author address.
- `offset`: Pagination offset.
- `limit`: Maximum number of items to return.

Returns: `Vec<u64>`.

**`get_recent_posts`**

```rust
pub fn get_recent_posts(env: Env, offset: u32, limit: u32) -> Vec<u64>
```

Best-effort global recency feed: post IDs, newest first, skipping
tombstoned posts (`DeletedPost`). `offset` and `limit` count live posts
only. At most `MAX_RECENT_SCAN` raw IDs are examined per call, so a page
can come back shorter than `limit` after heavy deletion. Intended for
minimal clients; the indexer remains the source of truth for feeds.

**`get_recent_posts_page`**

```rust
pub fn get_recent_posts_page(env: Env, start_after: u64, limit: u32) -> (Vec<u64>, u64)
```

Cursor-based global feed pagination, newest first. Pass `0` for the
first page and the returned cursor for each subsequent page. A zero limit
selects the default page size; explicit limits are capped at 50. The
returned cursor is zero when the scan has reached the beginning.

The cursor tracks the last raw post ID scanned (including tombstones), so
deleted posts cannot cause gaps or repeats between pages. Each call scans
at most `MAX_RECENT_SCAN` IDs to keep execution bounded.

**`like_post`**

```rust
pub fn like_post(env: Env, user: Address, post_id: u64)
```

Likes a post on behalf of a user.
- `user`: User address.
- `post_id`: Post ID.

**`batch_like`**

```rust
pub fn batch_like(env: Env, user: Address, post_ids: Vec<u64>) -> u32
```

Like several posts in one invocation. Duplicate likes are skipped.
Returns the number of newly applied likes.

**`get_like_count`**

```rust
pub fn get_like_count(env: Env, post_id: u64) -> u64
```

Returns the like count for a post.
- `post_id`: Post ID.

Returns: `u64`.

**`has_liked`**

```rust
pub fn has_liked(env: Env, user: Address, post_id: u64) -> bool
```

Returns whether a user has liked a post.
- `user`: User address.
- `post_id`: Post ID.

Returns: `bool`.

**`tip`**

```rust
pub fn tip(env: Env, tipper: Address, post_id: u64, token: Address, amount: i128)
```

Transfers a tip from a tipper to a post author.
- `tipper`: Address sending the tip.
- `post_id`: Post ID.
- `token`: Token contract address.
- `amount`: Amount to transfer.

**`batch_tip`**

```rust
pub fn batch_tip(env: Env, tipper: Address, token: Address, deposit: i128, payouts: Vec<TipPayout>) -> u32
```

Tip several recipients in one transaction.

`deposit` is the total the tipper commits; the sum of `payouts`
amounts must equal it exactly or the call fails with
[`ContractError::BatchTotalMismatch`] before any funds move. The batch
holds 1 to `MAX_BATCH_TIP_SIZE` entries. Each amount is split with the
protocol fee like [`Self::tip`]; recipient shares are paid directly and
the combined fee goes to the treasury in one transfer. Emits one
`BatchTipEvent` per recipient and a closing `BatchTipSummaryEvent`.
Returns the number of recipients paid.

**`create_pool`**

```rust
pub fn create_pool(env: Env, admin: Address, pool_id: Symbol, token: Address, initial_admins: Vec<Address>, threshold: u32)
```

Create a named pool with an admin set and M-of-N withdrawal threshold.

**`create_pool_with_gate`**

```rust
pub fn create_pool_with_gate(env: Env, admin: Address, pool_id: Symbol, token: Address, initial_admins: Vec<Address>, threshold: u32, gate_token: Option<Address>, min_balance: i128)
```

Create a pool that additionally enforces a token gate: joining requires
holding at least `min_balance` of `gate_token`. Pass `None` to create the pool
without a gate.

**`join_pool`**

```rust
pub fn join_pool(env: Env, caller: Address, pool_id: Symbol)
```

Adds the caller as a member of an existing pool.
- `caller`: Caller address.
- `pool_id`: Pool identifier.

Fails with `AlreadyMember` if the caller is already a pool member.

**`is_pool_member`**

```rust
pub fn is_pool_member(env: Env, pool_id: Symbol, member: Address) -> bool
```

Returns whether an address is a member of a pool.
- `pool_id`: Pool identifier.
- `member`: Address to check for membership.

Returns: `bool`.

**`pool_deposit`**

```rust
pub fn pool_deposit(env: Env, depositor: Address, pool_id: Symbol, token: Address, amount: i128)
```

Deposit `amount` of the pool's token into `pool_id`, crediting
`depositor` as a member and increasing the pool's recorded balance.

**`pool_withdraw`**

```rust
pub fn pool_withdraw(env: Env, signers: Vec<Address>, pool_id: Symbol, amount: i128, recipient: Address, min_out_amount: Option<i128>, deadline: Option<u64>)
```

Withdraw from a pool. Requires `threshold` valid admin signatures.

`min_out_amount` is the minimum amount the recipient must receive. The
received amount is `requested - requested * fee_bps / 10_000` (see
`pool_withdraw_received_amount`); when it is below `min_out_amount` the
withdrawal reverts with `"slippage exceeded"` and publishes a
`WithdrawalSlippageExceededEvent`.

`deadline` is a Unix timestamp: once the ledger timestamp is past it the
withdrawal reverts with `"deadline expired"`.

**`set_pool_withdrawal_timelock`**

```rust
pub fn set_pool_withdrawal_timelock(env: Env, signers: Vec<Address>, pool_id: Symbol, timelock_seconds: u64)
```

Configure the withdrawal timelock delay (in seconds) for a pool.
Requires `threshold` valid pool admin signatures.

**`get_pool_withdrawal_timelock`**

```rust
pub fn get_pool_withdrawal_timelock(env: Env, pool_id: Symbol) -> u64
```

Return the configured withdrawal timelock delay (in seconds) for a pool,
defaulting to `DEFAULT_POOL_WITHDRAWAL_TIMELOCK_SECONDS`.

**`request_pool_withdrawal`**

```rust
pub fn request_pool_withdrawal(env: Env, signers: Vec<Address>, pool_id: Symbol, amount: i128, recipient: Address) -> u64
```

Queue a timelocked withdrawal request from a pool.

Records the request with the current ledger timestamp and reserves the
requested amount from the pool's available balance until the request is
executed after the timelock elapses or cancelled.

**`execute_pool_withdrawal`**

```rust
pub fn execute_pool_withdrawal(env: Env, caller: Address, request_id: u64)
```

Execute a pending timelocked pool withdrawal once its timelock has elapsed.

Fails with the remaining lock time in the error message if called early.

**`cancel_pool_withdrawal`**

```rust
pub fn cancel_pool_withdrawal(env: Env, signers: Vec<Address>, request_id: u64)
```

Cancel a pending timelocked pool withdrawal request and release its
reserved balance back to the pool.

**`get_withdrawal_request`**

```rust
pub fn get_withdrawal_request(env: Env, request_id: u64) -> Option<WithdrawalRequest>
```

Fetch a timelocked withdrawal request by ID.

**`get_pool`**

```rust
pub fn get_pool(env: Env, pool_id: Symbol) -> Option<Pool>
```

Get pool.
- `pool_id`: Pool identifier.

Returns: `Option<Pool>`.

**`get_pool_admins`**

```rust
pub fn get_pool_admins(env: Env, pool_id: Symbol) -> Option<Vec<Address>>
```

Get pool admins.
- `pool_id`: Pool identifier.

Returns: `Option<Vec<Address>>`.

**`add_pool_admin`**

```rust
pub fn add_pool_admin(env: Env, signers: Vec<Address>, pool_id: Symbol, new_admin: Address)
```

Add pool admin.
- `signers`: Signers.
- `pool_id`: Pool identifier.
- `new_admin`: New admin.

**`remove_pool_admin`**

```rust
pub fn remove_pool_admin(env: Env, signers: Vec<Address>, pool_id: Symbol, admin: Address)
```

Remove pool admin.
- `signers`: Signers.
- `pool_id`: Pool identifier.
- `admin`: Admin address authorizing the action.

**`update_pool_threshold`**

```rust
pub fn update_pool_threshold(env: Env, signers: Vec<Address>, pool_id: Symbol, threshold: u32)
```

Update pool threshold.
- `signers`: Signers.
- `pool_id`: Pool identifier.
- `threshold`: Threshold.

**`set_fee`**

```rust
pub fn set_fee(env: Env, admin: Address, fee_bps: u32)
```

Set fee.
- `admin`: Admin address authorizing the action.
- `fee_bps`: Fee in basis points.

**`set_treasury`**

```rust
pub fn set_treasury(env: Env, admin: Address, treasury: Address)
```

Set treasury.
- `admin`: Admin address authorizing the action.
- `treasury`: Treasury address receiving protocol fees.

**`get_fee_bps`**

```rust
pub fn get_fee_bps(env: Env) -> u32
```

Get fee bps.

Returns: `u32`.

**`get_treasury`**

```rust
pub fn get_treasury(env: Env) -> Option<Address>
```

Get treasury.

Returns: `Option<Address>`.

**`set_tip_cooldown_window`**

```rust
pub fn set_tip_cooldown_window(env: Env, admin: Address, cooldown_ledgers: u32)
```

Set tip cooldown window.
- `admin`: Admin address authorizing the action.
- `cooldown_ledgers`: Cooldown ledgers.

**`get_tip_cooldown_window`**

```rust
pub fn get_tip_cooldown_window(env: Env) -> u32
```

Get tip cooldown window.

Returns: `u32`.

**`set_upgrade_timelock`**

```rust
pub fn set_upgrade_timelock(env: Env, admin: Address, timelock_ledgers: u32)
```

Configure the upgrade proposal timelock. Admin only.

**`get_upgrade_timelock`**

```rust
pub fn get_upgrade_timelock(env: Env) -> u32
```

Get upgrade timelock.

Returns: `u32`.

**`get_contract_version`**

```rust
pub fn get_contract_version(env: Env) -> ContractVersion
```

Version metadata of the deployed Wasm (Issue #2011).

Returns the crate's semantic version (from `Cargo.toml`) and the
storage layout revision this build expects. Both are compile-time
constants: the call reads no storage, needs no auth, and works before
`initialize`. Clients should compare `layout_revision` with the value
they were built against and refuse to decode stored data on a
mismatch. This is distinct from `ContractState.version`, which counts
upgrades performed on this instance.

**`gov_init_config`**

```rust
pub fn gov_init_config(env: Env, admin: Address, quorum: u32, time_lock_ledgers: u32, vote_window_ledgers: u32, quorum_decay_rate_bps: u32, quorum_floor: u32)
```

Initialize or re-tune governance: quorum, proposal time-lock, vote window,
quorum decay rate and quorum floor. Admin only.

**`gov_get_config`**

```rust
pub fn gov_get_config(env: Env) -> GovConfig
```

Gov get config.

Returns: `GovConfig`.

**`gov_get_all_config`**

```rust
pub fn gov_get_all_config(env: Env) -> GovSettings
```

Every governance-tunable value in one call (Issue #2012).

Read-only and unauthenticated. Unlike `gov_get_config` it does not
panic before `gov_init_config`: `gov_configured` is `false` and `gov`
is all zeros instead. The individual getters are unchanged and return
the same values as the matching fields here.

**`gov_propose`**

```rust
pub fn gov_propose(env: Env, proposer: Address, parameter: GovParameter, new_value: u64, new_address: Option<Address>, metadata: ProposalMetadata) -> u64
```

Create a governance proposal changing `parameter` to `new_value` (or to
`new_address` for the parameters that take one), escrowing the configured
submission deposit when mandatory deposits are enabled. Returns the proposal id.

**`gov_vote`**

```rust
pub fn gov_vote(env: Env, voter: Address, proposal_id: u64, support: bool)
```

Gov vote.
- `voter`: Voter.
- `proposal_id`: Proposal id.
- `support`: Support.

**`gov_delegate`**

```rust
pub fn gov_delegate(env: Env, delegator: Address, delegate: Address)
```

Delegate governance voting power to another address (Issue #1664)

**`gov_revoke_delegation`**

```rust
pub fn gov_revoke_delegation(env: Env, delegator: Address)
```

Revoke voting power delegation (Issue #1664)

**`gov_get_delegate`**

```rust
pub fn gov_get_delegate(env: Env, delegator: Address) -> Option<Address>
```

Get current delegate for a delegator, if any (Issue #1664)

**`effective_quorum`**

```rust
pub fn effective_quorum(env: Env, proposal_id: u64) -> u32
```

Effective quorum.
- `proposal_id`: Proposal id.

Returns: `u32`.

**`gov_execute`**

```rust
pub fn gov_execute(env: Env, proposal_id: u64)
```

Gov execute.
- `proposal_id`: Proposal id.

**`gov_veto`**

```rust
pub fn gov_veto(env: Env, signers: Vec<Address>, pool_id: Symbol, proposal_id: u64)
```

Gov veto.
- `signers`: Signers.
- `pool_id`: Pool identifier.
- `proposal_id`: Proposal id.

**`gov_get_proposal`**

```rust
pub fn gov_get_proposal(env: Env, proposal_id: u64) -> GovProposal
```

Gov get proposal.
- `proposal_id`: Proposal id.

Returns: `GovProposal`.

**`gov_set_deposit_config`**

```rust
pub fn gov_set_deposit_config(env: Env, admin: Address, token: Address, min_deposit: i128)
```

Configure the governance proposal submission deposit token and amount.
Setting `min_deposit` to `0` disables mandatory deposits. Admin only.

**`gov_get_deposit_config`**

```rust
pub fn gov_get_deposit_config(env: Env) -> Option<GovDepositConfig>
```

Get the current governance proposal deposit configuration, if set.

**`gov_set_expiry_ledgers`**

```rust
pub fn gov_set_expiry_ledgers(env: Env, admin: Address, expiry_ledgers: u32)
```

Configure the proposal expiry window in ledgers. Admin only.
Setting `expiry_ledgers` to `0` disables proposal expiry.

**`gov_get_proposal_deposit`**

```rust
pub fn gov_get_proposal_deposit(env: Env, proposal_id: u64) -> Option<ProposalDeposit>
```

Get the escrowed deposit record for a governance proposal, if any.

**`gov_withdraw_proposal`**

```rust
pub fn gov_withdraw_proposal(env: Env, proposer: Address, proposal_id: u64)
```

Withdraw an active governance proposal by its proposer, closing it and
refunding any escrowed deposit immediately.

**`gov_close_proposal`**

```rust
pub fn gov_close_proposal(env: Env, proposal_id: u64) -> GovStatus
```

Close an active governance proposal that has expired or failed to meet
quorum after its voting window closed, transitioning it to `Expired` or
`Failed` so the proposer can claim their escrowed deposit refund.

**`gov_claim_deposit_refund`**

```rust
pub fn gov_claim_deposit_refund(env: Env, proposer: Address, proposal_id: u64) -> i128
```

Claim the escrowed submission deposit for a closed governance proposal.

Fails while the proposal is still `Active`, if called by anyone other
than the original proposer, or if the deposit has already been refunded.

**`register_oracle`**

```rust
pub fn register_oracle(env: Env, admin: Address, name: Symbol, pubkey: BytesN<32>)
```

Register a new Ed25519 oracle public key. Admin only.

Re-registering an existing name is rejected; use `rotate_oracle` to
replace a key. Emits `OracleRegisteredEvent` with the oracle name,
public key, and the current ledger number.

**`rotate_oracle`**

```rust
pub fn rotate_oracle(env: Env, admin: Address, name: Symbol, new_pubkey: BytesN<32>)
```

Rotate the Ed25519 public key for an existing oracle. Admin only.

Emits `OracleRotatedEvent` with the old and new public keys and the
current ledger number.

**`verify_analytics_attestation`**

```rust
pub fn verify_analytics_attestation(env: Env, oracle_name: Symbol, report_cbor: soroban_sdk::Bytes, signature: BytesN<64>, creator: Address, window_start: u64, window_end: u64) -> bool
```

Verify a signed analytics attestation.

Computes `sha256(report_cbor)`, verifies the Ed25519 `signature` against the
registered oracle pubkey, checks the nullifier has not been used, records it,
and emits `AttestationVerifiedEvent`. Returns `true` on success.

**`upgrade`**

```rust
pub fn upgrade(env: Env, upgrader: Address, new_wasm_hash: BytesN<32>)
```

Upgrade.
- `upgrader`: Upgrader.
- `new_wasm_hash`: New wasm hash.

**`propose_upgrade`**

```rust
pub fn propose_upgrade(env: Env, admin: Address, new_wasm_hash: BytesN<32>)
```

Propose upgrade.
- `admin`: Admin address authorizing the action.
- `new_wasm_hash`: New wasm hash.

**`execute_upgrade`**

```rust
pub fn execute_upgrade(env: Env, admin: Address)
```

Execute upgrade.
- `admin`: Admin address authorizing the action.

**`pay_rent`**

```rust
pub fn pay_rent(env: Env, user: Address, token: Address, amount: i128)
```

Pay rent.
- `user`: User address.
- `token`: Token contract address.
- `amount`: Amount to transfer.

**`report_post`**

```rust
pub fn report_post(env: Env, reporter: Address, post_id: u64, token: Address, stake_amount: i128, reason_hash: BytesN<32>)
```

File a moderation report against `post_id`, staking `stake_amount` of
`token`; `reason_hash` binds the report to its off-chain reason.

**`set_report_expiry_ledgers`**

```rust
pub fn set_report_expiry_ledgers(env: Env, admin: Address, expiry_ledgers: u32)
```

Configure how long a pending moderation report may remain unresolved.
Expired reports can be dismissed by anyone with `dismiss_expired_report`.

**`get_report_expiry_ledgers`**

```rust
pub fn get_report_expiry_ledgers(env: Env) -> u32
```

Get report expiry ledgers.

Returns: `u32`.

**`dismiss_expired_report`**

```rust
pub fn dismiss_expired_report(env: Env, post_id: u64, reporter: Address)
```

Dismiss a pending report after its configured expiry and send its stake
to the treasury. This is permissionless so stale reports can be cleaned
up without relying on the original reporter or a moderator.

**`get_rent_expiry`**

```rust
pub fn get_rent_expiry(env: Env, user: Address) -> u32
```

Get rent expiry.
- `user`: User address.

Returns: `u32`.

**`set_rent_rate_bps`**

```rust
pub fn set_rent_rate_bps(env: Env, admin: Address, rate: u32)
```

Set rent rate bps.
- `admin`: Admin address authorizing the action.
- `rate`: Rate.

**`get_rent_rate_bps`**

```rust
pub fn get_rent_rate_bps(env: Env) -> u32
```

Get rent rate bps.

Returns: `u32`.

**`batch_bump_user_graph`**

```rust
pub fn batch_bump_user_graph(env: Env, admin: Address, user: Address) -> u32
```

Batch bump user graph.
- `admin`: Admin address authorizing the action.
- `user`: User address.

Returns: `u32`.

**`review_report`**

```rust
pub fn review_report(env: Env, moderator: Address, signers: Vec<Address>, post_id: u64, reporter: Address, verdict: ReportStatus)
```

Moderator resolution of a pending report: records the verdict, updates
the reporter's reputation, and removes the post when the report is upheld.

**`get_reporter_reputation`**

```rust
pub fn get_reporter_reputation(env: Env, reporter: Address) -> i32
```

Get reporter reputation.
- `reporter`: Reporter.

Returns: `i32`.

**`appeal_moderation`**

```rust
pub fn appeal_moderation(env: Env, appellant: Address, post_id: u64, reason_hash: BytesN<32>)
```

File an appeal against a moderation decision. Only the removed post's
author may appeal, only while the window opened by `review_report` is
still open, and only once per moderation decision.

**`review_appeal`**

```rust
pub fn review_appeal(env: Env, reviewer: Address, post_id: u64, approve: bool)
```

Record a reviewer's verdict on an open appeal. Reviewers are the `mods`
pool admins; distinct reviewers are counted, and once `pool.threshold`
approve the post is restored, or once that many reject the appeal is
rejected.

**`get_appeal`**

```rust
pub fn get_appeal(env: Env, post_id: u64) -> Option<Appeal>
```

Read the appeal filed against a post's moderation decision, if any.

**`set_appeal_config`**

```rust
pub fn set_appeal_config(env: Env, admin: Address, gov_token: Address, stake_token: Address, appeal_stake: i128, moderator_slash: i128)
```

Configure the governance appeal workflow. Admin only.

**`get_appeal_config`**

```rust
pub fn get_appeal_config(env: Env) -> Option<AppealConfig>
```

Get appeal config.

Returns: `Option<AppealConfig>`.

**`stake_moderator_bond`**

```rust
pub fn stake_moderator_bond(env: Env, moderator: Address, amount: i128)
```

Bond `amount` of the appeal stake token as a moderator. The bond backs
the moderator's decisions: it is slashed when an appeal overturns one.

**`unstake_moderator_bond`**

```rust
pub fn unstake_moderator_bond(env: Env, moderator: Address, amount: i128)
```

Withdraw bonded stake. Not allowed while an appeal against one of the
moderator's decisions is still being voted on.

**`get_moderator_bond`**

```rust
pub fn get_moderator_bond(env: Env, moderator: Address) -> Option<ModeratorBond>
```

Get moderator bond.
- `moderator`: Moderator.

Returns: `Option<ModeratorBond>`.

**`appeal_removal`**

```rust
pub fn appeal_removal(env: Env, appellant: Address, post_id: u64, reason: String) -> u64
```

File a governance appeal against the moderation removal of `post_id`.
Only the post's author, once per post, while the appeal window opened
by `review_report` is still open. Returns the appeal id.

**`vote_appeal`**

```rust
pub fn vote_appeal(env: Env, voter: Address, appeal_id: u64, vote: bool)
```

Vote on an open appeal with the voter's whole governance token
balance, which is held by the contract until the appeal is resolved.
One vote per holder; the appellant and the original moderator cannot
vote.

**`resolve_appeal`**

```rust
pub fn resolve_appeal(env: Env, appeal_id: u64) -> bool
```

Settle an appeal once its 7-day voting period is over. Callable by
anyone. Returns whether the appeal passed.

**`withdraw_appeal_vote`**

```rust
pub fn withdraw_appeal_vote(env: Env, voter: Address, appeal_id: u64) -> i128
```

Return the governance tokens a voter put behind their vote, once the
appeal is resolved. Returns the amount.

**`get_gov_appeal`**

```rust
pub fn get_gov_appeal(env: Env, appeal_id: u64) -> Option<GovAppeal>
```

Get gov appeal.
- `appeal_id`: Appeal id.

Returns: `Option<GovAppeal>`.

**`get_post_gov_appeal`**

```rust
pub fn get_post_gov_appeal(env: Env, post_id: u64) -> Option<u64>
```

Id of the governance appeal filed for `post_id`, if any.

**`get_appeal_vote`**

```rust
pub fn get_appeal_vote(env: Env, appeal_id: u64, voter: Address) -> Option<AppealVote>
```

Get appeal vote.
- `appeal_id`: Appeal id.
- `voter`: Voter.

Returns: `Option<AppealVote>`.

**`get_report`**

```rust
pub fn get_report(env: Env, post_id: u64, reporter: Address) -> Option<Report>
```

Get report.
- `post_id`: Post ID.
- `reporter`: Reporter.

Returns: `Option<Report>`.

**`get_report_count`**

```rust
pub fn get_report_count(env: Env, post_id: u64) -> u32
```

Get report count.
- `post_id`: Post ID.

Returns: `u32`.

**`pause`**

```rust
pub fn pause(env: Env)
```

Pause.

**`unpause`**

```rust
pub fn unpause(env: Env)
```

Unpause.

**`is_paused`**

```rust
pub fn is_paused(env: Env) -> bool
```

Is paused.

Returns: `bool`.

**`pause_module`**

```rust
pub fn pause_module(env: Env, admin: Address, module: PauseModule)
```

Pause a single module. Other modules keep running. Requires the Pauser
role (Admin is also accepted). Emits `ModulePausedEvent`.

**`unpause_module`**

```rust
pub fn unpause_module(env: Env, admin: Address, module: PauseModule)
```

Resume a single module. Emits `ModuleUnpausedEvent`.

**`is_module_paused`**

```rust
pub fn is_module_paused(env: Env, module: PauseModule) -> bool
```

Returns true when this module's own flag is set. The global `is_paused`
flag is not included.

**`bump_storage_entries`**

```rust
pub fn bump_storage_entries(env: Env, keys: Vec<StorageKey>) -> Vec<bool>
```

Extend the TTL of a bounded batch of persistent storage entries.

Returns one boolean per input key, in input order: `true` means the
persistent entry existed and its TTL was extended; `false` means it
was absent (or is not in persistent storage) and was skipped. This is
permissionless and charges no application-level fee; callers pay only the
network's intrinsic transaction costs.

Empty batches are a no-op. Batches larger than 50 keys are rejected.

#### Events

| Event | Emitted when | Payload | Topics |
| --- | --- | --- | --- |
| `RentPaidEvent` | Emitted when a profile's storage rent is paid: records the payer, the token and amount used, and the ledger the profile's storage is extended to. | `version: u32`, `user: Address`, `payer: Address`, `token: Address`, `amount: i128`, `extended_to_ledger: u32` | `version`, `user`, `payer`, `token` |
| `ProfileSetEvent` | Emitted when a profile is created or its username updated. | `version: u32`, `user: Address`, `username: String` | `version`, `user` |
| `FollowEvent` | Emitted when a follow edge is created. | `version: u32`, `follower: Address`, `followee: Address` | `version`, `follower`, `followee` |
| `UnfollowEvent` | Emitted when a follow edge is removed. | `version: u32`, `follower: Address`, `followee: Address` | `version`, `follower`, `followee` |
| `FollowerRemovedEvent` | Emitted by `unfollow` only when a follow edge was actually removed, so indexers can drop the edge and update both counts without re-reading storage. A no-op unfollow still emits `UnfollowEvent` (unchanged) but never this event. `followers_count` is the followee's and `following_count` the follower's count after the removal. | `version: u32`, `followee: Address`, `follower: Address`, `followers_count: u32`, `following_count: u32` | `version`, `followee`, `follower` |
| `BlockEvent` | Emitted when a user blocks another user, with an optional reason. | `version: u32`, `blocker: Address`, `blocked: Address`, `reason: Option<String>` | `version`, `blocker`, `blocked` |
| `UnblockEvent` | Emitted when an existing block edge is removed. | `version: u32`, `blocker: Address`, `blocked: Address` | `version`, `blocker`, `blocked` |
| `PostCreatedEvent` | Emitted when a post is created, carrying its ID and author. | `version: u32`, `id: u64`, `author: Address` | `version`, `id`, `author` |
| `PostCommittedEvent` | Published when a creator commits to a post's content hash and reveal time. The post exists as a placeholder until it is revealed. | `version: u32`, `post_id: u64`, `author: Address`, `content_hash: BytesN<32>`, `reveal_time: u64` | `version`, `post_id`, `author` |
| `PostRevealedEvent` | Published when a committed post is revealed. The revealed content hashes to the hash committed in the `PostCommittedEvent`. | `version: u32`, `post_id: u64`, `author: Address`, `content_hash: BytesN<32>` | `version`, `post_id`, `author` |
| `TipEvent` | Emitted when a tip executes: `amount` is the full tip and `fee` the protocol fee routed to the treasury, so the author receives `amount - fee`. | `version: u32`, `tipper: Address`, `post_id: u64`, `amount: i128`, `fee: i128` | `version`, `tipper`, `post_id` |
| `BatchTipEvent` | Emitted once per recipient settled by `batch_tip`. | `version: u32`, `tipper: Address`, `recipient: Address`, `token: Address`, `amount: i128`, `fee: i128` | `version`, `tipper`, `recipient` |
| `BatchTipSummaryEvent` | Emitted once per `batch_tip` call after every recipient is paid. | `version: u32`, `tipper: Address`, `token: Address`, `count: u32`, `total: i128`, `fee: i128` | `version`, `tipper` |
| `PoolDepositEvent` | Emitted when tokens are deposited into a pool. | `version: u32`, `depositor: Address`, `pool_id: Symbol`, `amount: i128` | `version`, `depositor`, `pool_id` |
| `PoolWithdrawEvent` | Emitted when a withdrawal from a pool completes. | `version: u32`, `recipient: Address`, `pool_id: Symbol`, `amount: i128` | `version`, `recipient`, `pool_id` |
| `PoolTimelockUpdatedEvent` | Emitted when a pool's withdrawal timelock is reconfigured. | `version: u32`, `pool_id: Symbol`, `timelock_seconds: u64` | `version`, `pool_id` |
| `PoolWithdrawalRequestedEvent` | Emitted when a delayed pool withdrawal is scheduled; `unlock_at` is the earliest ledger at which the request can be executed. | `version: u32`, `request_id: u64`, `pool_id: Symbol`, `recipient: Address`, `amount: i128`, `requested_at: u64`, `unlock_at: u64` | `version`, `request_id`, `pool_id` |
| `PoolWithdrawalExecutedEvent` | Emitted when a previously requested delayed withdrawal executes after its timelock elapsed. | `version: u32`, `request_id: u64`, `pool_id: Symbol`, `recipient: Address`, `amount: i128` | `version`, `request_id`, `pool_id` |
| `PoolWithdrawalCancelledEvent` | Emitted when a pending delayed withdrawal request is cancelled before execution. | `version: u32`, `request_id: u64`, `pool_id: Symbol`, `amount: i128` | `version`, `request_id`, `pool_id` |
| `WithdrawalSlippageExceededEvent` | Published when a withdrawal would deliver less than the caller's `min_out_amount`. The withdrawal then reverts, so the event is rolled back with the failed invocation and is only observable in the failed-call diagnostics (it never lands in the committed ledger events). | `version: u32`, `pool_id: Symbol`, `requested_amount: i128`, `received_amount: i128`, `min_out_amount: i128` | `version`, `pool_id` |
| `PoolCreatedEvent` | Emitted when a pool is registered with its token, initial admin set and signer threshold. | `version: u32`, `pool_id: Symbol`, `token: Address`, `admins: Vec<Address>`, `threshold: u32` | `version`, `pool_id` |
| `PoolJoinedEvent` | Emitted when a member joins a token-gated pool. | `version: u32`, `pool_id: Symbol`, `member: Address` | `version`, `pool_id`, `member` |
| `LikePostEvent` | Emitted when a like is toggled on a post. | `version: u32`, `user: Address`, `post_id: u64` | `version`, `user`, `post_id` |
| `ContractUpgraded` | Emitted when an upgrade activates a new contract WASM hash. | `new_wasm_hash: BytesN<32>` |  |
| `PausedEvent` | Emitted when the whole contract is paused by an admin. | `version: u32`, `admin: Address` | `version`, `admin` |
| `UnpausedEvent` | Emitted when the whole contract is unpaused by an admin. | `version: u32`, `admin: Address` | `version`, `admin` |
| `ModulePausedEvent` | Emitted when a single module is paused by an admin. | `version: u32`, `module: PauseModule`, `admin: Address` | `version` |
| `ModuleUnpausedEvent` | Emitted when a single module is unpaused by an admin. | `version: u32`, `module: PauseModule`, `admin: Address` | `version` |
| `PostDeleted` | Emitted when the author tombstones their own post; the record is kept for rent cleanup and feed backfills skip it. | `post_id: u64`, `author: Address` | `post_id`, `author` |
| `PostRemoved` | Emitted when a moderator removes a post. | `post_id: u64`, `removed_by: Address` | `post_id`, `removed_by` |
| `ProfileDeletedEvent` | Emitted when a profile is tombstoned along with its last username. | `version: u32`, `user: Address`, `username: String` | `version`, `user` |
| `ProposalCreatedEvent` | Emitted when a pool multi-signature spend proposal is created. | `version: u32`, `pool_id: Symbol`, `proposal_id: u64`, `proposer: Address`, `amount: i128`, `recipient: Address` | `version`, `pool_id`, `proposal_id` |
| `ProposalSignedEvent` | Emitted when an admin signs (approves) a pool proposal. | `version: u32`, `pool_id: Symbol`, `proposal_id: u64`, `signer: Address` | `version`, `pool_id`, `proposal_id` |
| `ProposalExecutedEvent` | Emitted when a pool proposal reaches its signer threshold and the spend is transferred to its recipient. | `version: u32`, `pool_id: Symbol`, `proposal_id: u64`, `amount: i128`, `recipient: Address` | `version`, `pool_id`, `proposal_id` |
| `PoolAdminAddedEvent` | Emitted when an admin is added to a pool's signer set. | `version: u32`, `pool_id: Symbol`, `new_admin: Address` | `version`, `pool_id` |
| `PoolAdminRemovedEvent` | Emitted when an admin is removed from a pool's signer set. | `version: u32`, `pool_id: Symbol`, `admin: Address` | `version`, `pool_id` |
| `PoolThresholdUpdatedEvent` | Emitted when a pool's signer threshold changes. | `version: u32`, `pool_id: Symbol`, `old_threshold: u32`, `new_threshold: u32` | `version`, `pool_id` |
| `DmKeyPublishedEvent` | Emitted when a user registers the X25519 public key used to encrypt direct messages to them; indexers store it for sender lookup. | `version: u32`, `user: Address`, `public_key: BytesN<32>` | `version`, `user` |
| `CredentialAuthorityUpdatedEvent` | Emitted when the trusted credential authority key is set or rotated. `old_authority` is `None` when no authority was previously configured. | `version: u32`, `admin: Address`, `old_authority: Option<BytesN<32>>`, `new_authority: BytesN<32>` | `version`, `admin` |
| `CredentialRootUpdatedEvent` | Emitted when a user replaces their credential Merkle root. | `version: u32`, `user: Address`, `root: BytesN<32>` | `version`, `user` |
| `CredentialVerifiedEvent` | Emitted when a credential proof verifies; `nullifier` is recorded so the same proof cannot be replayed within the epoch. | `version: u32`, `user: Address`, `nullifier: BytesN<32>` | `version`, `user`, `nullifier` |
| `FeeUpdatedEvent` | Emitted when governance changes a basis-point fee; `name` identifies which fee instance changed. | `version: u32`, `name: Symbol`, `old_fee_bps: u32`, `new_fee_bps: u32` | `version`, `name` |
| `TreasuryUpdatedEvent` | Emitted when governance changes a treasury address; `name` identifies which treasury changed. | `version: u32`, `name: Symbol`, `old_treasury: Address`, `new_treasury: Address` | `version`, `name` |
| `RoleGrantedEvent` | Emitted when `sender` grants a role to an account. | `version: u32`, `role: Role`, `account: Address`, `sender: Address` | `version`, `role`, `account` |
| `RoleRevokedEvent` | Emitted when `sender` revokes a role from an account. | `version: u32`, `role: Role`, `account: Address`, `sender: Address` | `version`, `role`, `account` |
| `AdminProposedEvent` | Emitted when a two-step admin handoff proposes a new admin, with the ledger at which the proposal expires. | `version: u32`, `proposer: Address`, `proposed_admin: Address`, `expiry_ledger: u32` | `version`, `proposer` |
| `AdminAcceptedEvent` | Emitted when a proposed admin accepts the handoff. | `version: u32`, `new_admin: Address`, `sender: Address` | `version`, `new_admin` |
| `AdminRevokedEvent` | Emitted when the calling admin renounces admin rights. | `version: u32`, `sender: Address` | `version`, `sender` |
| `GovProposalCreatedEvent` | Emitted when a governance parameter proposal is created. | `version: u32`, `proposal_id: u64`, `proposer: Address`, `parameter: GovParameter`, `new_value: u64` | `version`, `proposal_id` |
| `GovVoteEvent` | Emitted when a governance vote is cast for or against a proposal. | `version: u32`, `proposal_id: u64`, `voter: Address`, `support: bool` | `version`, `proposal_id`, `voter` |
| `GovProposalExecutedEvent` | Emitted when an accepted governance proposal applies its parameter change. | `version: u32`, `proposal_id: u64`, `parameter: GovParameter`, `new_value: u64` | `version`, `proposal_id` |
| `GovProposalVetoedEvent` | Emitted when a governance proposal is vetoed during its time-lock window. | `version: u32`, `proposal_id: u64` | `version`, `proposal_id` |
| `GovDepositEscrowedEvent` | Emitted when a proposer's governance deposit is escrowed. | `version: u32`, `proposal_id: u64`, `proposer: Address`, `token: Address`, `amount: i128` | `version`, `proposal_id`, `proposer` |
| `GovProposalClosedEvent` | Emitted when a governance proposal closes in its terminal status. | `version: u32`, `proposal_id: u64`, `status: GovStatus` | `version`, `proposal_id` |
| `GovDepositRefundedEvent` | Emitted when a proposer's governance deposit is refunded at proposal closure. | `version: u32`, `proposal_id: u64`, `proposer: Address`, `token: Address`, `amount: i128`, `status: GovStatus` | `version`, `proposal_id`, `proposer` |
| `EmergencyBypassEvent` | Emitted when an emergency action executes through the bypass path. | `version: u32`, `action: Symbol` | `version`, `action` |
| `AttestationVerifiedEvent` | Emitted when a registered analytics oracle's signed attestation verifies and is stored; carries the attested creator and ledger window. | `version: u32`, `oracle_name: Symbol`, `report_hash: BytesN<32>`, `creator: Address`, `window_start: u64`, `window_end: u64` | `version`, `oracle_name`, `report_hash` |
| `OracleRegisteredEvent` | Emitted when a new analytics oracle is registered.  `ledger` is the ledger sequence at registration time and serves as the event's timestamp. | `version: u32`, `oracle_name: Symbol`, `pubkey: BytesN<32>`, `ledger: u32` | `version`, `oracle_name` |
| `ProfileCleanupEvent` | Emitted after a bounded profile cleanup pass. | `version: u32`, `user: Address`, `entries_removed: u32` | `version`, `user` |
| `PostCleanupEvent` | Emitted after a bounded post cleanup pass. | `version: u32`, `post_id: u64`, `entries_removed: u32` | `version`, `post_id` |
| `OracleRotatedEvent` | Emitted when an existing analytics oracle's public key is rotated. | `version: u32`, `oracle_name: Symbol`, `old_pubkey: BytesN<32>`, `new_pubkey: BytesN<32>`, `ledger: u32` | `version`, `oracle_name` |
| `PostReportedEvent` | Emitted when a post is reported with the reporter's staked amount. | `version: u32`, `post_id: u64`, `reporter: Address`, `stake_amount: i128` | `version`, `post_id`, `reporter` |
| `PostRemovedByModerationEvent` | Emitted when a reported post is removed by moderation. | `version: u32`, `post_id: u64`, `reporter: Address` | `version`, `post_id`, `reporter` |
| `ReportDismissedEvent` | Emitted when a report is dismissed; `reason` labels the outcome. | `version: u32`, `post_id: u64`, `reporter: Address`, `reason: Symbol` | `version`, `post_id`, `reporter` |
| `PostEditedEvent` | Published by `edit_post` (issue #2013). `content_hash` is the sha256 of the new content; `previous_hash` is the hash that was appended to the post's edit history. | `version: u32`, `post_id: u64`, `author: Address`, `content_hash: BytesN<32>`, `previous_hash: BytesN<32>` | `version`, `post_id`, `author` |
| `PostContentHashSetEvent` | Emitted when an author anchors an off-chain content hash to a post. | `version: u32`, `post_id: u64`, `author: Address`, `content_hash: BytesN<32>` | `version`, `post_id`, `author` |
| `AppealFiledEvent` | Emitted when a moderation appeal is filed for a removed post. | `version: u32`, `post_id: u64`, `appellant: Address` | `version`, `post_id`, `appellant` |
| `AppealResolvedEvent` | Emitted when a moderation appeal resolves, with the verdict. | `version: u32`, `post_id: u64`, `approved: bool` | `version`, `post_id`, `approved` |
| `GovAppealFiledEvent` | Emitted when a governance appeal is filed with its stake and voting deadline. | `version: u32`, `appeal_id: u64`, `post_id: u64`, `appellant: Address`, `stake_amount: i128`, `voting_ends_at: u64` | `version`, `appeal_id`, `post_id` |
| `GovAppealVotedEvent` | Emitted when a weighted governance appeal vote is cast. | `version: u32`, `appeal_id: u64`, `voter: Address`, `support: bool`, `weight: i128` | `version`, `appeal_id`, `voter` |
| `GovAppealResolvedEvent` | Emitted when a governance appeal resolves, including vote tallies and any slashed amounts. | `version: u32`, `appeal_id: u64`, `post_id: u64`, `passed: bool`, `votes_for: i128`, `votes_against: i128`, `moderator_slashed: i128`, `appellant_slashed: i128` | `version`, `appeal_id`, `post_id` |

### linkora-multicall

`LinkoraMulticall` — run several contract calls as one atomic transaction.

A Soroban transaction holds a single `InvokeHostFunction` operation, so
"follow + tip + join pool" normally costs three transactions and three
wallet prompts. `execute` takes the whole list instead and invokes each call
in order from inside one transaction:

- **Atomic.** If any call fails, `execute` fails and the host rolls back
  every change the earlier calls made. There is no partial success.
- **One signature.** The caller authorizes `execute` once. Sub-calls that
  call `caller.require_auth()` (e.g. `follow(caller, …)`, `tip(caller, …)`
  and the token transfer inside `tip`) are covered by that same
  authorization tree, which simulation records for the wallet to sign.
- **Access control.** `execute` requires the caller's auth, and every call
  still runs the target contract's own checks, so a batch can only do what
  the caller could do with separate transactions. A call that acts for a
  different account fails unless that account authorized it too.
- **No re-entry.** A call may not target the multicall contract itself.

Entry points: **2** · Events: **1**

#### Functions

**`execute`**

```rust
pub fn execute(env: Env, caller: Address, calls: Vec<Call>) -> Vec<Val>
```

Invoke every call in `calls`, in order, and return their results in the
same order. Fails, rolling back all of them, if any call fails.

**`get_max_calls`**

```rust
pub fn get_max_calls() -> u32
```

Largest batch `execute` accepts.

#### Events

| Event | Emitted when | Payload | Topics |
| --- | --- | --- | --- |
| `BatchExecutedEvent` | Emitted once per successful batch. | `version: u32`, `caller: Address`, `call_count: u32` | `version`, `caller` |

### linkora-referral

Source: `packages/contracts/contracts/linkora-referral/src/lib.rs`.

Entry points: **11** · Events: **3**

#### Functions

**`initialize`**

```rust
pub fn initialize(env: Env, admin: Address, token_address: Address)
```

Initialise the referral program. Must be called exactly once.

@param admin Address allowed to change the referral rate (governance).
@param token Address of the SEP-41 token used to pay referral rewards.

**`register_code`**

```rust
pub fn register_code(env: Env, user: Address, code: String)
```

Register a referral code for `user`.

Precondition: `user` must authorize the call (`require_auth`).
@param user The wallet that owns the code.
@param code The referral code to register.

**`register_with_code`**

```rust
pub fn register_with_code(env: Env, user: Address, code: String)
```

Attribute `user` to the owner of `code`.

Anti-abuse: a wallet can only use one referral code, ever.

Precondition: `user` must authorize the call (`require_auth`).
@param user The new wallet being referred.
@param code The referral code to use.

**`claim_reward`**

```rust
pub fn claim_reward(env: Env, referred: Address, tip_amount: i128)
```

Pay the referral reward for the first tip of a referred wallet.

The reward is `tip_amount * rate_bps / 10_000` and is transferred from
the referred wallet to the referrer. Only the first tip of a referred
wallet is eligible.

Precondition: `referred` must authorize the call (`require_auth`).
@param referred The wallet that earned the tip.
@param tip_amount The tip amount the reward is calculated from.

**`set_referral_rate`**

```rust
pub fn set_referral_rate(env: Env, new_rate_bps: u32)
```

Change the referral reward rate. Admin (governance) only.

@param new_rate_bps The new rate in basis points (max 10_000 = 100%).

**`get_referral_rate`**

```rust
pub fn get_referral_rate(env: Env) -> u32
```

Read the current referral reward rate in basis points.

**`get_code_owner`**

```rust
pub fn get_code_owner(env: Env, code: String) -> Option<Address>
```

The address that owns a referral code.

**`get_code_of`**

```rust
pub fn get_code_of(env: Env, user: Address) -> Option<String>
```

The referral code registered by an address.

**`get_referrer`**

```rust
pub fn get_referrer(env: Env, user: Address) -> Option<Address>
```

The referrer attributed to a wallet, if any.

**`get_rewarded`**

```rust
pub fn get_rewarded(env: Env, user: Address) -> bool
```

Whether the first-tip referral reward was already paid for a wallet.

**`referral_reward_amount`**

```rust
pub fn referral_reward_amount(tip_amount: i128, rate_bps: u32) -> i128
```

The referral reward for a tip amount at a given rate.

#### Events

| Event | Emitted when | Payload | Topics |
| --- | --- | --- | --- |
| `ReferralRegisteredEvent` | Emitted when a user registers a referral code. | `version: u32`, `user: Address`, `code: String`, `referred: Address` | `version`, `user`, `code` |
| `ReferralRewardPaidEvent` | Emitted when a referral reward is paid out to a referrer. | `version: u32`, `referrer: Address`, `referred: Address`, `tip_amount: i128`, `reward_amount: i128`, `rate_bps: u32` | `version`, `referrer`, `referred` |
| `ReferralRateUpdatedEvent` | Emitted when the referral rate is changed. | `version: u32`, `old_rate_bps: u32`, `new_rate_bps: u32` | `version` |

### linkora-vesting

`LinkoraVesting` — token vesting for creator grant distribution.

The admin locks `total_amount` of a token for a beneficiary. Nothing can be
claimed before the cliff; after that the vested amount grows linearly from
the vest's start until `start + duration`, when everything is vested:

```text
vested(t) = 0                                   if t < start + cliff
          = total * (t - start) / duration      if start + cliff <= t < start + duration
          = total                               if t >= start + duration
```

Revoking a vest freezes the vested amount at the revocation time: the
beneficiary can still claim whatever had vested, and the unvested rest goes
back to the treasury straight away.

Entry points: **12** · Events: **3**

#### Functions

**`initialize`**

```rust
pub fn initialize(env: Env, admin: Address, treasury: Address)
```

One-time setup. `treasury` receives unvested tokens when a vest is revoked.

**`create_vest`**

```rust
pub fn create_vest(env: Env, beneficiary: Address, token: Address, total_amount: i128, cliff_seconds: u64, duration_seconds: u64) -> u64
```

Lock `total_amount` of `token` for `beneficiary`, vesting linearly over
`duration_seconds` from now with nothing claimable before
`cliff_seconds`. The admin funds the vest in the same call. Returns the
new vest id.

**`claim`**

```rust
pub fn claim(env: Env, vest_id: u64) -> i128
```

Transfer everything that has vested and not been claimed yet to the
vest's beneficiary, who must authorize the call. Returns the amount paid.

**`revoke`**

```rust
pub fn revoke(env: Env, vest_id: u64) -> i128
```

Stop a vest. Tokens vested so far stay claimable by the beneficiary;
the unvested rest is returned to the treasury. Returns that amount.

**`set_treasury`**

```rust
pub fn set_treasury(env: Env, treasury: Address)
```

Change where revoked tokens are sent.

**`get_vest`**

```rust
pub fn get_vest(env: Env, vest_id: u64) -> Option<Vest>
```

Returns a vest by ID, if present.
- `vest_id`: Vest identifier.

Returns: `Option<Vest>`.

**`get_vests_of`**

```rust
pub fn get_vests_of(env: Env, beneficiary: Address) -> Vec<u64>
```

Ids of every vest created for `beneficiary`, oldest first.

**`get_vested_amount`**

```rust
pub fn get_vested_amount(env: Env, vest_id: u64) -> i128
```

Total vested so far (claimed or not), frozen at the revocation time for
a revoked vest.

**`get_claimable_amount`**

```rust
pub fn get_claimable_amount(env: Env, vest_id: u64) -> i128
```

What `claim` would pay right now.

**`get_vest_count`**

```rust
pub fn get_vest_count(env: Env) -> u64
```

Returns the total number of vests created.

Returns: `u64`.

**`get_admin`**

```rust
pub fn get_admin(env: Env) -> Option<Address>
```

Get admin.

Returns: `Option<Address>`.

**`get_treasury`**

```rust
pub fn get_treasury(env: Env) -> Option<Address>
```

Get treasury.

Returns: `Option<Address>`.

#### Events

| Event | Emitted when | Payload | Topics |
| --- | --- | --- | --- |
| `VestCreatedEvent` | Emitted when a vesting schedule is created for a beneficiary. | `version: u32`, `vest_id: u64`, `beneficiary: Address`, `token: Address`, `total_amount: i128`, `start_time: u64`, `cliff_seconds: u64`, `duration_seconds: u64` | `version`, `vest_id`, `beneficiary` |
| `TokensClaimedEvent` | Emitted when a beneficiary claims vested tokens; `total_claimed` is the cumulative amount claimed across the vest. | `version: u32`, `vest_id: u64`, `beneficiary: Address`, `amount: i128`, `total_claimed: i128` | `version`, `vest_id`, `beneficiary` |
| `VestRevokedEvent` | Emitted when an admin revokes a vest: `returned_amount` goes back to the admin and `vested_amount` to the beneficiary. | `version: u32`, `vest_id: u64`, `beneficiary: Address`, `returned_amount: i128`, `vested_amount: i128` | `version`, `vest_id`, `beneficiary` |

### token-factory

Source: `packages/contracts/contracts/token-factory/src/lib.rs`.

Entry points: **7** · Events: **2**

#### Functions

**`initialize`**

```rust
pub fn initialize(env: Env, admin: Address, token_wasm_hash: BytesN<32>)
```

Initialise the factory. Must be called exactly once after deployment;
panics with `"already initialized"` on any subsequent call.

@param admin Address stored as the factory administrator; required to
  authorize `update_token_wasm`.
@param token_wasm_hash WASM hash of the SEP-41 token contract that
  `deploy_creator_token` will instantiate for new creator tokens.
Side effects: sets instance storage (`ADMIN`, `TOKEN_WASM`, `INIT`)
and extends the instance TTL.

**`update_token_wasm`**

```rust
pub fn update_token_wasm(env: Env, new_wasm_hash: BytesN<32>)
```

Replace the token WASM hash used for new deployments.
Does NOT retroactively affect already-deployed child tokens.

Precondition: admin-only — requires auth from the address stored by
`initialize`.
@param new_wasm_hash WASM hash used by subsequent `deploy_creator_token` calls.
Side effects: overwrites instance storage (`TOKEN_WASM`) and extends the instance TTL.

**`get_token_wasm_hash`**

```rust
pub fn get_token_wasm_hash(env: Env) -> BytesN<32>
```

Read the currently stored token WASM hash.

@return The WASM hash that `deploy_creator_token` currently deploys.
Side effect: extends the instance TTL on every read.

**`get_token_metadata`**

```rust
pub fn get_token_metadata(env: Env, token: Address) -> Option<TokenMetadata>
```

Look up the on-chain metadata recorded for a deployed creator token.

@param token Address of a token previously returned by `deploy_creator_token`.
@return The token's metadata, or `None` if this factory did not deploy it.

**`get_tokens_by_creator`**

```rust
pub fn get_tokens_by_creator(env: Env, creator: Address) -> Vec<Address>
```

List every token a creator has deployed through this factory.

@param creator Account passed as `deployer` to `deploy_creator_token`.
@return Token addresses in deployment order (empty if none).

**`deploy_creator_token`**

```rust
pub fn deploy_creator_token(env: Env, deployer: Address, name: String, symbol: String, decimals: u32, initial_supply: i128) -> Address
```

Deploy a minimal SEP-41 token contract on behalf of `deployer`.

- Derives a deterministic address via `env.deployer().with_address(deployer, salt)`.
- Initialises the child token (name, symbol, decimals, deployer as admin).
- Mints `initial_supply` to `deployer`.
- Emits `CreatorTokenDeployedEvent`.

Precondition: `deployer` must authorize the call (`require_auth`).
@param deployer Account that will own/administer the new token and receive `initial_supply`.
@param name Human-readable token name.
@param symbol Token symbol/ticker; combined with `deployer` to derive the deployment salt.
@param decimals Decimal places for the new SEP-41 token.
@param initial_supply Amount minted to `deployer` on deployment; skipped if `<= 0`.
@return Address of the newly deployed token contract.

**`derive_salt`**

```rust
pub fn derive_salt(env: &Env, deployer: &Address, symbol: &String) -> BytesN<32>
```

Derive a deterministic CREATE2-style salt for a (deployer, symbol) pair,
so a given deployer can deploy at most one token per symbol at a
predictable address.

@param deployer Account requesting the deployment.
@param symbol Token symbol being deployed.
@return sha256 of `deployer`'s XDR bytes concatenated with `symbol`'s bytes.

#### Events

| Event | Emitted when | Payload | Topics |
| --- | --- | --- | --- |
| `CreatorTokenDeployedEvent` | Emitted when a creator token is successfully deployed via the factory. | `version: u32`, `deployer: Address`, `token_address: Address`, `name: String`, `symbol: String` | `version`, `deployer`, `token_address` |
| `CreatorTokenRegisteredEvent` | Emitted when a deployed creator token is recorded in the metadata registry. | `version: u32`, `creator: Address`, `token_address: Address`, `symbol: String`, `deployed_ledger: u32` | `version`, `creator`, `token_address` |

<!-- generated-contract-reference-end -->


## 1. Stellar HTTP Authentication (v1)

Protected endpoints authenticate the caller by an Ed25519 signature over a message derived
from the request itself. The signature commits to the HTTP method, the request path, and a
hash of the request body, so a credential captured on one endpoint cannot be replayed
against another.

The canonical implementation lives in `packages/types/src/auth.ts` (`buildAuthMessage`,
`canonicalizeAuthPath`) and is shared by the verifier and the first-party clients. External
integrators should implement the format below directly — see the
[migration guide](./MIGRATION_AUTH_V1.md) for a self-contained reference implementation.

### Why the `v1:` prefix

The message begins with a version tag so the scheme can be rotated without a flag day. A
future `v2:` can add fields (a nonce, header binding, the query string) while a server
accepts both prefixes during a transition window, routing each credential to the verifier
that matches its tag. Without the prefix, any change to the layout would require every
client and every server to cut over in the same instant.

The prefix is part of the signed bytes, so it cannot be swapped by an attacker to downgrade
a v2 credential into a v1 one.

---

## 3. The Signed Message

```
v1:{METHOD}:{canonicalPath}:{address}:{timestamp}:{bodyHash}
```

| Field           | Description                                                                |
| --------------- | -------------------------------------------------------------------------- |
| `v1`            | Literal version tag.                                                       |
| `METHOD`        | HTTP method, **upper-cased**: `GET`, `POST`, `PATCH`, `DELETE`.            |
| `canonicalPath` | Request path after canonicalisation — see [§4](#4-canonical-path).         |
| `address`       | Signer's Stellar public key (`G…`), exactly as sent in the header payload. |
| `timestamp`     | Unix epoch in **milliseconds**, as an integer with no separators.          |
| `bodyHash`      | Lowercase hex SHA-256 of the raw body — see [§5](#5-body-hash).            |

Fields are joined with a literal `:`. No field is escaped or length-prefixed. A path _can_
legitimately contain a `:` (`/api/items:batchGet` is a valid URL), so the message is not
unambiguous by construction — it is unambiguous because the last three fields have fixed
shapes (a 56-character base32 address, digits, 64 hex characters), which lets the suffix be
read unambiguously from the right no matter what the path contains.

What gets signed is the **SHA-256 digest of this message**, not the message itself:

```
signature = Ed25519_sign(privateKey, SHA256(message))
```

The digest is signed as 32 raw bytes. The signature is the raw 64-byte Ed25519 output,
base64-encoded for transport.

> **Wallet signers do not do this today.** The rule above is what the server verifies, and it
> is what a signer holding the key directly (`Keypair.sign`) produces. Browser wallets are a
> different matter: Freighter's `signBlob` treats its argument as an opaque **message**, wraps
> it in the SEP-0053 envelope and signs `SHA256("Stellar Signed Message:\n" + blob)` — never
> the 32 raw bytes. It also returns a `Buffer`, not the base64 string its TypeScript signature
> promises. Both facts are verified against a real Freighter 2.0.0 signature. Consequently the
> first-party browser client **does not currently interoperate with this server**, and
> reconciling the two is an open decision, not something this document describes as settled.
> If you sign with a wallet, expect the envelope; if you sign with a library, follow the rule
> above.

---

## 4. Canonical Path

The server canonicalises `req.originalUrl`, which always carries the **full path including
any router mount prefix**. Clients must sign the same absolute path.

The rule, in order:

1. Drop everything from the first `?` onward.
2. Strip all trailing `/`.
3. If the result is empty, use `/`.

| Raw path                 | Canonical path  |
| ------------------------ | --------------- |
| `/api/follows`           | `/api/follows`  |
| `/api/follows/`          | `/api/follows`  |
| `/api/follows//`         | `/api/follows`  |
| `/api/follows?cursor=5`  | `/api/follows`  |
| `/api/follows/?cursor=5` | `/api/follows`  |
| `/`                      | `/`             |
| `//`                     | `/`             |
| `/api//follows`          | `/api//follows` |

Two consequences worth internalising:

- Sign `/api/notifications/preferences`, never the router-relative `/preferences`. Signing
  the relative path produces a different message and the request comes back `401`.
- If your base URL carries a path segment of its own (`https://example.com/indexer`), that
  segment reaches the server as part of `req.originalUrl` but never appears in the path you
  passed to the signer. Keep the base URL an origin only, or include the prefix in the
  signed path.

---

## 5. Body Hash

`bodyHash` is the lowercase hex SHA-256 of the **exact bytes** sent as the request body.

When there is no body, hash the empty string:

```
SHA256("") = e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

This is the value used for every `GET`, and for any request sent without a body. The server
reaches the same value either way: a request with no JSON content type never triggers
body-parser's `verify` hook and its absent raw body is hashed as empty, while a JSON request
with an empty body triggers the hook with a zero-length buffer, which hashes to the same
digest.

> **Hash the bytes you send, not the object you serialised.** Serialise once into a
> variable, then use that same variable for both the hash and the request body. Serialising
> separately for each can yield different bytes — key order, whitespace, number
> formatting — and the signature would then commit to a body that was never sent, producing
> a `401` that is very hard to read.

---

## 6. The Authorization Header

```
Authorization: StellarSig <base64(JSON)>
```

The base64 payload decodes to a JSON object with exactly these three fields:

```json
{
  "address": "G...",
  "timestamp": 1735689600000,
  "signature": "<base64 of the raw 64-byte Ed25519 signature>"
}
```

The header value is the literal `StellarSig`, one space, then the base64 payload. The parser
splits on a single space and rejects anything else, so the payload must not contain spaces.

`address` and `timestamp` are sent in the clear **and** covered by the signature — the
server uses the transmitted values to rebuild the message, then checks the signature against
it. Tampering with either produces a message that no longer verifies.

---

## 7. Verification Order and Error Codes

The server checks in this order and returns on the first failure:

| Order | Check                                 | Status | Code                  |
| ----- | ------------------------------------- | ------ | --------------------- |
| 1     | Header present, parsable, all fields  | `400`  | `INVALID_AUTH_HEADER` |
| 2     | `timestamp` is not in the future      | `403`  | `INVALID_TIMESTAMP`   |
| 3     | `timestamp` is at most 30 s old       | `403`  | `EXPIRED_TIMESTAMP`   |
| 4     | Signature matches the rebuilt message | `401`  | `INVALID_SIGNATURE`   |

Errors carry the shape:

```json
{
  "error": {
    "code": "INVALID_SIGNATURE",
    "message": "Invalid signature",
    "requestId": "..."
  }
}
```

**The order matters when diagnosing a replay.** Timestamp checks run before the signature
check, so an expired credential returns `403` regardless of which path it is presented at —
you will not see the `401` that a wrong path would otherwise produce. A credential replayed
against a different path _within_ the tolerance window is what yields `401`.

The tolerance is 30 000 ms, defined by `SIGNATURE_TIMESTAMP_TOLERANCE_MS` in
`services/indexer/src/middleware/stellarAuth.ts`. Clock skew between client and server eats
directly into this budget; a client running more than 30 s fast is rejected outright as
`INVALID_TIMESTAMP`.

---

## 8. Worked Example

Every value below is reproducible — the keypair is seeded with 32 bytes of `0x07`.

```
address     GDVEU3DD4KOFECV66VIHWEZOYX4ZKR3WV27L464SIIPOU2IUI3JCZA57
method      POST
path        /api/follows
timestamp   1735689600000
body        {"followee":"GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H"}
```

Step 1 — hash the body:

```
bodyHash = 420fe3b7b804bb866cbfeb113d913ba1543099424aed7694297cc3f042ee29a9
```

Step 2 — build the message:

```
v1:POST:/api/follows:GDVEU3DD4KOFECV66VIHWEZOYX4ZKR3WV27L464SIIPOU2IUI3JCZA57:1735689600000:420fe3b7b804bb866cbfeb113d913ba1543099424aed7694297cc3f042ee29a9
```

Step 3 — digest it (base64, for inspection):

```
1bWsu8SkJG10Q5vEoWQZdo3ZIbseNrILzJmuOsP2VyM=
```

Step 4 — sign the digest and base64 the signature:

```
evOK1CFjMZSTvHtuXrxhDVImMQi9JByqzurli1avrRrEPyjvhhQHYwyAmJLvicSAgHEnOte0qXFBlafhOHjtAw==
```

Step 5 — assemble the header:

```
Authorization: StellarSig eyJhZGRyZXNzIjoiR0RWRVUzREQ0S09GRUNWNjZWSUhXRVpPWVg0WktSM1dWMjdMNDY0U0lJUE9VMklVSTNKQ1pBNTciLCJ0aW1lc3RhbXAiOjE3MzU2ODk2MDAwMDAsInNpZ25hdHVyZSI6ImV2T0sxQ0ZqTVpTVHZIdHVYcnhoRFZJbU1RaTlKQnlxenVybGkxYXZyUnJFUHlqdmhoUUhZd3lBbUpMdmljU0FnSEVuT3RlMHFYRkJsYWZoT0hqdEF3PT0ifQ==
```

Note that this example's timestamp is long past, so replaying it against a live server
returns `403 EXPIRED_TIMESTAMP`. It is for verifying your message construction, not for
testing a live endpoint.

---

## 9. Protected Endpoints

| Method | Path                             | Body |
| ------ | -------------------------------- | ---- |
| `POST` | `/api/notifications/register`    | JSON |
| `POST` | `/api/notifications/deregister`  | JSON |
| `GET`  | `/api/notifications/preferences` | none |
| `POST` | `/api/notifications/preferences` | JSON |
| `POST` | `/api/messages`                  | JSON |

All other indexer endpoints are public reads and take no `Authorization` header.

---

## 10. Known Limitations of v1

The signature covers the method, the canonical path, and the body. Everything else about the
request — headers, query string, transport — is outside it. Three consequences deserve to be
stated plainly.

### 10.1 The query string is not signed

Canonicalisation strips everything after `?` before signing, so query parameters are **not**
authenticated. A credential captured for `/api/posts?limit=10` is equally valid for
`/api/posts?limit=1000` within the tolerance window.

No currently protected endpoint reads query parameters, so there is nothing to tamper with
today. That is a property of the current route set, not a guarantee of the scheme — **do not
add a query parameter to a protected endpoint** without moving it into the body or extending
the scheme to `v2`.

### 10.2 There is no nonce — identical replay stays possible

The scheme binds a credential to _a_ request shape, not to _one_ delivery of it. Anyone who
observes a request can resend it byte-for-byte — same method, same path, same body — and it
will be accepted until the 30-second window closes. For a non-idempotent endpoint that means
the action happens twice.

The window is the only bound. Defending against identical replay needs a nonce carried in
the signed message plus server-side storage of spent nonces for at least the tolerance
period, which v1 does not have. Until then, TLS is what stands between an observer and a
replayable credential: **these endpoints must not be served over plaintext HTTP.**

### 10.3 A non-JSON body would go unsigned

The server captures the raw body through `express.json({ verify })`, and body-parser only
invokes that hook when the request's `Content-Type` is JSON. For any other content type the
raw body is never captured, `bodyHash` falls back to the hash of the empty string, and the
body travels **entirely outside the signature** — a `multipart/form-data` upload on a
protected route would be freely tamperable while the request still verifies.

Every protected endpoint is JSON-only today, so this is latent rather than live. It becomes a
live vulnerability the moment a protected route accepts another content type. **Any new
protected endpoint must be JSON**, or the raw-body capture in
`services/indexer/src/middleware/rawBody.ts` must be widened to cover its content type first.
