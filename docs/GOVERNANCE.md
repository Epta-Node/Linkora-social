# Linkora On-Chain Governance Guide

This guide explains how Linkora's on-chain governance works for community
members: what it controls, how to submit a proposal, how voting and quorum
work, and what happens when a proposal passes. It is written against the
current contract implementation in
`packages/contracts/contracts/linkora-contracts/src/lib.rs`; where this guide
and the contract disagree, the contract wins.

## 1. Overview — what governance controls

Governance changes protocol parameters through proposals that token holders
vote on. A proposal targets exactly one parameter from the `GovParameter`
enum:

| Parameter             | What it changes                                   | Allowed values            |
| --------------------- | ------------------------------------------------- | ------------------------- |
| `FeeBps`              | Protocol fee rate, in basis points (100 = 1%)     | 0–10,000                  |
| `Treasury`            | Treasury address (uses `new_address`, see below)  | Any non-default address   |
| `TipCooldownWindow`   | Per-tipper/per-post tip cooldown, in ledgers      | 1 or more                 |
| `GovQuorum`           | Approval percentage a proposal needs (see §4)     | 1–100, at least the floor |
| `GovTimeLock`         | Timelock length for future proposals, in ledgers  | 1–120,960                 |
| `GovVoteWindow`       | Voting window for future proposals, in ledgers    | 1 or more                 |
| `ModerationSlashBps`  | Moderation slash rate, in basis points            | 0–10,000                  |

Governance does **not** directly control the moderator list or every config
value. Moderators are managed through role grants (`grant_role` /
`revoke_role`, admin-only), and some settings — for example
`MIN_POST_INTERVAL_SECONDS` (the minimum seconds between posts, default 10)
— are changed by an admin calling `set_min_post_interval_seconds`, not by a
governance proposal, because they are not `GovParameter` variants. See the
walkthrough in §6 for what that means in practice.

Before anyone can propose, an admin must initialize governance once with
`gov_init_config(admin, quorum, time_lock_ledgers, vote_window_ledgers,
quorum_decay_rate_bps, quorum_floor)`. Until then, `gov_propose` fails with
"governance not configured". Anyone can read the live configuration with
`gov_get_config` — always check it before proposing, because the values are
deployment-specific (see §4).

## 2. Submitting a proposal

Call `gov_propose(proposer, parameter, new_value, new_address, metadata)`.
It returns the new proposal ID (IDs start at 1 and increase by one).

Required fields:

- **`proposer`** — your Stellar address; you must sign the transaction.
  There is currently **no minimum deposit** and no token-balance requirement
  to propose.
- **`parameter`** — one of the `GovParameter` values in the table above.
- **`new_value`** — the proposed integer value. It must fit in a `u32` and
  satisfy the range for that parameter (table above). For `Treasury`
  proposals the value is unused; pass `0`.
- **`new_address`** — required only for `Treasury` proposals (the new
  treasury address); pass `null`/`None` otherwise.
- **`metadata`** — title, description, and rationale. Either all three are
  empty, or the title must be 1–100 characters, the description 1–1,000
  characters, and the rationale at most 5,000 characters. Please include
  metadata: it is what voters read.

When a proposal is created, the contract **snapshots** the current
`vote_window_ledgers`, `quorum`, `quorum_decay_rate_bps`, and `quorum_floor`
into the proposal, along with the current `time_lock_ledgers`. Later config
changes do not affect proposals that already exist.

Proposals cannot be created or voted on while the Governance module is
paused.

### Via the SDK

The TypeScript SDK (`packages/sdk`) exposes `govPropose`, `govVote`,
`govExecute`, `govGetProposal`, `effectiveQuorum`, and `govVeto`, which
return transaction XDR to sign and submit. Note: at the time of writing the
SDK's `govPropose` helper does not yet pass the `metadata` argument the
contract requires, so prefer the Stellar CLI (below) for proposals until
the SDK catches up.

### Via the Stellar CLI

```bash
stellar contract invoke \
  --network testnet \
  --source-account <your-identity> \
  --id "$CONTRACT_ID" \
  -- gov_propose \
    --proposer "$YOUR_ADDRESS" \
    --parameter FeeBps \
    --new-value 250 \
    --new-address null \
    --metadata '{"title":"Set fee to 2.5%","description":"Raise FeeBps to 250","rationale":"..."}'
```

## 3. Voting

Call `gov_vote(voter, proposal_id, support)` where `support` is `true`
(vote for) or `false` (vote against). There is no abstain option.

- **Eligible voters:** any address may vote; the contract does not check a
  token balance. You must sign with the voting address.
- **Vote weight:** one address, one vote. `votes_for` and `votes_against`
  are simple counts, not token-weighted.
- **One vote per address:** voting twice on the same proposal fails with
  "already voted", and votes cannot be changed.
- **Voting period:** from the proposal's `created_ledger` until
  `created_ledger + vote_window_ledgers` (inclusive), using the snapshotted
  window. Voting after that fails with "vote window closed".
- **Delegation:** `gov_delegate(delegator, delegate)` records a delegate
  (and `gov_revoke_delegation` / `gov_get_delegate` manage it), but note
  that delegation is currently only recorded — `gov_vote` does not apply
  delegated weight, so a delegate's vote still counts once.

## 4. Quorum and threshold

A proposal passes when, at execution time:

```
approval_pct = votes_for * 100 / (votes_for + votes_against)   (integer division)
approval_pct >= effective_quorum
```

Important details:

- Quorum here is an **approval percentage of votes cast**, not a share of
  circulating supply and not a minimum turnout. At least one vote must be
  cast ("no votes cast" otherwise).
- The **effective quorum decays** over time so old proposals are not stuck
  forever:

  ```
  elapsed         = current_ledger - created_ledger
  decay           = elapsed * quorum_decay_rate_bps / 10,000
  effective_quorum = max(quorum_floor, quorum - decay)
  ```

  using the proposal's snapshotted values. Read it live with
  `effective_quorum(proposal_id)`.
- Because approval is a percentage of votes cast, a single "for" vote and
  no "against" votes is 100% approval and passes any quorum up to 100.

### Current parameter values

Governance values are set per deployment by `gov_init_config`; there are no
hard-coded production defaults in the contract, so read them from the
deployed contract with `gov_get_config` before relying on them. For
reference:

| Value                    | Source / reference value                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `quorum`                 | Deployment-specific (1–100). Contract test setup uses 60.                                |
| `time_lock_ledgers`      | Deployment-specific (1–120,960). Contract test setup uses 100.                           |
| `vote_window_ledgers`    | Deployment-specific (≥1). Contract test setup uses 200.                                  |
| `quorum_decay_rate_bps`  | Deployment-specific (0–10,000). Contract test setup uses 50.                             |
| `quorum_floor`           | Deployment-specific (≤ quorum). Contract test setup uses 30.                             |
| `proposal_expiry_ledgers`| Set to 0 by `gov_init_config` (no expiry) unless changed by a later upgrade.             |
| `FeeBps`                 | Set at `initialize`; deployment guide example uses 250 (2.5%). Read with `get_fee_bps`.  |
| `TipCooldownWindow`      | Default 17,280 ledgers (~1 day at ~5s/ledger) at initialization.                         |
| `ModerationSlashBps`     | Default 0 at initialization.                                                             |
| `MIN_POST_INTERVAL_SECONDS` | Default 10 seconds; admin-set, not governable (see §1 and §6).                        |

Ledger counts convert to wall-clock time at roughly 5 seconds per ledger,
but always reason in ledgers — that is what the contract checks.

## 5. Execution

After voting ends, the proposal sits in its **timelock**: it can only be
executed once the current ledger reaches

```
created_ledger + vote_window_ledgers + time_lock_ledgers
```

(using the proposal's snapshotted window and timelock). Executing earlier
fails with "time-lock not expired".

- **Who can execute:** anyone. Call `gov_execute(proposal_id)`; no
  signature from the proposer or an admin is required.
- **What happens:** the contract re-checks the approval percentage against
  the effective quorum, applies the parameter change, marks the proposal
  `Executed`, and emits a `gov_proposal_executed` event. If quorum is not
  met, execution fails with "quorum not met" and the proposal stays
  `Active` — it is not automatically marked `Failed`.
- **Expiry:** if the proposal's `expiry_ledgers` is non-zero, execution
  must happen before `created_ledger + expiry_ledgers`. With the current
  `gov_init_config`, expiry is 0 (no expiry).
- **Veto:** during the timelock window only (after voting ends, before the
  timelock expires), a pool's admins can veto: `gov_veto(signers, pool_id,
  proposal_id)` requires at least the pool's `threshold` of its admins to
  sign. A vetoed proposal is marked `Vetoed` and can never execute.
- **Statuses:** proposals are `Active`, then `Executed` or `Vetoed`.
  (`Passed` and `Failed` exist in the `GovStatus` enum but the current
  contract does not set them.)

## 6. Example walkthrough (testnet)

The original request for this guide used changing `MIN_POST_INTERVAL_SECONDS`
as the example. As noted in §1, that value is **not** a `GovParameter`, so
it cannot be changed by proposal today — an admin changes it directly:

```bash
stellar contract invoke --network testnet --source-account <admin-identity> \
  --id "$CONTRACT_ID" -- set_min_post_interval_seconds \
  --admin "$ADMIN_ADDRESS" --interval 30

# Confirm:
stellar contract invoke --network testnet --source-account <any-identity> \
  --id "$CONTRACT_ID" -- get_min_post_interval_seconds
```

The full proposal → vote → execute lifecycle below therefore uses the
closest governable equivalent, `FeeBps`, and is runnable against a testnet
deployment where governance has been initialized. On a fresh test deployment
an admin first runs `gov_init_config` — for a quick walkthrough, small
values such as quorum `1`, timelock `2`, vote window `5`, decay `0`, floor
`1` keep the wait short (this mirrors `tests/integration/e2e-governance.test.ts`).

```bash
export CONTRACT_ID=<deployed-linkora-contract-id>
export YOUR_ADDRESS=<your-stellar-address>

# 0. Read the current config and fee
stellar contract invoke --network testnet --source-account <your-identity> \
  --id "$CONTRACT_ID" -- gov_get_config
stellar contract invoke --network testnet --source-account <your-identity> \
  --id "$CONTRACT_ID" -- get_fee_bps

# 1. Submit a proposal to set FeeBps to 250 (2.5%). Note the returned ID.
stellar contract invoke --network testnet --source-account <your-identity> \
  --id "$CONTRACT_ID" -- gov_propose \
    --proposer "$YOUR_ADDRESS" \
    --parameter FeeBps \
    --new-value 250 \
    --new-address null \
    --metadata '{"title":"Set protocol fee to 2.5%","description":"Change FeeBps to 250","rationale":"Walkthrough example"}'

# 2. Vote for it (replace 1 with the proposal ID from step 1)
stellar contract invoke --network testnet --source-account <your-identity> \
  --id "$CONTRACT_ID" -- gov_vote \
    --voter "$YOUR_ADDRESS" --proposal-id 1 --support true

# 3. Inspect the proposal and its effective quorum
stellar contract invoke --network testnet --source-account <your-identity> \
  --id "$CONTRACT_ID" -- gov_get_proposal --proposal-id 1
stellar contract invoke --network testnet --source-account <your-identity> \
  --id "$CONTRACT_ID" -- effective_quorum --proposal-id 1

# 4. Wait until current ledger >= created_ledger + vote_window + time_lock,
#    then execute (anyone may call this)
stellar contract invoke --network testnet --source-account <your-identity> \
  --id "$CONTRACT_ID" -- gov_execute --proposal-id 1

# 5. Confirm execution: status is Executed and the fee changed
stellar contract invoke --network testnet --source-account <your-identity> \
  --id "$CONTRACT_ID" -- gov_get_proposal --proposal-id 1
stellar contract invoke --network testnet --source-account <your-identity> \
  --id "$CONTRACT_ID" -- get_fee_bps
```

With one "for" vote and no "against" votes, approval is 100%, so the
proposal passes any configured quorum once the timelock expires. On a live
deployment, expect other voters, a longer vote window and timelock, and a
possible pool-admin veto during the timelock (§5).

## Related documentation

- [Contract API Reference](./CONTRACT_API.md) — full function reference
- [SDK Reference](./SDK_REFERENCE.md) — TypeScript client methods
- [Deployment Guide](./DEPLOYMENT_GUIDE.md) — deploying and initializing
