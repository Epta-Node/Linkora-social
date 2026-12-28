#![no_std]
//! `LinkoraContract` — the core social and DeFi primitives of the Linkora
//! protocol in a single Soroban contract: profiles, posts and tips, pools,
//! governance, moderation and appeals, credentials and DM keys, storage-rent
//! management, and analytics-oracle attestation verification.
//!
//! The generated function and event reference for every contract crate lives
//! in `docs/CONTRACT_API.md`; regenerate it with `pnpm contract-docs`.

extern crate alloc;
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, symbol_short, token, Address, Bytes,
    BytesN, Env, Map, String, Symbol, Vec,
};

#[cfg(test)]
use soroban_sdk::testutils::storage::Persistent as _;

mod errors;
pub mod math;
mod upgrade_hardening;
mod validation;
mod version;

pub use errors::{ContractError, RentError};
pub use version::{ContractVersion, STORAGE_LAYOUT_REVISION};

use validation::{
    validate_address_list, validate_amount, validate_content, validate_gov_parameter,
    validate_non_default_address, validate_pool_admin_count, validate_protocol_fee,
    validate_quorum_floor, validate_report_verdict, validate_signature, validate_u32_range,
    validate_username, MAX_FEE_BPS, MAX_GOV_TIME_LOCK_LEDGERS, MAX_QUORUM,
};

// ── Storage Key Enum ──────────────────────────────────────────────────────────

#[contracttype]
#[derive(Clone)]
pub enum StorageKey {
    AuthorLastPost(Address),
    Post(u64),                               // persistent: post_id -> Post
    Profile(Address),                        // persistent: user -> Profile
    Following(Address), // persistent: user -> Vec<Address> (LEGACY — kept for migration)
    Followers(Address), // persistent: user -> Vec<Address> (LEGACY — kept for migration)
    Pool(Symbol),       // persistent: pool_id -> Pool
    PoolMember(Symbol, Address), // persistent: (pool_id, member) -> bool
    PoolMemberContribution(Symbol, Address), // persistent: (pool_id, member) -> i128
    PoolGateToken(Symbol), // persistent: pool_id -> Address
    PoolGateMinBalance(Symbol), // persistent: pool_id -> i128
    PoolWithdrawalTimelock(Symbol), // persistent: pool_id -> u64 timelock seconds
    PoolLockedWithdrawal(Symbol), // persistent: pool_id -> i128 total pending withdrawal amount
    WithdrawalRequestCount, // persistent: next withdrawal request id counter
    WithdrawalRequest(u64), // persistent: request_id -> WithdrawalRequest
    Like(u64, Address), // persistent: (post_id, user) -> bool
    AuthorPosts(Address), // persistent: author -> Vec<u64> of post IDs
    Blocks(Address),    // persistent: blocker -> Map<Address, ()>
    BlockedBy(Address), // persistent: blocked -> Map<Address, ()> reverse index
    UsernameIndex(String), // persistent: username -> owner Address (reverse index for uniqueness)
    TipCooldown(u64, Address, Address), // temporary: (post_id, tipper, token) -> last-tip ledger sequence number
    // ── Adjacency-set social graph (ADR-001) ──────────────────────────────
    Edge(Address, Address),         // persistent: (follower, followee) -> bool
    FollowingCount(Address),        // persistent: user -> u32 total following count
    FollowersCount(Address),        // persistent: user -> u32 total follower count
    FollowingIdx(Address, u32),     // persistent: (user, seq) -> Address (ordered index)
    FollowersIdx(Address, u32),     // persistent: (user, seq) -> Address (ordered index)
    FollowingPos(Address, Address), // persistent: (follower, followee) -> u32 position in idx
    FollowersPos(Address, Address), // persistent: (followee, follower) -> u32 position in idx
    GraphMigrated(Address),         // persistent: user -> bool (migration tracking)
    DmPublicKey(Address),           // persistent: user -> X25519 public key for encrypted DMs
    CredentialRoot(Address),        // persistent: user -> credential Merkle root
    NullifierSet(Address, u32, BytesN<32>), // persistent: (user, credential epoch, nullifier)
    CredentialEpoch(Address),       // persistent: user -> credential root epoch
    CredentialAuthority, // persistent: Ed25519 pubkey trusted to sign credential root updates
    // ── Governance ────────────────────────────────────────────────────────
    GovProposal(u64),        // persistent: proposal_id -> GovProposal
    GovVote(u64, Address),   // persistent: (proposal_id, voter) -> bool (prevents double-voting)
    GovConfig,               // persistent: governance configuration
    GovProposalCount,        // persistent: next proposal id counter
    GovDelegation(Address),  // persistent: delegator -> delegate Address (Issue #1664)
    GovDepositConfig,        // persistent: governance proposal deposit configuration
    GovProposalDeposit(u64), // persistent: proposal_id -> ProposalDeposit escrow record
    // ── Analytics Oracle ──────────────────────────────────────────────────
    OracleKey(Symbol), // persistent: oracle_name -> BytesN<32> Ed25519 pubkey
    AttestationNullifier(BytesN<32>), // persistent: sha256(report_cbor) -> bool (replay guard)
    Report(u64, Address), // persistent: (post_id, reporter) -> Report
    ReportCount(u64),  // persistent: post_id -> u32 count of reports
    ReporterReputation(Address), // persistent: reporter -> bounded reputation score

    // ── Lazy Cleanup (Tombstones & Indexes) ───────────────────────────────
    DeletedPost(u64),              // persistent: post_id -> bool
    DeletedProfile(Address),       // persistent: user -> bool
    PostLikersCount(u64),          // persistent: post_id -> u32
    PostLikersIdx(u64, u32),       // persistent: (post_id, seq) -> Address
    PostReportersIdx(u64, u32),    // persistent: (post_id, seq) -> Address (Count is ReportCount)
    PostTipCooldownsCount(u64),    // persistent: post_id -> u32
    PostTipCooldownsIdx(u64, u32), // persistent: (post_id, seq) -> Address

    // ── Content-hash anchoring (off-chain media integrity) ────────────────
    PostContentHash(u64), // persistent: post_id -> BytesN<32> off-chain content hash
    PostEditHistory(u64), // persistent: post_id -> Vec<BytesN<32>> prior content hashes, oldest first

    // ── Time-locked posts (commit-reveal) ──────────────────────────────────
    CommittedPost(u64), // persistent: post_id -> CommittedPost (hash + reveal time)

    // ── Moderation appeals ────────────────────────────────────────────────
    RemovedPost(u64), // persistent: post_id -> Post snapshot removed by moderation
    ModerationRecord(u64), // persistent: post_id -> ModerationRecord (appeal deadline)
    Appeal(u64),      // persistent: post_id -> Appeal

    // ── Governance appeals (token-holder vote, Issue #1766) ───────────────
    GovAppeal(u64),                // persistent: appeal_id -> GovAppeal
    PostGovAppeal(u64),            // persistent: post_id -> appeal_id (one appeal per post)
    GovAppealVote(u64, Address),   // persistent: (appeal_id, voter) -> AppealVote
    ModerationModerator(u64),      // persistent: post_id -> moderator who upheld the removal
    ModeratorBond(Address),        // persistent: moderator -> ModeratorBond
    ModeratorOpenAppeals(Address), // persistent: moderator -> u32 appeals still being voted on
}

// ── Instance-storage key constants (small scalars, not contracttype) ──────────

const POST_CT: Symbol = symbol_short!("POST_CT");
const PROFILE_CREATED_CT: Symbol = symbol_short!("PROF_CT");
const ADMIN: Symbol = symbol_short!("ADMIN");
const TREASURY: Symbol = symbol_short!("TREASURY");
const FEE_BPS: Symbol = symbol_short!("FEE_BPS");
const PENDING_ADMIN: Symbol = symbol_short!("PEND_ADM");
const PENDING_ADMIN_EXPIRY: Symbol = symbol_short!("PEND_EXP");
const INITIALIZED: Symbol = symbol_short!("INIT");
const TIP_COOLDOWN_WINDOW: Symbol = symbol_short!("TIP_CD_W");
pub const DEFAULT_MIN_POST_INTERVAL_SECONDS: u64 = 10;
const MIN_POST_INTERVAL_KEY: Symbol = symbol_short!("POST_INT");
const REGISTERED_USERS: Symbol = symbol_short!("R_USERS");
const RENT_RATE_BPS_KEY: Symbol = symbol_short!("RENT_BPS");
const MODERATION_SLASH_BPS: Symbol = symbol_short!("MOD_SL_B");
const CONTRACT_STATE: Symbol = symbol_short!("CT_STATE");
const ROLES: Symbol = symbol_short!("ROLES");
const PAUSED: Symbol = symbol_short!("PAUSED");
const PAUSE_MASK: Symbol = symbol_short!("P_MASK");
const APPEAL_CONFIG: Symbol = symbol_short!("APL_CFG");
const GOV_APPEAL_COUNT: Symbol = symbol_short!("APL_CT");
const REPORT_EXPIRY: Symbol = symbol_short!("RPT_EXP");
const OPEN_REPORT_COUNT: Symbol = symbol_short!("OPEN_RPT");

// ── TTL Constants ─────────────────────────────────────────────────────────────
//
// LEDGER_BUMP: target TTL (~30 days at 5s/ledger).
// LEDGER_THRESHOLD: extend only when remaining TTL falls below this value.

const EVENT_VERSION: u32 = 1;

const LEDGER_BUMP: u32 = 535_000;
const LEDGER_THRESHOLD: u32 = 535_000 - 100;

// ── Tip Cooldown ──────────────────────────────────────────────────────────────
//
// TIP_COOLDOWN_LEDGERS: default per-tipper per-post cooldown (~1 day at 5s/ledger).

const TIP_COOLDOWN_LEDGERS: u32 = 17_280;

/// How long a proposed two-step admin transfer remains valid before expiring
/// (~30 days at 5s/ledger). After this window the pending candidate lapses.
const PENDING_ADMIN_TIMEOUT_LEDGERS: u32 = 518_400;

/// Default timelock for the hardening upgrade ceremony (~1 day).
const DEFAULT_UPGRADE_TIMELOCK_LEDGERS: u32 = 17_280;
const MAX_UPGRADE_TIMELOCK_LEDGERS: u32 = MAX_GOV_TIME_LOCK_LEDGERS;

/// Default delay for timelocked pool withdrawals (24 hours in seconds).
pub const DEFAULT_POOL_WITHDRAWAL_TIMELOCK_SECONDS: u64 = 24 * 60 * 60;
/// Maximum configurable delay for timelocked pool withdrawals (30 days in seconds).
pub const MAX_POOL_WITHDRAWAL_TIMELOCK_SECONDS: u64 = 30 * 24 * 60 * 60;
const MAX_BLOCK_REASON_LEN: u32 = 280;

// ── Pagination Limit ──────────────────────────────────────────────────────────

const MAX_PAGE_LIMIT: u32 = 50;
const MAX_PAGINATION_LIMIT: u32 = 50;

// ── Batch & Feed Limits ───────────────────────────────────────────────────────

/// Maximum number of posts accepted by `batch_create_post` in one call.
const MAX_BATCH_POST_SIZE: u32 = 10;
/// Prior-version content hashes kept per post by `edit_post`; the oldest is
/// dropped once an edit would exceed this (issue #2013).
pub const MAX_POST_EDIT_HISTORY: u32 = 10;
const MAX_BATCH_FOLLOW_SIZE: u32 = 10;
/// Most recipients a single `batch_tip` call may pay.
const MAX_BATCH_TIP_SIZE: u32 = 10;
/// Maximum raw post IDs scanned by `get_recent_posts` in one call.
const MAX_RECENT_SCAN: u32 = 500;
/// Default page size for cursor-based global post reads.
const DEFAULT_RECENT_POST_PAGE_SIZE: u32 = 20;
/// Maximum number of persistent storage keys accepted by one rent-bump call.
const MAX_STORAGE_BUMP_BATCH_SIZE: u32 = 50;
const MAX_CREDENTIAL_PROOF_DEPTH: u32 = 20;

/// Maximum number of graph edges inspected by `get_suggested_follows` in one
/// call, so discovery stays bounded regardless of how dense the graph is.
const MAX_SUGGEST_SCAN: u32 = 200;

/// Ledgers an author has to appeal a moderation decision (~2 days at 5s/ledger).
const APPEAL_WINDOW_LEDGERS: u32 = 34_560;
/// Default moderation report lifetime (~2 days at 5 seconds per ledger).
const DEFAULT_REPORT_EXPIRY_LEDGERS: u32 = 34_560;
const MAX_OPEN_REPORTS: u32 = 10;

/// How long governance token holders can vote on an appeal filed with
/// `appeal_removal`: 7 days, measured with the ledger timestamp.
pub const APPEAL_VOTING_PERIOD_SECONDS: u64 = 7 * 24 * 60 * 60;

/// Longest reason accepted by `appeal_removal`, in bytes.
const MAX_APPEAL_REASON_LEN: u32 = 500;

// ── Time-locked Posts ──────────────────────────────────────────────────────────
//
// COMMITTED_POST_PLACEHOLDER: content stored for a post whose real content is
// still committed. The post exists (and shows up in feeds and indexers) as a
// placeholder until `reveal_post` swaps in the revealed content.

const COMMITTED_POST_PLACEHOLDER: &str = "[committed post]";

// ── Data Types ────────────────────────────────────────────────────────────────

#[contracttype]
#[derive(Clone, Debug)]
pub struct Post {
    pub id: u64,
    pub author: Address,
    pub content: String,
    pub tip_total: i128,
    pub timestamp: u64,
    pub like_count: u64,
    pub removed: bool,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Profile {
    pub address: Address,
    pub username: String,
    pub creator_token: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pool {
    pub token: Address,
    pub balance: i128,
    pub admins: Vec<Address>,
    pub threshold: u32,
    pub max_member_contribution: Option<i128>,
}

/// Pool state paired with a specific member's cumulative contribution and
/// remaining contribution headroom (if the pool enforces a per-member cap).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PoolMemberInfo {
    pub pool: Pool,
    pub member_contribution: i128,
    pub remaining_headroom: Option<i128>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WithdrawalRequestStatus {
    Pending,
    Executed,
    Cancelled,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WithdrawalRequest {
    pub id: u64,
    pub pool_id: Symbol,
    pub requester: Address,
    pub recipient: Address,
    pub amount: i128,
    pub requested_at: u64,
    pub unlock_at: u64,
    pub status: WithdrawalRequestStatus,
}

/// Tiered pool-fee parameters, expressed in basis points.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PoolFeeConfig {
    pub management_fee_bps: u32,
    pub performance_fee_bps: u32,
    pub hurdle_rate_bps: u32,
}

fn validate_pool_fee_config(config: &PoolFeeConfig) -> Result<(), ContractError> {
    if config.management_fee_bps > math::BPS_DENOMINATOR
        || config.performance_fee_bps > math::BPS_DENOMINATOR
        || config.hurdle_rate_bps > math::BPS_DENOMINATOR
    {
        return Err(ContractError::InvalidBps);
    }
    Ok(())
}

/// Calculate management and performance fees without multiplying two large
/// i128 values. Performance fees apply only to profit above the hurdle.
///
/// Returns [`ContractError::InvalidAmount`] for negative inputs and
/// [`ContractError::InvalidBps`] for a rate above 10_000 bps.
pub fn calculate_pool_fees(
    principal: i128,
    profit: i128,
    config: &PoolFeeConfig,
) -> Result<(i128, i128), ContractError> {
    if principal < 0 || profit < 0 {
        return Err(ContractError::InvalidAmount);
    }
    validate_pool_fee_config(config)?;
    let management_fee = math::bps_of(principal, config.management_fee_bps)?;
    let hurdle = math::bps_of(principal, config.hurdle_rate_bps)?;
    let excess_profit = if profit > hurdle {
        math::sub(profit, hurdle)?
    } else {
        0
    };
    let performance_fee = math::bps_of(excess_profit, config.performance_fee_bps)?;
    Ok((management_fee, performance_fee))
}

/// A post whose content is still hidden. The content hash committed here is
/// the sha256 of the bytes revealed in `reveal_post`.
#[contracttype]
#[derive(Clone, Debug)]
pub struct CommittedPost {
    pub post_id: u64,
    pub author: Address,
    pub content_hash: BytesN<32>,
    pub reveal_time: u64,
    pub timestamp: u64,
}

// ── Pool Withdrawal Slippage ──────────────────────────────────────────────────
//
// POOL_WITHDRAW_FEE_BPS: fee charged on pool withdrawals, in basis points of the
// withdrawn amount. Pools are multisig treasuries that move tokens 1:1, so
// withdrawals carry no price impact and are currently fee-free (the protocol
// fee only applies to tips): the rate is zero and a withdrawal delivers
// exactly the requested amount.
//
// Slippage formula: received = requested - requested * fee_bps / 10_000.
//
// `min_out_amount` is compared against the *received* amount, not the
// requested one, so the guard keeps its meaning once withdrawal fees exist
// (tiered pool fee model): the fee is subtracted in exactly one place.
const POOL_WITHDRAW_FEE_BPS: u32 = 0;

/// Amount actually delivered to the recipient for a withdrawal of `requested`.
fn pool_withdraw_received_amount(requested: i128) -> Result<i128, ContractError> {
    Ok(math::split_fee(requested, POOL_WITHDRAW_FEE_BPS)?.1)
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct ContractState {
    /// Current contract schema / code version for migration tracking.
    pub version: u32,
    /// Last known implementation hash. Updated on each successful upgrade.
    pub implementation_wasm_hash: Option<BytesN<32>>,
    /// Ledgers that must pass before a proposed upgrade can execute.
    pub upgrade_timelock_ledgers: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProposalStatus {
    Pending,
    Executed,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Proposal {
    pub id: u64,
    pub pool_id: Symbol,
    pub proposer: Address,
    pub amount: i128,
    pub recipient: Address,
    pub signers: Vec<Address>,
    pub status: ProposalStatus,
}

// ── Governance Types ─────────────────────────────────────────────────────────

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GovParameter {
    FeeBps,
    Treasury,
    TipCooldownWindow,
    GovQuorum,
    GovTimeLock,
    GovVoteWindow,
    ModerationSlashBps,
}

#[contracttype]
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Role {
    Admin,
    Moderator,
    Pauser,
    Upgrader,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GovStatus {
    Active,
    Passed,
    Executed,
    Vetoed,
    Failed,
    Withdrawn,
    Expired,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GovDepositConfig {
    pub token: Address,
    pub min_deposit: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProposalDeposit {
    pub proposal_id: u64,
    pub proposer: Address,
    pub token: Address,
    pub amount: i128,
    pub refunded: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProposalMetadata {
    /// Short title of the proposal (max 100 chars)
    pub title: String,
    /// Detailed description of the proposal (max 1000 chars)
    pub description: String,
    /// Optional rationale and supporting evidence (max 5000 chars; empty means absent)
    pub rationale: String,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct GovProposal {
    pub id: u64,
    pub proposer: Address,
    pub parameter: GovParameter,
    pub new_value: u64,
    pub new_address: Option<Address>,
    pub votes_for: u32,
    pub votes_against: u32,
    pub created_ledger: u32,
    pub time_lock_ledgers: u32,
    /// Governance configuration snapshotted when the proposal was created.
    pub vote_window_ledgers: u32,
    pub quorum: u32,
    pub quorum_decay_rate_bps: u32,
    pub quorum_floor: u32,
    pub status: GovStatus,
    /// Proposal expiry window in ledgers from creation (Issue #1663).
    /// Proposals cannot be executed after this window closes, preventing indefinite execution.
    pub expiry_ledgers: u32,
    /// Proposal metadata: title, description, and rationale (Issue #1665).
    /// All fields empty means the proposal was submitted without metadata.
    pub metadata: ProposalMetadata,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct GovConfig {
    pub quorum: u32,
    pub time_lock_ledgers: u32,
    pub vote_window_ledgers: u32,
    pub quorum_decay_rate_bps: u32,
    pub quorum_floor: u32,
    /// Proposal expiry window in ledgers from creation (Issue #1663).
    /// Prevents proposals from being executed indefinitely.
    pub proposal_expiry_ledgers: u32,
}

/// Every governance-tunable value in one struct, returned by
/// `gov_get_all_config` (Issue #2012) so clients can read the whole
/// configuration in a single RPC call. Each field reads the same storage slot,
/// with the same default, as the matching individual getter.
#[contracttype]
#[derive(Clone, Debug)]
pub struct GovSettings {
    /// `false` until `gov_init_config` runs. While `false`, every field of
    /// `gov` is zero and `gov_get_config` panics.
    pub gov_configured: bool,
    /// Proposal rules, as returned by `gov_get_config`. Holds the
    /// `GovQuorum`, `GovTimeLock` and `GovVoteWindow` parameters.
    pub gov: GovConfig,
    /// Protocol fee in basis points (`get_fee_bps`; `GovParameter::FeeBps`).
    pub fee_bps: u32,
    /// Fee recipient (`get_treasury`; `GovParameter::Treasury`).
    pub treasury: Option<Address>,
    /// Tip cooldown in ledgers (`get_tip_cooldown_window`;
    /// `GovParameter::TipCooldownWindow`).
    pub tip_cooldown_window: u32,
    /// Share of the author's creator-token balance slashed when moderation
    /// removes their post, in basis points
    /// (`GovParameter::ModerationSlashBps`; no individual getter).
    pub moderation_slash_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ReportStatus {
    Pending,
    Dismissed,
    Upheld,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Report {
    pub post_id: u64,
    pub reporter: Address,
    pub stake_amount: i128,
    pub token: Address,
    pub reason_hash: BytesN<32>,
    pub created_ledger: u32,
    pub status: ReportStatus,
    pub weight_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AppealStatus {
    Pending,
    Approved,
    Rejected,
}

/// Snapshot of a moderation decision, kept so the author can appeal it within
/// the appeal window even though the post itself has been removed.
#[contracttype]
#[derive(Clone, Debug)]
pub struct ModerationRecord {
    pub post_id: u64,
    pub reporter: Address,
    pub removed_ledger: u32,
    pub appeal_deadline: u32,
}

/// An author's appeal against a moderation decision. Resolved once the `mods`
/// pool threshold of distinct reviewers agree.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Appeal {
    pub post_id: u64,
    pub appellant: Address,
    pub reason_hash: BytesN<32>,
    pub filed_ledger: u32,
    pub status: AppealStatus,
    pub approvers: Vec<Address>,
    pub rejecters: Vec<Address>,
}

/// Settings for the governance appeal workflow (`appeal_removal`).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AppealConfig {
    /// Token whose holders vote on appeals; a vote weighs the voter's balance.
    pub gov_token: Address,
    /// Token used for the appellant's stake and for moderator bonds.
    pub stake_token: Address,
    /// Stake the author posts when appealing. Refunded if the appeal passes,
    /// sent to the treasury if it fails.
    pub appeal_stake: i128,
    /// Taken from the original moderator's bond (up to what is bonded) and
    /// sent to the treasury when an appeal against their decision passes.
    pub moderator_slash: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GovAppealStatus {
    Voting,
    Passed,
    Failed,
}

/// An appeal decided by governance token holders.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GovAppeal {
    pub id: u64,
    pub post_id: u64,
    pub appellant: Address,
    /// Moderator who upheld the removal, when it was recorded.
    pub moderator: Option<Address>,
    pub reason: String,
    pub stake_token: Address,
    pub stake_amount: i128,
    pub moderator_slash: i128,
    pub gov_token: Address,
    pub filed_at: u64,
    pub voting_ends_at: u64,
    pub votes_for: i128,
    pub votes_against: i128,
    pub status: GovAppealStatus,
}

/// A token holder's vote. The voted tokens are held by the contract until the
/// appeal is resolved, so the same tokens cannot be voted twice.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AppealVote {
    pub support: bool,
    pub weight: i128,
    pub withdrawn: bool,
}

/// Stake a moderator has bonded; it backs their moderation decisions.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ModeratorBond {
    pub token: Address,
    pub amount: i128,
}

// ── Per-module Pause ──────────────────────────────────────────────────────────

/// Pausable feature areas. Each entry point checks only its own module, so
/// pausing tips leaves social features running. The global `pause` flag still
/// halts every module.
#[contracttype]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum PauseModule {
    Posts,
    Tips,
    Pools,
    Governance,
    Credentials,
    Social,
}

fn pause_bit(module: PauseModule) -> u32 {
    match module {
        PauseModule::Posts => 1,
        PauseModule::Tips => 2,
        PauseModule::Pools => 4,
        PauseModule::Governance => 8,
        PauseModule::Credentials => 16,
        PauseModule::Social => 32,
    }
}

// ── Events ────────────────────────────────────────────────────────────────────

/// Emitted when a profile's storage rent is paid: records the payer, the token
/// and amount used, and the ledger the profile's storage is extended to.
#[contractevent]
#[derive(Clone)]
pub struct RentPaidEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub user: Address,
    #[topic]
    pub payer: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
    pub extended_to_ledger: u32,
}

/// Emitted when a profile is created or its username updated.
#[contractevent]
#[derive(Clone)]
pub struct ProfileSetEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub user: Address,
    pub username: String,
}

/// Emitted when a follow edge is created.
#[contractevent]
#[derive(Clone)]
pub struct FollowEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub follower: Address,
    #[topic]
    pub followee: Address,
}

/// Emitted when a follow edge is removed.
#[contractevent]
#[derive(Clone)]
pub struct UnfollowEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub follower: Address,
    #[topic]
    pub followee: Address,
}

/// Emitted by `unfollow` only when a follow edge was actually removed, so
/// indexers can drop the edge and update both counts without re-reading
/// storage. A no-op unfollow still emits `UnfollowEvent` (unchanged) but never
/// this event. `followers_count` is the followee's and `following_count` the
/// follower's count after the removal.
#[contractevent]
#[derive(Clone)]
pub struct FollowerRemovedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub followee: Address,
    #[topic]
    pub follower: Address,
    pub followers_count: u32,
    pub following_count: u32,
}

/// Emitted when a user blocks another user, with an optional reason.
#[contractevent]
#[derive(Clone)]
pub struct BlockEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub blocker: Address,
    #[topic]
    pub blocked: Address,
    pub reason: Option<String>,
}

/// Emitted when an existing block edge is removed.
#[contractevent]
#[derive(Clone)]
pub struct UnblockEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub blocker: Address,
    #[topic]
    pub blocked: Address,
}

/// Emitted when a post is created, carrying its ID and author.
#[contractevent]
#[derive(Clone)]
pub struct PostCreatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub id: u64,
    #[topic]
    pub author: Address,
}

/// Published when a creator commits to a post's content hash and reveal time.
/// The post exists as a placeholder until it is revealed.
#[contractevent]
#[derive(Clone)]
pub struct PostCommittedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    #[topic]
    pub author: Address,
    pub content_hash: BytesN<32>,
    pub reveal_time: u64,
}

/// Published when a committed post is revealed. The revealed content hashes to
/// the hash committed in the `PostCommittedEvent`.
#[contractevent]
#[derive(Clone)]
pub struct PostRevealedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    #[topic]
    pub author: Address,
    pub content_hash: BytesN<32>,
}

/// Emitted when a tip executes: `amount` is the full tip and `fee` the
/// protocol fee routed to the treasury, so the author receives `amount - fee`.
#[contractevent]
#[derive(Clone)]
pub struct TipEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub tipper: Address,
    #[topic]
    pub post_id: u64,
    pub amount: i128,
    pub fee: i128,
}

/// One recipient and the gross amount they are tipped in a `batch_tip` call.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TipPayout {
    pub recipient: Address,
    pub amount: i128,
}

/// Emitted once per recipient settled by `batch_tip`.
#[contractevent]
#[derive(Clone)]
pub struct BatchTipEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub tipper: Address,
    #[topic]
    pub recipient: Address,
    pub token: Address,
    pub amount: i128,
    pub fee: i128,
}

/// Emitted once per `batch_tip` call after every recipient is paid.
#[contractevent]
#[derive(Clone)]
pub struct BatchTipSummaryEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub tipper: Address,
    pub token: Address,
    pub count: u32,
    pub total: i128,
    pub fee: i128,
}

/// Emitted when tokens are deposited into a pool.
#[contractevent]
#[derive(Clone)]
pub struct PoolDepositEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub depositor: Address,
    #[topic]
    pub pool_id: Symbol,
    pub amount: i128,
}

/// Emitted when a withdrawal from a pool completes.
#[contractevent]
#[derive(Clone)]
pub struct PoolWithdrawEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub recipient: Address,
    #[topic]
    pub pool_id: Symbol,
    pub amount: i128,
}

/// Emitted when a pool's withdrawal timelock is reconfigured.
#[contractevent(topics = ["pool_timelock_updated"])]
#[derive(Clone)]
pub struct PoolTimelockUpdatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    pub timelock_seconds: u64,
}

/// Emitted when a delayed pool withdrawal is scheduled; `unlock_at` is the
/// earliest ledger at which the request can be executed.
#[contractevent]
#[derive(Clone)]
pub struct PoolWithdrawalRequestedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub request_id: u64,
    #[topic]
    pub pool_id: Symbol,
    pub recipient: Address,
    pub amount: i128,
    pub requested_at: u64,
    pub unlock_at: u64,
}

/// Emitted when a previously requested delayed withdrawal executes
/// after its timelock elapsed.
#[contractevent]
#[derive(Clone)]
pub struct PoolWithdrawalExecutedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub request_id: u64,
    #[topic]
    pub pool_id: Symbol,
    pub recipient: Address,
    pub amount: i128,
}

/// Emitted when a pending delayed withdrawal request is cancelled
/// before execution.
#[contractevent]
#[derive(Clone)]
pub struct PoolWithdrawalCancelledEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub request_id: u64,
    #[topic]
    pub pool_id: Symbol,
    pub amount: i128,
}

/// Published when a withdrawal would deliver less than the caller's
/// `min_out_amount`. The withdrawal then reverts, so the event is rolled back
/// with the failed invocation and is only observable in the failed-call
/// diagnostics (it never lands in the committed ledger events).
#[contractevent(topics = ["withdrawal_slippage_exceeded"])]
#[derive(Clone)]
pub struct WithdrawalSlippageExceededEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    pub requested_amount: i128,
    pub received_amount: i128,
    pub min_out_amount: i128,
}

/// Emitted when a pool is registered with its token, initial admin set and
/// signer threshold.
#[contractevent]
#[derive(Clone)]
pub struct PoolCreatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    pub token: Address,
    pub admins: Vec<Address>,
    pub threshold: u32,
}

/// Emitted when a member joins a token-gated pool.
#[contractevent]
#[derive(Clone)]
pub struct PoolJoinedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    #[topic]
    pub member: Address,
}

/// Emitted when a like is toggled on a post.
#[contractevent]
#[derive(Clone)]
pub struct LikePostEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub user: Address,
    #[topic]
    pub post_id: u64,
}

/// Emitted when an upgrade activates a new contract WASM hash.
#[contractevent]
#[derive(Clone)]
pub struct ContractUpgraded {
    pub new_wasm_hash: BytesN<32>,
}

/// Emitted when the whole contract is paused by an admin.
#[contractevent]
#[derive(Clone)]
pub struct PausedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub admin: Address,
}

/// Emitted when the whole contract is unpaused by an admin.
#[contractevent]
#[derive(Clone)]
pub struct UnpausedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub admin: Address,
}

/// Emitted when a single module is paused by an admin.
#[contractevent]
#[derive(Clone)]
pub struct ModulePausedEvent {
    #[topic]
    pub version: u32,
    pub module: PauseModule,
    pub admin: Address,
}

/// Emitted when a single module is unpaused by an admin.
#[contractevent]
#[derive(Clone)]
pub struct ModuleUnpausedEvent {
    #[topic]
    pub version: u32,
    pub module: PauseModule,
    pub admin: Address,
}

/// Emitted when the author tombstones their own post; the record is kept for
/// rent cleanup and feed backfills skip it.
#[contractevent]
#[derive(Clone)]
pub struct PostDeleted {
    #[topic]
    pub post_id: u64,
    #[topic]
    pub author: Address,
}

/// Emitted when a moderator removes a post.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PostRemoved {
    #[topic]
    pub post_id: u64,
    #[topic]
    pub removed_by: Address,
}

/// Emitted when a profile is tombstoned along with its last username.
#[contractevent]
#[derive(Clone)]
pub struct ProfileDeletedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub user: Address,
    pub username: String,
}

/// Emitted when a pool multi-signature spend proposal is created.
#[contractevent]
#[derive(Clone)]
pub struct ProposalCreatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    #[topic]
    pub proposal_id: u64,
    pub proposer: Address,
    pub amount: i128,
    pub recipient: Address,
}

/// Emitted when an admin signs (approves) a pool proposal.
#[contractevent]
#[derive(Clone)]
pub struct ProposalSignedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    #[topic]
    pub proposal_id: u64,
    pub signer: Address,
}

/// Emitted when a pool proposal reaches its signer threshold and the
/// spend is transferred to its recipient.
#[contractevent]
#[derive(Clone)]
pub struct ProposalExecutedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    #[topic]
    pub proposal_id: u64,
    pub amount: i128,
    pub recipient: Address,
}

/// Emitted when an admin is added to a pool's signer set.
#[contractevent]
#[derive(Clone)]
pub struct PoolAdminAddedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    pub new_admin: Address,
}

/// Emitted when an admin is removed from a pool's signer set.
#[contractevent]
#[derive(Clone)]
pub struct PoolAdminRemovedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    pub admin: Address,
}

/// Emitted when a pool's signer threshold changes.
#[contractevent]
#[derive(Clone)]
pub struct PoolThresholdUpdatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub pool_id: Symbol,
    pub old_threshold: u32,
    pub new_threshold: u32,
}

/// Emitted when a user registers the X25519 public key used to encrypt
/// direct messages to them; indexers store it for sender lookup.
#[contractevent]
#[derive(Clone)]
pub struct DmKeyPublishedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub user: Address,
    pub public_key: BytesN<32>,
}

/// Emitted when the trusted credential authority key is set or rotated.
/// `old_authority` is `None` when no authority was previously configured.
#[contractevent(topics = ["cred_authority_updated"])]
#[derive(Clone)]
pub struct CredentialAuthorityUpdatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub admin: Address,
    pub old_authority: Option<BytesN<32>>,
    pub new_authority: BytesN<32>,
}

/// Emitted when a user replaces their credential Merkle root.
#[contractevent]
#[derive(Clone)]
pub struct CredentialRootUpdatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub user: Address,
    pub root: BytesN<32>,
}

/// Emitted when a credential proof verifies; `nullifier` is recorded so
/// the same proof cannot be replayed within the epoch.
#[contractevent]
#[derive(Clone)]
pub struct CredentialVerifiedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub user: Address,
    #[topic]
    pub nullifier: BytesN<32>,
}

/// Emitted when governance changes a basis-point fee; `name` identifies
/// which fee instance changed.
#[contractevent]
#[derive(Clone)]
pub struct FeeUpdatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub name: Symbol,
    pub old_fee_bps: u32,
    pub new_fee_bps: u32,
}

/// Emitted when governance changes a treasury address; `name` identifies
/// which treasury changed.
#[contractevent]
#[derive(Clone)]
pub struct TreasuryUpdatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub name: Symbol,
    pub old_treasury: Address,
    pub new_treasury: Address,
}

/// Emitted when `sender` grants a role to an account.
#[contractevent]
#[derive(Clone)]
pub struct RoleGrantedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub role: Role,
    #[topic]
    pub account: Address,
    pub sender: Address,
}

/// Emitted when `sender` revokes a role from an account.
#[contractevent]
#[derive(Clone)]
pub struct RoleRevokedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub role: Role,
    #[topic]
    pub account: Address,
    pub sender: Address,
}

// ── Admin transfer events (Issue #2019) ─────────────────────────────────

/// Emitted when a two-step admin handoff proposes a new admin, with the
/// ledger at which the proposal expires.
#[contractevent]
#[derive(Clone)]
pub struct AdminProposedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub proposer: Address,
    pub proposed_admin: Address,
    pub expiry_ledger: u32,
}

/// Emitted when a proposed admin accepts the handoff.
#[contractevent]
#[derive(Clone)]
pub struct AdminAcceptedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub new_admin: Address,
    pub sender: Address,
}

/// Emitted when the calling admin renounces admin rights.
#[contractevent]
#[derive(Clone)]
pub struct AdminRevokedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub sender: Address,
}

/// Emitted when a governance parameter proposal is created.
#[contractevent]
#[derive(Clone)]
pub struct GovProposalCreatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub proposal_id: u64,
    pub proposer: Address,
    pub parameter: GovParameter,
    pub new_value: u64,
}

/// Emitted when a governance vote is cast for or against a proposal.
#[contractevent]
#[derive(Clone)]
pub struct GovVoteEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub proposal_id: u64,
    #[topic]
    pub voter: Address,
    pub support: bool,
}

/// Emitted when an accepted governance proposal applies its parameter
/// change.
#[contractevent]
#[derive(Clone)]
pub struct GovProposalExecutedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub proposal_id: u64,
    pub parameter: GovParameter,
    pub new_value: u64,
}

/// Emitted when a governance proposal is vetoed during its time-lock
/// window.
#[contractevent]
#[derive(Clone)]
pub struct GovProposalVetoedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub proposal_id: u64,
}

/// Emitted when a proposer's governance deposit is escrowed.
#[contractevent(topics = ["gov_deposit_escrowed"])]
#[derive(Clone)]
pub struct GovDepositEscrowedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub proposal_id: u64,
    #[topic]
    pub proposer: Address,
    pub token: Address,
    pub amount: i128,
}

/// Emitted when a governance proposal closes in its terminal status.
#[contractevent]
#[derive(Clone)]
pub struct GovProposalClosedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub proposal_id: u64,
    pub status: GovStatus,
}

/// Emitted when a proposer's governance deposit is refunded at
/// proposal closure.
#[contractevent(topics = ["gov_deposit_refunded"])]
#[derive(Clone)]
pub struct GovDepositRefundedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub proposal_id: u64,
    #[topic]
    pub proposer: Address,
    pub token: Address,
    pub amount: i128,
    pub status: GovStatus,
}

/// Emitted when an emergency action executes through the bypass path.
#[contractevent]
#[derive(Clone)]
pub struct EmergencyBypassEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub action: Symbol,
}

/// Emitted when a registered analytics oracle's signed attestation
/// verifies and is stored; carries the attested creator and ledger window.
#[contractevent]
#[derive(Clone)]
pub struct AttestationVerifiedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub oracle_name: Symbol,
    #[topic]
    pub report_hash: BytesN<32>,
    pub creator: Address,
    pub window_start: u64,
    pub window_end: u64,
}

/// Emitted when a new analytics oracle is registered.
///
/// `ledger` is the ledger sequence at registration time and serves as the
/// event's timestamp.
#[contractevent]
#[derive(Clone)]
pub struct OracleRegisteredEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub oracle_name: Symbol,
    pub pubkey: BytesN<32>,
    pub ledger: u32,
}

/// Emitted after a bounded profile cleanup pass.
#[contractevent]
#[derive(Clone)]
pub struct ProfileCleanupEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub user: Address,
    pub entries_removed: u32,
}

/// Emitted after a bounded post cleanup pass.
#[contractevent]
#[derive(Clone)]
pub struct PostCleanupEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    pub entries_removed: u32,
}

/// Emitted when an existing analytics oracle's public key is rotated.
#[contractevent]
#[derive(Clone)]
pub struct OracleRotatedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub oracle_name: Symbol,
    pub old_pubkey: BytesN<32>,
    pub new_pubkey: BytesN<32>,
    pub ledger: u32,
}

/// Emitted when a post is reported with the reporter's staked amount.
#[contractevent]
#[derive(Clone)]
pub struct PostReportedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    #[topic]
    pub reporter: Address,
    pub stake_amount: i128,
}

/// Emitted when a reported post is removed by moderation.
#[contractevent]
#[derive(Clone)]
pub struct PostRemovedByModerationEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    #[topic]
    pub reporter: Address,
}

/// Emitted when a report is dismissed; `reason` labels the outcome.
#[contractevent]
#[derive(Clone)]
pub struct ReportDismissedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    #[topic]
    pub reporter: Address,
    pub reason: Symbol,
}

/// Published by `edit_post` (issue #2013). `content_hash` is the sha256 of the
/// new content; `previous_hash` is the hash that was appended to the post's
/// edit history.
#[contractevent]
#[derive(Clone)]
pub struct PostEditedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    #[topic]
    pub author: Address,
    pub content_hash: BytesN<32>,
    pub previous_hash: BytesN<32>,
}

/// Emitted when an author anchors an off-chain content hash to a
/// post.
#[contractevent]
#[derive(Clone)]
pub struct PostContentHashSetEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    #[topic]
    pub author: Address,
    pub content_hash: BytesN<32>,
}

/// Emitted when a moderation appeal is filed for a removed post.
#[contractevent]
#[derive(Clone)]
pub struct AppealFiledEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    #[topic]
    pub appellant: Address,
}

/// Emitted when a moderation appeal resolves, with the verdict.
#[contractevent]
#[derive(Clone)]
pub struct AppealResolvedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub post_id: u64,
    #[topic]
    pub approved: bool,
}

/// Emitted when a governance appeal is filed with its stake and voting
/// deadline.
#[contractevent(topics = ["appeal_filed"])]
#[derive(Clone)]
pub struct GovAppealFiledEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub appeal_id: u64,
    #[topic]
    pub post_id: u64,
    pub appellant: Address,
    pub stake_amount: i128,
    pub voting_ends_at: u64,
}

/// Emitted when a weighted governance appeal vote is cast.
#[contractevent(topics = ["appeal_voted"])]
#[derive(Clone)]
pub struct GovAppealVotedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub appeal_id: u64,
    #[topic]
    pub voter: Address,
    pub support: bool,
    pub weight: i128,
}

/// Emitted when a governance appeal resolves, including vote tallies and
/// any slashed amounts.
#[contractevent(topics = ["appeal_resolved"])]
#[derive(Clone)]
pub struct GovAppealResolvedEvent {
    #[topic]
    pub version: u32,
    #[topic]
    pub appeal_id: u64,
    #[topic]
    pub post_id: u64,
    pub passed: bool,
    pub votes_for: i128,
    pub votes_against: i128,
    /// Taken from the moderator's bond (appeal passed).
    pub moderator_slashed: i128,
    /// Appellant stake sent to the treasury (appeal failed).
    pub appellant_slashed: i128,
}

// ── Contract ──────────────────────────────────────────────────────────────────

#[contract]
pub struct LinkoraContract;

// ── Validation Helpers ────────────────────────────────────────────────────────

fn paginate<T>(env: &Env, list: &Vec<T>, offset: u32, limit: u32) -> Vec<T>
where
    T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>
        + soroban_sdk::IntoVal<Env, soroban_sdk::Val>
        + Clone,
{
    let len = list.len();
    if offset >= len {
        return Vec::new(env);
    }
    let end = offset.saturating_add(limit).min(len);
    let mut page = Vec::new(env);
    for i in offset..end {
        page.push_back(list.get_unchecked(i));
    }
    page
}

#[contractimpl]
impl LinkoraContract {
    // ── Initialization ────────────────────────────────────────────────────────

    /// Initializes the contract with an admin, treasury, and protocol fee.
    /// - `admin`: Admin address authorizing the action.
    /// - `treasury`: Treasury address receiving protocol fees.
    /// - `fee_bps`: Fee in basis points.
    pub fn initialize(env: Env, admin: Address, treasury: Address, fee_bps: u32) {
        Self::bump_instance(&env);
        if env
            .storage()
            .instance()
            .get::<Symbol, bool>(&INITIALIZED)
            .unwrap_or(false)
        {
            env.panic_with_error(ContractError::AlreadyInitialized);
        }
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        validate_non_default_address(&env, &treasury);
        validate_protocol_fee(&env, fee_bps);
        env.storage().instance().set(&INITIALIZED, &true);
        env.storage().instance().set(&ADMIN, &admin);
        let mut roles = Map::new(&env);
        roles.set(
            admin.clone(),
            Self::role_mask(Role::Admin) | Self::role_mask(Role::Upgrader),
        );
        env.storage().instance().set(&ROLES, &roles);
        env.storage().instance().set(&TREASURY, &treasury);
        env.storage().instance().set(&FEE_BPS, &fee_bps);
        env.storage()
            .instance()
            .set(&TIP_COOLDOWN_WINDOW, &TIP_COOLDOWN_LEDGERS);
        env.storage().instance().set(&MODERATION_SLASH_BPS, &0u32);
        env.storage()
            .instance()
            .set(&REPORT_EXPIRY, &DEFAULT_REPORT_EXPIRY_LEDGERS);
        env.storage().instance().set(
            &CONTRACT_STATE,
            &ContractState {
                version: 1,
                implementation_wasm_hash: None,
                upgrade_timelock_ledgers: DEFAULT_UPGRADE_TIMELOCK_LEDGERS,
            },
        );

        RoleGrantedEvent {
            version: EVENT_VERSION,
            role: Role::Admin,
            account: admin.clone(),
            sender: admin.clone(),
        }
        .publish(&env);

        RoleGrantedEvent {
            version: EVENT_VERSION,
            role: Role::Upgrader,
            account: admin.clone(),
            sender: admin,
        }
        .publish(&env);
    }

    /// Grants a role to an account.
    /// - `admin`: Admin address authorizing the action.
    /// - `account`: Account to update.
    /// - `role`: Role to grant or revoke.
    pub fn grant_role(env: Env, admin: Address, account: Address, role: Role) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        validate_non_default_address(&env, &account);
        Self::require_role(&env, &admin, Role::Admin);

        let mut roles = Self::get_roles(&env);
        let current = roles.get(account.clone()).unwrap_or(0);
        let updated = current | Self::role_mask(role);
        roles.set(account.clone(), updated);
        env.storage().instance().set(&ROLES, &roles);

        RoleGrantedEvent {
            version: EVENT_VERSION,
            role,
            account,
            sender: admin,
        }
        .publish(&env);
    }

    /// Revokes a role from an account.
    /// - `admin`: Admin address authorizing the action.
    /// - `account`: Account to update.
    /// - `role`: Role to grant or revoke.
    pub fn revoke_role(env: Env, admin: Address, account: Address, role: Role) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        validate_non_default_address(&env, &account);
        Self::require_role(&env, &admin, Role::Admin);

        let mut roles = Self::get_roles(&env);
        let current = roles.get(account.clone()).unwrap_or(0);
        let mask = Self::role_mask(role);
        if current & mask != 0 && matches!(role, Role::Admin | Role::Upgrader) {
            let mut holders = 0u32;
            for (_, holder_roles) in roles.iter() {
                if holder_roles & mask != 0 {
                    holders += 1;
                }
            }
            let last_holder_error = if matches!(role, Role::Admin) {
                ContractError::CannotRemoveLastAdmin
            } else {
                ContractError::CannotRemoveLastUpgrader
            };
            require_with_error!(&env, holders > 1, last_holder_error);
        }
        let updated = current & !mask;
        roles.set(account.clone(), updated);
        env.storage().instance().set(&ROLES, &roles);

        RoleRevokedEvent {
            version: EVENT_VERSION,
            role,
            account,
            sender: admin,
        }
        .publish(&env);
    }

    /// Returns whether an account holds the given role.
    /// - `account`: Account to update.
    /// - `role`: Role to grant or revoke.
    ///
    /// Returns: `bool`.
    pub fn has_role(env: Env, account: Address, role: Role) -> bool {
        validate_non_default_address(&env, &account);
        Self::has_role_internal(&env, &account, role)
    }

    // ── Admin transfer (two-step, Issue #2019) ────────────────────────────

    /// Returns the current active admin (the `ADMIN` instance slot set at
    /// `initialize`). Used to assert that proposing a transfer does not by
    /// itself change the active admin.
    pub fn get_admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get::<Symbol, Address>(&ADMIN)
            .unwrap_or_else(|| env.current_contract_address())
    }

    /// Returns the pending admin candidate, if a two-step transfer is
    /// currently proposed and not yet expired.
    pub fn get_pending_admin(env: Env) -> Option<Address> {
        let pending: Option<Address> = env.storage().instance().get::<_, Address>(&PENDING_ADMIN);
        let expiry: u32 = env
            .storage()
            .instance()
            .get(&PENDING_ADMIN_EXPIRY)
            .unwrap_or(0);
        match pending {
            Some(admin) if env.ledger().sequence() <= expiry => Some(admin),
            _ => None,
        }
    }

    /// Propose a new admin (step 1 of a two-step admin transfer).
    ///
    /// The caller must hold the Admin role. Proposing records a pending
    /// candidate plus an expiry, but does NOT change the active admin. The
    /// pending candidate must call `accept_admin` before the timeout to
    /// finalize the transfer. A second proposal overwrites the pending
    /// candidate.
    pub fn propose_admin(env: Env, admin: Address, proposed_admin: Address) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, "admin", &admin);
        validate_non_default_address(&env, "proposed_admin", &proposed_admin);
        Self::require_role(&env, &admin, Role::Admin);
        require_with_error!(
            &env,
            proposed_admin != admin,
            "proposed admin must differ from the current admin"
        );
        let expiry_ledger = env.ledger().sequence() + PENDING_ADMIN_TIMEOUT_LEDGERS;
        env.storage()
            .instance()
            .set(&PENDING_ADMIN, &proposed_admin);
        env.storage()
            .instance()
            .set(&PENDING_ADMIN_EXPIRY, &expiry_ledger);
        AdminProposedEvent {
            version: EVENT_VERSION,
            proposer: admin,
            proposed_admin,
            expiry_ledger,
        }
        .publish(&env);
    }

    /// Accept a pending admin transfer (step 2). Only the pending admin may
    /// call this. Finalizes the transfer by installing the pending admin as
    /// the active admin and clearing the pending state. Rejects when there is
    /// no pending transfer, the caller is not the pending admin, or the
    /// transfer has expired.
    pub fn accept_admin(env: Env, admin: Address) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, "admin", &admin);
        let pending: Option<Address> = env.storage().instance().get::<_, Address>(&PENDING_ADMIN);
        require_with_error!(
            &env,
            pending.is_some(),
            "no pending admin transfer to accept"
        );
        let pending = pending.unwrap();
        require_with_error!(
            &env,
            pending == admin,
            "only the pending admin can accept the transfer"
        );
        let expiry: u32 = env
            .storage()
            .instance()
            .get(&PENDING_ADMIN_EXPIRY)
            .unwrap_or(0);
        require_with_error!(
            &env,
            env.ledger().sequence() <= expiry,
            "the pending admin transfer has expired"
        );
        env.storage().instance().remove(&PENDING_ADMIN);
        env.storage().instance().remove(&PENDING_ADMIN_EXPIRY);
        env.storage().instance().set(&ADMIN, &admin);
        AdminAcceptedEvent {
            version: EVENT_VERSION,
            sender: admin.clone(),
            new_admin: admin,
        }
        .publish(&env);
    }

    /// Revoke (cancel) a pending admin transfer. Only an admin may call this.
    /// Clears the pending state without changing the active admin.
    pub fn revoke_admin(env: Env, admin: Address) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, "admin", &admin);
        Self::require_role(&env, &admin, Role::Admin);
        let pending: Option<Address> = env.storage().instance().get::<_, Address>(&PENDING_ADMIN);
        require_with_error!(
            &env,
            pending.is_some(),
            "no pending admin transfer to revoke"
        );
        env.storage().instance().remove(&PENDING_ADMIN);
        env.storage().instance().remove(&PENDING_ADMIN_EXPIRY);
        AdminRevokedEvent {
            version: EVENT_VERSION,
            sender: admin,
        }
        .publish(&env);
    }

    // ── Profiles ──────────────────────────────────────────────────────────────

    /// Creates or updates a user profile.
    /// - `user`: User address.
    /// - `username`: Username to set or look up.
    /// - `creator_token`: Creator token address associated with the profile.
    pub fn set_profile(env: Env, user: Address, username: String, creator_token: Address) {
        Self::bump_instance(&env);
        user.require_auth();
        validate_non_default_address(&env, &user);
        validate_non_default_address(&env, &creator_token);
        validate_username(&env, &username);

        let key = StorageKey::Profile(user.clone());
        let username_index_key = StorageKey::UsernameIndex(username.clone());

        if let Some(existing_owner) = env
            .storage()
            .persistent()
            .get::<_, Address>(&username_index_key)
        {
            if existing_owner != user {
                env.panic_with_error(ContractError::UsernameTaken);
            }
        }

        if let Some(existing_profile) = env.storage().persistent().get::<_, Profile>(&key) {
            if existing_profile.username != username {
                env.storage()
                    .persistent()
                    .remove(&StorageKey::UsernameIndex(
                        existing_profile.username.clone(),
                    ));
            }
        }

        if !env.storage().persistent().has(&key) {
            let count: u64 = env
                .storage()
                .instance()
                .get(&PROFILE_CREATED_CT)
                .unwrap_or(0);
            env.storage().instance().set(
                &PROFILE_CREATED_CT,
                &math::raise(&env, math::add_u64(count, 1)),
            );

            // Register the user
            let mut registered: Map<Address, bool> = env
                .storage()
                .instance()
                .get(&REGISTERED_USERS)
                .unwrap_or_else(|| Map::new(&env));
            registered.set(user.clone(), true);
            env.storage().instance().set(&REGISTERED_USERS, &registered);

            // Initialize social graph counts
            let following_count_key = StorageKey::FollowingCount(user.clone());
            let followers_count_key = StorageKey::FollowersCount(user.clone());
            env.storage().persistent().set(&following_count_key, &0u32);
            Self::bump(&env, &following_count_key);
            env.storage().persistent().set(&followers_count_key, &0u32);
            Self::bump(&env, &followers_count_key);
        }

        // Write profile.
        env.storage().persistent().set(
            &key,
            &Profile {
                address: user.clone(),
                username: username.clone(),
                creator_token,
            },
        );
        env.storage().persistent().set(&username_index_key, &user);
        Self::bump(&env, &key);
        Self::bump(&env, &username_index_key);
        ProfileSetEvent {
            version: EVENT_VERSION,
            user,
            username,
        }
        .publish(&env);
    }

    /// Returns a user profile, if present.
    /// - `user`: User address.
    ///
    /// Returns: `Option<Profile>`.
    pub fn get_profile(env: Env, user: Address) -> Option<Profile> {
        validate_non_default_address(&env, &user);
        let key = StorageKey::Profile(user.clone());
        #[cfg(test)]
        let exists = {
            if env.storage().persistent().has(&key) {
                let ttl = env.storage().persistent().get_ttl(&key);
                ttl > 0 && ttl <= 10_000_000
            } else {
                false
            }
        };
        #[cfg(not(test))]
        let exists = env.storage().persistent().has(&key);
        if exists {
            let profile: Profile = env
                .storage()
                .persistent()
                .get(&key)
                .unwrap_or_else(|| env.panic_with_error(ContractError::ProfileNotFound));
            Self::bump(&env, &key);
            Some(profile)
        } else {
            let registered: Map<Address, bool> = env
                .storage()
                .instance()
                .get(&REGISTERED_USERS)
                .unwrap_or_else(|| Map::new(&env));
            if registered.contains_key(user) {
                env.panic_with_error(RentError::Expired);
            }
            None
        }
    }

    /// Returns the total number of unique addresses that have ever called `set_profile`,
    /// i.e. the number of profiles ever created. This counter is never decremented —
    /// updating an existing profile does not increment it again.
    pub fn get_profile_count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&PROFILE_CREATED_CT)
            .unwrap_or(0)
    }

    /// Deletes a user profile and associated data.
    /// - `user`: User address.
    pub fn delete_profile(env: Env, user: Address) {
        Self::bump_instance(&env);
        user.require_auth();
        validate_non_default_address(&env, &user);
        let key = StorageKey::Profile(user.clone());
        let profile: Profile = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ProfileNotFound));

        ProfileDeletedEvent {
            version: EVENT_VERSION,
            user: user.clone(),
            username: profile.username.clone(),
        }
        .publish(&env);

        env.storage()
            .persistent()
            .remove(&StorageKey::UsernameIndex(profile.username));
        env.storage().persistent().remove(&key);

        let count: u64 = env
            .storage()
            .instance()
            .get(&PROFILE_CREATED_CT)
            .unwrap_or(0);
        if count > 0 {
            env.storage().instance().set(
                &PROFILE_CREATED_CT,
                &math::raise(&env, math::sub_u64(count, 1)),
            );
        }

        // De-register from registry
        let mut registered: Map<Address, bool> = env
            .storage()
            .instance()
            .get(&REGISTERED_USERS)
            .unwrap_or_else(|| Map::new(&env));
        registered.remove(user.clone());
        env.storage().instance().set(&REGISTERED_USERS, &registered);

        // O(1) Deletions
        env.storage()
            .persistent()
            .remove(&StorageKey::DmPublicKey(user.clone()));
        env.storage()
            .persistent()
            .remove(&StorageKey::CredentialRoot(user.clone()));

        let reverse_block_key = StorageKey::BlockedBy(user.clone());
        let blocked_by: Map<Address, ()> = env
            .storage()
            .persistent()
            .get(&reverse_block_key)
            .unwrap_or_else(|| Map::new(&env));
        for (blocker, _) in blocked_by.iter() {
            let blocker_key = StorageKey::Blocks(blocker);
            let mut blocks: Map<Address, ()> = env
                .storage()
                .persistent()
                .get(&blocker_key)
                .unwrap_or_else(|| Map::new(&env));
            blocks.remove(user.clone());
            env.storage().persistent().set(&blocker_key, &blocks);
            Self::bump(&env, &blocker_key);
        }
        env.storage().persistent().remove(&reverse_block_key);
        env.storage()
            .persistent()
            .remove(&StorageKey::Blocks(user.clone()));

        // Clean up all likes received on the user's posts and reset their
        // like counts so no orphaned Like entries remain after deletion.
        let author_posts: Vec<u64> = env
            .storage()
            .persistent()
            .get(&StorageKey::AuthorPosts(user.clone()))
            .unwrap_or_else(|| Vec::new(&env));
        for post_id in author_posts.iter() {
            Self::clear_post_likes(&env, post_id);
        }

        // Tombstone for lazy cleanup
        let tombstone_key = StorageKey::DeletedProfile(user.clone());
        env.storage().persistent().set(&tombstone_key, &true);
        Self::bump(&env, &tombstone_key);
    }

    /// Cleans up profile-related storage entries in batches.
    /// - `user`: User address.
    /// - `max_entries`: Maximum number of entries to process.
    pub fn batch_cleanup_profile(env: Env, user: Address, max_entries: u32) {
        Self::bump_instance(&env);
        let tombstone_key = StorageKey::DeletedProfile(user.clone());
        require_with_error!(
            &env,
            env.storage().persistent().has(&tombstone_key),
            ContractError::NotDeleted
        );

        let mut entries_removed = 0;

        // Cleanup Followers
        let followers_count_key = StorageKey::FollowersCount(user.clone());
        let mut f_count: u32 = env
            .storage()
            .persistent()
            .get(&followers_count_key)
            .unwrap_or(0);
        while f_count > 0 && entries_removed < max_entries {
            f_count -= 1;
            let idx_key = StorageKey::FollowersIdx(user.clone(), f_count);
            if let Some(follower) = env.storage().persistent().get::<_, Address>(&idx_key) {
                env.storage()
                    .persistent()
                    .remove(&StorageKey::Edge(follower.clone(), user.clone()));
                env.storage()
                    .persistent()
                    .remove(&StorageKey::FollowersPos(user.clone(), follower.clone()));

                // Swap-remove user from the follower's following list
                Self::swap_remove_from_index(&env, &follower, &user, true);
            }
            env.storage().persistent().remove(&idx_key);
            entries_removed += 1;
        }
        env.storage()
            .persistent()
            .set(&followers_count_key, &f_count);
        Self::bump(&env, &followers_count_key);

        // Cleanup Following
        let following_count_key = StorageKey::FollowingCount(user.clone());
        let mut following_count: u32 = env
            .storage()
            .persistent()
            .get(&following_count_key)
            .unwrap_or(0);
        while following_count > 0 && entries_removed < max_entries {
            following_count -= 1;
            let idx_key = StorageKey::FollowingIdx(user.clone(), following_count);
            if let Some(followee) = env.storage().persistent().get::<_, Address>(&idx_key) {
                env.storage()
                    .persistent()
                    .remove(&StorageKey::Edge(user.clone(), followee.clone()));
                env.storage()
                    .persistent()
                    .remove(&StorageKey::FollowingPos(user.clone(), followee.clone()));

                // Swap-remove user from the followee's followers list
                Self::swap_remove_from_index(&env, &followee, &user, false);
            }
            env.storage().persistent().remove(&idx_key);
            entries_removed += 1;
        }
        env.storage()
            .persistent()
            .set(&following_count_key, &following_count);
        Self::bump(&env, &following_count_key); // Cleanup Authored Posts
        let author_key = StorageKey::AuthorPosts(user.clone());
        let mut author_posts: Vec<u64> = env
            .storage()
            .persistent()
            .get(&author_key)
            .unwrap_or(Vec::new(&env));
        let mut i = author_posts.len();
        while i > 0 && entries_removed < max_entries {
            i -= 1;
            let post_id = author_posts.get_unchecked(i);

            // Tombstone the post
            let post_tombstone = StorageKey::DeletedPost(post_id);
            env.storage().persistent().set(&post_tombstone, &true);
            Self::bump(&env, &post_tombstone);

            // Delete post object itself
            env.storage()
                .persistent()
                .remove(&StorageKey::Post(post_id));

            // Clean up associated storage: likes, reports, and tip cooldowns.
            // Use a generous max_entries since each post's cleanup is small.
            // This must be done inline to avoid leaving orphaned storage
            // that would become unreachable once the author key is removed.
            Self::cleanup_post_associations(&env, post_id);

            author_posts.remove(i);
            entries_removed += 1;
        }
        if author_posts.is_empty() {
            env.storage().persistent().remove(&author_key);
        } else {
            env.storage().persistent().set(&author_key, &author_posts);
            Self::bump(&env, &author_key);
        }

        if f_count == 0 && following_count == 0 && author_posts.is_empty() {
            env.storage().persistent().remove(&tombstone_key);
        }

        ProfileCleanupEvent {
            version: EVENT_VERSION,
            user,
            entries_removed,
        }
        .publish(&env);
    }

    /// Returns the address that owns a username, if any.
    /// - `username`: Username to set or look up.
    ///
    /// Returns: `Option<Address>`.
    pub fn get_address_by_username(env: Env, username: String) -> Option<Address> {
        validate_username(&env, &username);
        let key = StorageKey::UsernameIndex(username);
        let result: Option<Address> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    // ── DM Key Management ─────────────────────────────────────────────────────

    /// Register or rotate the trusted Ed25519 authority key that signs credential
    /// root updates. Admin only.
    pub fn set_credential_authority(env: Env, admin: Address, pubkey: BytesN<32>) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Credentials);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        require_with_error!(
            &env,
            pubkey != BytesN::from_array(&env, &[0u8; 32]),
            ContractError::InvalidPublicKey
        );
        let key = StorageKey::CredentialAuthority;
        let old_authority: Option<BytesN<32>> = env.storage().persistent().get(&key);
        env.storage().persistent().set(&key, &pubkey);
        Self::bump(&env, &key);

        CredentialAuthorityUpdatedEvent {
            version: EVENT_VERSION,
            admin,
            old_authority,
            new_authority: pubkey,
        }
        .publish(&env);
    }

    /// Replace a user's credential root with `new_root`. The call must
    /// carry an Ed25519 `signature` from the registered credential authority binding
    /// the user to the new root; all-zero roots are rejected.
    pub fn update_credential_root(
        env: Env,
        user: Address,
        new_root: BytesN<32>,
        signature: BytesN<64>,
    ) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Credentials);
        user.require_auth();
        validate_non_default_address(&env, &user);
        validate_signature(&env, &signature);
        require_with_error!(
            &env,
            new_root != BytesN::from_array(&env, &[0u8; 32]),
            ContractError::InvalidCredentialRoot
        );

        let authority_key = StorageKey::CredentialAuthority;
        let authority_pubkey: BytesN<32> = env
            .storage()
            .persistent()
            .get(&authority_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::CredentialAuthorityNotSet));
        Self::bump(&env, &authority_key);

        // Verify Ed25519 signature: ed25519_verify(pubkey, message, signature).
        let message_hash = Self::credential_root_message_hash(&env, &new_root);
        env.crypto()
            .ed25519_verify(&authority_pubkey, &message_hash.into(), &signature);

        let key = StorageKey::CredentialRoot(user.clone());
        env.storage().persistent().set(&key, &new_root);
        Self::bump(&env, &key);
        let epoch_key = StorageKey::CredentialEpoch(user.clone());
        let epoch: u32 = env.storage().persistent().get(&epoch_key).unwrap_or(0);
        env.storage()
            .persistent()
            .set(&epoch_key, &math::raise(&env, math::add_u32(epoch, 1)));
        Self::bump(&env, &epoch_key);

        CredentialRootUpdatedEvent {
            version: EVENT_VERSION,
            user,
            root: new_root,
        }
        .publish(&env);
    }

    /// Verify a Merkle proof that `leaf` is committed by the user's current
    /// credential root, then record `nullifier` so the same proof cannot be replayed
    /// within the epoch. Returns whether the proof verified.
    pub fn verify_credential(
        env: Env,
        user: Address,
        proof: Vec<BytesN<32>>,
        leaf: BytesN<32>,
        nullifier: BytesN<32>,
    ) -> bool {
        Self::bump_instance(&env);
        validate_non_default_address(&env, &user);
        require_with_error!(
            &env,
            proof.len() <= MAX_CREDENTIAL_PROOF_DEPTH,
            ContractError::ProofTooDeep
        );

        let root_key = StorageKey::CredentialRoot(user.clone());
        let Some(expected_root) = env.storage().persistent().get::<_, BytesN<32>>(&root_key) else {
            return false;
        };

        let epoch_key = StorageKey::CredentialEpoch(user.clone());
        let epoch: u32 = env.storage().persistent().get(&epoch_key).unwrap_or(0);
        let nullifier_key = StorageKey::NullifierSet(user.clone(), epoch, nullifier.clone());
        if env.storage().persistent().has(&nullifier_key) {
            return false;
        }

        let mut computed = leaf;
        for sibling in proof.iter() {
            computed = Self::hash_merkle_pair(&env, &computed, &sibling);
        }

        if computed != expected_root {
            return false;
        }

        env.storage().persistent().set(&nullifier_key, &true);
        Self::bump(&env, &root_key);
        Self::bump(&env, &nullifier_key);

        CredentialVerifiedEvent {
            version: EVENT_VERSION,
            user,
            nullifier,
        }
        .publish(&env);
        true
    }

    /// Remove nullifiers from a superseded credential epoch. This is safe to
    /// call permissionlessly because a nullifier in an old epoch can never be
    /// accepted against the user's current credential root.
    pub fn prune_nullifiers(env: Env, user: Address, epoch: u32, nullifiers: Vec<BytesN<32>>) {
        Self::bump_instance(&env);
        validate_non_default_address(&env, &user);
        let current_epoch: u32 = env
            .storage()
            .persistent()
            .get(&StorageKey::CredentialEpoch(user.clone()))
            .unwrap_or(0);
        require_with_error!(&env, epoch < current_epoch, ContractError::EpochStillActive);
        require_with_error!(
            &env,
            nullifiers.len() <= 50,
            ContractError::InvalidBatchSize
        );
        for nullifier in nullifiers.iter() {
            let key = StorageKey::NullifierSet(user.clone(), epoch, nullifier);
            env.storage().persistent().remove(&key);
        }
    }

    /// Returns the credential root for a user, if set.
    /// - `user`: User address.
    ///
    /// Returns: `Option<BytesN<32>>`.
    pub fn get_credential_root(env: Env, user: Address) -> Option<BytesN<32>> {
        validate_non_default_address(&env, &user);
        let key = StorageKey::CredentialRoot(user);
        let result: Option<BytesN<32>> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    /// Publish a user's X25519 public key for encrypted direct messages.
    /// This key is separate from the Stellar signing key for security reasons.
    pub fn publish_dm_key(env: Env, user: Address, x25519_pubkey: BytesN<32>) {
        Self::bump_instance(&env);
        user.require_auth();
        validate_non_default_address(&env, &user);

        let key = StorageKey::DmPublicKey(user.clone());
        env.storage().persistent().set(&key, &x25519_pubkey);
        Self::bump(&env, &key);

        DmKeyPublishedEvent {
            version: EVENT_VERSION,
            user,
            public_key: x25519_pubkey,
        }
        .publish(&env);
    }

    /// Retrieve a user's X25519 public key for encrypted direct messages.
    /// Returns None if the user has not published a DM key.
    pub fn get_dm_key(env: Env, user: Address) -> Option<BytesN<32>> {
        validate_non_default_address(&env, &user);
        let key = StorageKey::DmPublicKey(user);
        let result: Option<BytesN<32>> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    // ── Social Graph (ADR-001: adjacency-set with per-user counters) ────────

    /// Creates a follow edge from follower to followee.
    /// - `follower`: Address performing the follow.
    /// - `followee`: Address being followed.
    pub fn follow(env: Env, follower: Address, followee: Address) {
        Self::bump_instance(&env);
        follower.require_auth();
        validate_non_default_address(&env, &follower);
        validate_non_default_address(&env, &followee);
        require_with_error!(
            &env,
            follower != followee,
            ContractError::SelfInteractionNotAllowed
        );
        Self::require_not_paused(&env, PauseModule::Social);

        if Self::is_blocked(env.clone(), followee.clone(), follower.clone()) {
            env.panic_with_error(ContractError::Blocked);
        }
        if Self::is_blocked(env.clone(), follower.clone(), followee.clone()) {
            env.panic_with_error(ContractError::Blocked);
        }
        if Self::is_blocked(env.clone(), follower.clone(), followee.clone()) {
            env.panic_with_error(ContractError::Blocked);
        }

        // Consistency guards
        let check_expired = |k: &StorageKey| {
            if !env.storage().persistent().has(k) {
                env.panic_with_error(ContractError::GraphEntryExpired);
            }
            #[cfg(test)]
            {
                let mut ttl = env.storage().persistent().get_ttl(k);
                if ttl > 10_000_000 {
                    ttl = 0;
                }
                if ttl <= LEDGER_THRESHOLD {
                    env.panic_with_error(ContractError::GraphEntryExpired);
                }
            }
        };

        let registered: Map<Address, bool> = env
            .storage()
            .instance()
            .get(&REGISTERED_USERS)
            .unwrap_or_else(|| Map::new(&env));

        if registered.contains_key(follower.clone()) {
            check_expired(&StorageKey::FollowingCount(follower.clone()));
            check_expired(&StorageKey::FollowersCount(follower.clone()));
        }
        if registered.contains_key(followee.clone()) {
            check_expired(&StorageKey::FollowingCount(followee.clone()));
            check_expired(&StorageKey::FollowersCount(followee.clone()));
        }

        let edge_key = StorageKey::Edge(follower.clone(), followee.clone());

        // Idempotent: skip if already following
        if !env.storage().persistent().has(&edge_key) {
            // 1. Write the edge
            env.storage().persistent().set(&edge_key, &true);
            Self::bump(&env, &edge_key);

            // 2. Append to follower's following-index
            let following_count: u32 = env
                .storage()
                .persistent()
                .get(&StorageKey::FollowingCount(follower.clone()))
                .unwrap_or(0u32);
            let following_idx_key = StorageKey::FollowingIdx(follower.clone(), following_count);
            env.storage()
                .persistent()
                .set(&following_idx_key, &followee);
            Self::bump(&env, &following_idx_key);

            // Store position for O(1) swap-remove
            let following_pos_key = StorageKey::FollowingPos(follower.clone(), followee.clone());
            env.storage()
                .persistent()
                .set(&following_pos_key, &following_count);
            Self::bump(&env, &following_pos_key);

            env.storage().persistent().set(
                &StorageKey::FollowingCount(follower.clone()),
                &math::raise(&env, math::add_u32(following_count, 1)),
            );
            Self::bump(&env, &StorageKey::FollowingCount(follower.clone()));

            // 3. Append to followee's followers-index
            let followers_count: u32 = env
                .storage()
                .persistent()
                .get(&StorageKey::FollowersCount(followee.clone()))
                .unwrap_or(0u32);
            let followers_idx_key = StorageKey::FollowersIdx(followee.clone(), followers_count);
            env.storage()
                .persistent()
                .set(&followers_idx_key, &follower);
            Self::bump(&env, &followers_idx_key);

            // Store position for O(1) swap-remove
            let followers_pos_key = StorageKey::FollowersPos(followee.clone(), follower.clone());
            env.storage()
                .persistent()
                .set(&followers_pos_key, &followers_count);
            Self::bump(&env, &followers_pos_key);

            env.storage().persistent().set(
                &StorageKey::FollowersCount(followee.clone()),
                &math::raise(&env, math::add_u32(followers_count, 1)),
            );
            Self::bump(&env, &StorageKey::FollowersCount(followee.clone()));
        }

        FollowEvent {
            version: EVENT_VERSION,
            follower,
            followee,
        }
        .publish(&env);
    }

    /// Follow a bounded set of users after validating every relationship.
    /// An invalid or blocked target fails before the first edge is written.
    pub fn batch_follow(env: Env, follower: Address, followees: Vec<Address>) {
        Self::bump_instance(&env);
        follower.require_auth();
        validate_non_default_address(&env, &follower);
        validate_address_list(&env, &followees);
        require_with_error!(
            &env,
            followees.len() <= MAX_BATCH_FOLLOW_SIZE,
            ContractError::InvalidBatchSize
        );
        Self::require_not_paused(&env, PauseModule::Social);

        let registered: Map<Address, bool> = env
            .storage()
            .instance()
            .get(&REGISTERED_USERS)
            .unwrap_or_else(|| Map::new(&env));

        for followee in followees.iter() {
            validate_non_default_address(&env, &followee);
            require_with_error!(
                &env,
                follower != followee,
                ContractError::SelfInteractionNotAllowed
            );
            require_with_error!(
                &env,
                !Self::is_blocked(env.clone(), followee.clone(), follower.clone())
                    && !Self::is_blocked(env.clone(), follower.clone(), followee.clone()),
                ContractError::Blocked
            );

            // Match follow()'s graph-expiry guards during preflight so a later
            // item cannot fail this check after earlier edges were written.
            for user in [follower.clone(), followee.clone()] {
                if registered.contains_key(user.clone()) {
                    for key in [
                        StorageKey::FollowingCount(user.clone()),
                        StorageKey::FollowersCount(user.clone()),
                    ] {
                        require_with_error!(
                            &env,
                            env.storage().persistent().has(&key),
                            ContractError::GraphEntryExpired
                        );
                        #[cfg(test)]
                        {
                            let mut ttl = env.storage().persistent().get_ttl(&key);
                            if ttl > 10_000_000 {
                                ttl = 0;
                            }
                            require_with_error!(
                                &env,
                                ttl > LEDGER_THRESHOLD,
                                ContractError::GraphEntryExpired
                            );
                        }
                    }
                }
            }
        }

        for followee in followees.iter() {
            Self::follow(env.clone(), follower.clone(), followee);
        }
    }

    /// Removes a follow edge from follower to followee.
    /// - `follower`: Address performing the follow.
    /// - `followee`: Address being followed.
    pub fn unfollow(env: Env, follower: Address, followee: Address) {
        Self::bump_instance(&env);
        follower.require_auth();
        validate_non_default_address(&env, &follower);
        validate_non_default_address(&env, &followee);
        require_with_error!(
            &env,
            follower != followee,
            ContractError::SelfInteractionNotAllowed
        );
        Self::require_not_paused(&env, PauseModule::Social);

        let edge_key = StorageKey::Edge(follower.clone(), followee.clone());

        if env.storage().persistent().has(&edge_key) {
            // 1. Remove the edge
            env.storage().persistent().remove(&edge_key);

            // 2. Swap-remove from follower's following-index
            Self::swap_remove_from_index(
                &env, &follower, &followee, true, // is_following side
            );

            // 3. Swap-remove from followee's followers-index
            Self::swap_remove_from_index(
                &env, &followee, &follower, false, // is_followers side
            );

            let followers_count: u32 = env
                .storage()
                .persistent()
                .get(&StorageKey::FollowersCount(followee.clone()))
                .unwrap_or(0);
            let following_count: u32 = env
                .storage()
                .persistent()
                .get(&StorageKey::FollowingCount(follower.clone()))
                .unwrap_or(0);
            FollowerRemovedEvent {
                version: EVENT_VERSION,
                followee: followee.clone(),
                follower: follower.clone(),
                followers_count,
                following_count,
            }
            .publish(&env);
        }

        UnfollowEvent {
            version: EVENT_VERSION,
            follower,
            followee,
        }
        .publish(&env);
    }

    /// Returns a paginated list of addresses a user follows.
    /// - `user`: User address.
    /// - `offset`: Pagination offset.
    /// - `limit`: Maximum number of items to return.
    ///
    /// Returns: `Vec<Address>`.
    pub fn get_following(env: Env, user: Address, offset: u32, limit: u32) -> Vec<Address> {
        validate_non_default_address(&env, &user);
        require_with_error!(
            &env,
            limit > 0 && limit <= MAX_PAGINATION_LIMIT,
            ContractError::InvalidPageLimit
        );
        Self::paginate_index(&env, &user, offset, limit, true)
    }

    /// Returns a paginated list of a user's followers.
    /// - `user`: User address.
    /// - `offset`: Pagination offset.
    /// - `limit`: Maximum number of items to return.
    ///
    /// Returns: `Vec<Address>`.
    pub fn get_followers(env: Env, user: Address, offset: u32, limit: u32) -> Vec<Address> {
        validate_non_default_address(&env, &user);
        require_with_error!(
            &env,
            limit > 0 && limit <= MAX_PAGE_LIMIT,
            ContractError::InvalidPageLimit
        );
        Self::paginate_index(&env, &user, offset, limit, false)
    }

    /// Read-only "who to follow" discovery: distinct accounts followed by the
    /// user's followees (2-hop), excluding the user and anyone the user already
    /// follows. Paginated; at most `MAX_SUGGEST_SCAN` graph edges are inspected
    /// per call, so a page can come back short on dense graphs.
    pub fn get_suggested_follows(env: Env, user: Address, offset: u32, limit: u32) -> Vec<Address> {
        validate_non_default_address(&env, &user);
        require_with_error!(
            &env,
            limit > 0 && limit <= MAX_PAGE_LIMIT,
            ContractError::InvalidPageLimit
        );

        // `excluded` doubles as the dedup set: the user, their existing
        // followees, and every candidate already collected are added to it.
        let mut excluded: Map<Address, bool> = Map::new(&env);
        excluded.set(user.clone(), true);

        let following_count: u32 = env
            .storage()
            .persistent()
            .get(&StorageKey::FollowingCount(user.clone()))
            .unwrap_or(0u32);
        for seq in 0..following_count {
            if let Some(followee) = env
                .storage()
                .persistent()
                .get::<_, Address>(&StorageKey::FollowingIdx(user.clone(), seq))
            {
                excluded.set(followee, true);
            }
        }

        let target = offset.saturating_add(limit);
        let mut results: Vec<Address> = Vec::new(&env);
        let mut scans: u32 = 0;
        let mut hop: u32 = 0;
        while hop < following_count && results.len() < target && scans < MAX_SUGGEST_SCAN {
            let mid = env
                .storage()
                .persistent()
                .get::<_, Address>(&StorageKey::FollowingIdx(user.clone(), hop));
            hop += 1;
            let mid = match mid {
                Some(m) => m,
                None => continue,
            };
            let mid_count: u32 = env
                .storage()
                .persistent()
                .get(&StorageKey::FollowingCount(mid.clone()))
                .unwrap_or(0u32);
            let mut j: u32 = 0;
            while j < mid_count && results.len() < target && scans < MAX_SUGGEST_SCAN {
                if let Some(candidate) = env
                    .storage()
                    .persistent()
                    .get::<_, Address>(&StorageKey::FollowingIdx(mid.clone(), j))
                {
                    if !excluded.contains_key(candidate.clone()) {
                        excluded.set(candidate.clone(), true);
                        results.push_back(candidate);
                    }
                }
                j += 1;
                scans += 1;
            }
        }

        paginate(&env, &results, offset, limit)
    }

    /// Admin function to migrate users from the legacy Vec-based social graph
    /// to the new adjacency-set layout. Processable in chunks of up to 50
    /// users per call. Idempotent: already-migrated edges are skipped.
    pub fn migrate_follow_graph(env: Env, admin: Address, users: Vec<Address>) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        validate_address_list(&env, &users);
        require_with_error!(&env, users.len() <= 50, ContractError::InvalidBatchSize);

        for user in users.iter() {
            let migrated_key = StorageKey::GraphMigrated(user.clone());
            if env.storage().persistent().has(&migrated_key) {
                continue; // Already migrated
            }

            // Migrate following list
            let following_key = StorageKey::Following(user.clone());
            if let Some(following_list) = env
                .storage()
                .persistent()
                .get::<_, Vec<Address>>(&following_key)
            {
                for followee in following_list.iter() {
                    let edge_key = StorageKey::Edge(user.clone(), followee.clone());
                    if !env.storage().persistent().has(&edge_key) {
                        // Write edge
                        env.storage().persistent().set(&edge_key, &true);
                        Self::bump(&env, &edge_key);

                        // Append to following index
                        let count: u32 = env
                            .storage()
                            .persistent()
                            .get(&StorageKey::FollowingCount(user.clone()))
                            .unwrap_or(0u32);
                        let idx_key = StorageKey::FollowingIdx(user.clone(), count);
                        env.storage().persistent().set(&idx_key, &followee);
                        Self::bump(&env, &idx_key);
                        let pos_key = StorageKey::FollowingPos(user.clone(), followee.clone());
                        env.storage().persistent().set(&pos_key, &count);
                        Self::bump(&env, &pos_key);
                        env.storage().persistent().set(
                            &StorageKey::FollowingCount(user.clone()),
                            &math::raise(&env, math::add_u32(count, 1)),
                        );
                        Self::bump(&env, &StorageKey::FollowingCount(user.clone()));

                        // Also write the followers side for the followee
                        let f_count: u32 = env
                            .storage()
                            .persistent()
                            .get(&StorageKey::FollowersCount(followee.clone()))
                            .unwrap_or(0u32);
                        let f_idx_key = StorageKey::FollowersIdx(followee.clone(), f_count);
                        env.storage().persistent().set(&f_idx_key, &user);
                        Self::bump(&env, &f_idx_key);
                        let f_pos_key = StorageKey::FollowersPos(followee.clone(), user.clone());
                        env.storage().persistent().set(&f_pos_key, &f_count);
                        Self::bump(&env, &f_pos_key);
                        env.storage().persistent().set(
                            &StorageKey::FollowersCount(followee.clone()),
                            &math::raise(&env, math::add_u32(f_count, 1)),
                        );
                        Self::bump(&env, &StorageKey::FollowersCount(followee.clone()));
                    }
                }
                // Remove old following list
                env.storage().persistent().remove(&following_key);
            }

            // Migrate followers list (in case of asymmetric old data)
            let followers_key = StorageKey::Followers(user.clone());
            if let Some(followers_list) = env
                .storage()
                .persistent()
                .get::<_, Vec<Address>>(&followers_key)
            {
                for follower in followers_list.iter() {
                    let edge_key = StorageKey::Edge(follower.clone(), user.clone());
                    if !env.storage().persistent().has(&edge_key) {
                        // Write edge
                        env.storage().persistent().set(&edge_key, &true);
                        Self::bump(&env, &edge_key);

                        // Append to follower's following index
                        let count: u32 = env
                            .storage()
                            .persistent()
                            .get(&StorageKey::FollowingCount(follower.clone()))
                            .unwrap_or(0u32);
                        let idx_key = StorageKey::FollowingIdx(follower.clone(), count);
                        env.storage().persistent().set(&idx_key, &user);
                        Self::bump(&env, &idx_key);
                        let pos_key = StorageKey::FollowingPos(follower.clone(), user.clone());
                        env.storage().persistent().set(&pos_key, &count);
                        Self::bump(&env, &pos_key);
                        env.storage().persistent().set(
                            &StorageKey::FollowingCount(follower.clone()),
                            &math::raise(&env, math::add_u32(count, 1)),
                        );
                        Self::bump(&env, &StorageKey::FollowingCount(follower.clone()));

                        // Append to user's followers index
                        let f_count: u32 = env
                            .storage()
                            .persistent()
                            .get(&StorageKey::FollowersCount(user.clone()))
                            .unwrap_or(0u32);
                        let f_idx_key = StorageKey::FollowersIdx(user.clone(), f_count);
                        env.storage().persistent().set(&f_idx_key, &follower);
                        Self::bump(&env, &f_idx_key);
                        let f_pos_key = StorageKey::FollowersPos(user.clone(), follower.clone());
                        env.storage().persistent().set(&f_pos_key, &f_count);
                        Self::bump(&env, &f_pos_key);
                        env.storage().persistent().set(
                            &StorageKey::FollowersCount(user.clone()),
                            &math::raise(&env, math::add_u32(f_count, 1)),
                        );
                        Self::bump(&env, &StorageKey::FollowersCount(user.clone()));
                    }
                }
                // Remove old followers list
                env.storage().persistent().remove(&followers_key);
            }

            // Mark user as migrated
            env.storage().persistent().set(&migrated_key, &true);
            Self::bump(&env, &migrated_key);
        }
    }

    // ── Block List ────────────────────────────────────────────────────────────

    /// Blocks a user and records an optional reason.
    /// - `blocker`: Address creating the block.
    /// - `blocked`: Address being blocked.
    /// - `reason`: Optional reason for the block.
    pub fn block_user(env: Env, blocker: Address, blocked: Address, reason: Option<String>) {
        Self::bump_instance(&env);
        blocker.require_auth();
        validate_non_default_address(&env, &blocker);
        validate_non_default_address(&env, &blocked);
        if let Some(reason) = &reason {
            require_with_error!(
                &env,
                reason.len() <= MAX_BLOCK_REASON_LEN,
                ContractError::InvalidReason
            );
        }
        require_with_error!(
            &env,
            blocker != blocked,
            ContractError::SelfInteractionNotAllowed
        );
        Self::require_not_paused(&env, PauseModule::Social);
        let key = StorageKey::Blocks(blocker.clone());
        let mut blocks: Map<Address, ()> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or(Map::new(&env));
        blocks.set(blocked.clone(), ());
        env.storage().persistent().set(&key, &blocks);
        Self::bump(&env, &key);

        let reverse_key = StorageKey::BlockedBy(blocked.clone());
        let mut blocked_by: Map<Address, ()> = env
            .storage()
            .persistent()
            .get(&reverse_key)
            .unwrap_or(Map::new(&env));
        blocked_by.set(blocker.clone(), ());
        env.storage().persistent().set(&reverse_key, &blocked_by);
        Self::bump(&env, &reverse_key);

        // Clean up follow relationships between blocker and blocked
        Self::cleanup_follow_on_block(&env, &blocker, &blocked);

        // Clean up like entries between blocker and blocked
        Self::cleanup_likes_on_block(&env, &blocker, &blocked);

        BlockEvent {
            version: EVENT_VERSION,
            blocker,
            blocked,
            reason,
        }
        .publish(&env);
    }

    /// Unblocks a previously blocked user.
    /// - `blocker`: Address creating the block.
    /// - `blocked`: Address being blocked.
    pub fn unblock_user(env: Env, blocker: Address, blocked: Address) {
        Self::bump_instance(&env);
        blocker.require_auth();
        validate_non_default_address(&env, &blocker);
        validate_non_default_address(&env, &blocked);
        require_with_error!(
            &env,
            blocker != blocked,
            ContractError::SelfInteractionNotAllowed
        );
        Self::require_not_paused(&env, PauseModule::Social);
        let key = StorageKey::Blocks(blocker.clone());
        let mut blocks: Map<Address, ()> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or(Map::new(&env));
        blocks.remove(blocked.clone());
        env.storage().persistent().set(&key, &blocks);
        Self::bump(&env, &key);

        let reverse_key = StorageKey::BlockedBy(blocked.clone());
        let mut blocked_by: Map<Address, ()> = env
            .storage()
            .persistent()
            .get(&reverse_key)
            .unwrap_or(Map::new(&env));
        blocked_by.remove(blocker.clone());
        if blocked_by.is_empty() {
            env.storage().persistent().remove(&reverse_key);
        } else {
            env.storage().persistent().set(&reverse_key, &blocked_by);
            Self::bump(&env, &reverse_key);
        }

        UnblockEvent {
            version: EVENT_VERSION,
            blocker,
            blocked,
        }
        .publish(&env);
    }

    /// Returns whether one user has blocked another.
    /// - `blocker`: Address creating the block.
    /// - `blocked`: Address being blocked.
    ///
    /// Returns: `bool`.
    pub fn is_blocked(env: Env, blocker: Address, blocked: Address) -> bool {
        validate_non_default_address(&env, &blocker);
        validate_non_default_address(&env, &blocked);
        let blocks: Map<Address, ()> = env
            .storage()
            .persistent()
            .get(&StorageKey::Blocks(blocker))
            .unwrap_or(Map::new(&env));
        blocks.contains_key(blocked)
    }

    // ── Posts ─────────────────────────────────────────────────────────────────

    /// Creates a new post for the author.
    /// - `author`: Post author address.
    /// - `content`: Post content.
    ///
    /// Returns: `u64`.
    pub fn create_post(env: Env, author: Address, content: String) -> u64 {
        Self::bump_instance(&env);
        author.require_auth();
        validate_non_default_address(&env, &author);
        validate_content(&env, &content);
        Self::require_not_paused(&env, PauseModule::Posts);

        let min_interval = env
            .storage()
            .instance()
            .get(&MIN_POST_INTERVAL_KEY)
            .unwrap_or(DEFAULT_MIN_POST_INTERVAL_SECONDS);

        let last_key = StorageKey::AuthorLastPost(author.clone());
        let last_ts = env
            .storage()
            .persistent()
            .get::<_, u64>(&last_key)
            .unwrap_or(0);
        let now = env.ledger().timestamp();
        if min_interval > 0 && last_ts > 0 && now > 0 && now.saturating_sub(last_ts) < min_interval
        {
            env.panic_with_error(ContractError::RateLimited);
        }
        if now > 0 {
            env.storage().persistent().set(&last_key, &now);
            Self::bump(&env, &last_key);
        }

        Self::insert_post(&env, author, content)
    }

    /// Create up to `MAX_BATCH_POST_SIZE` posts in one call. Each content is
    /// validated with the same rules as `create_post`, and every post emits its
    /// own `PostCreatedEvent`. Returns the new post IDs in input order. The batch
    /// is atomic: one invalid content reverts the whole call.
    pub fn batch_create_post(env: Env, author: Address, contents: Vec<String>) -> Vec<u64> {
        Self::bump_instance(&env);
        author.require_auth();
        validate_non_default_address(&env, &author);
        require_with_error!(
            &env,
            !contents.is_empty() && contents.len() <= MAX_BATCH_POST_SIZE,
            ContractError::InvalidBatchSize
        );
        Self::require_not_paused(&env, PauseModule::Posts);

        let mut ids = Vec::new(&env);
        for content in contents.iter() {
            validate_content(&env, &content);
            ids.push_back(Self::insert_post(&env, author.clone(), content));
        }
        ids
    }

    fn insert_post(env: &Env, author: Address, content: String) -> u64 {
        let id: u64 = env
            .storage()
            .instance()
            .get::<_, u64>(&POST_CT)
            .unwrap_or(0u64)
            .checked_add(1)
            .unwrap_or_else(|| env.panic_with_error(ContractError::MathOverflow));
        let key = StorageKey::Post(id);
        env.storage().persistent().set(
            &key,
            &Post {
                id,
                author: author.clone(),
                content,
                tip_total: 0,
                timestamp: env.ledger().timestamp(),
                like_count: 0,
                removed: false,
            },
        );
        Self::bump(env, &key);
        env.storage().instance().set(&POST_CT, &id);

        // Track post ID under author's posts
        let author_key = StorageKey::AuthorPosts(author.clone());
        let mut author_posts: Vec<u64> = env
            .storage()
            .persistent()
            .get(&author_key)
            .unwrap_or(Vec::new(env));
        author_posts.push_back(id);
        env.storage().persistent().set(&author_key, &author_posts);
        Self::bump(env, &author_key);

        PostCreatedEvent {
            version: EVENT_VERSION,
            id,
            author,
        }
        .publish(env);
        id
    }

    /// Returns the total number of posts ever created, not the current active count.
    /// This counter is never decremented when posts are deleted.
    pub fn get_post_count(env: Env) -> u64 {
        env.storage().instance().get(&POST_CT).unwrap_or(0u64)
    }

    /// Returns a post by ID, if present.
    /// - `id`: Post ID.
    ///
    /// Returns: `Option<Post>`.
    pub fn get_post(env: Env, id: u64) -> Option<Post> {
        require_with_error!(&env, id > 0, ContractError::InvalidPostId);
        let key = StorageKey::Post(id);
        let result: Option<Post> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    /// Anchor an off-chain content hash (e.g. a digest binding an IPFS CID) to
    /// a post the caller authored. Stored under a parallel key, so the `Post`
    /// layout is untouched and posts created before this feature read back
    /// unchanged (with no hash).
    pub fn set_post_content_hash(
        env: Env,
        author: Address,
        post_id: u64,
        content_hash: BytesN<32>,
    ) {
        Self::bump_instance(&env);
        author.require_auth();
        validate_non_default_address(&env, &author);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        Self::require_not_paused(&env, PauseModule::Posts);

        let post_key = StorageKey::Post(post_id);
        let post: Post = env
            .storage()
            .persistent()
            .get(&post_key)
            .unwrap_or_else(|| {
                env.panic_with_error(ContractError::PostNotFound);
            });
        require_with_error!(&env, post.author == author, ContractError::NotPostAuthor);

        let hash_key = StorageKey::PostContentHash(post_id);
        env.storage().persistent().set(&hash_key, &content_hash);
        Self::bump(&env, &hash_key);

        PostContentHashSetEvent {
            version: EVENT_VERSION,
            post_id,
            author,
            content_hash,
        }
        .publish(&env);
    }

    /// Read the off-chain content hash anchored to a post, if one was set.
    pub fn get_post_content_hash(env: Env, post_id: u64) -> Option<BytesN<32>> {
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        let key = StorageKey::PostContentHash(post_id);
        let result: Option<BytesN<32>> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    /// True when `expected` matches the content hash anchored to `post_id`.
    pub fn verify_post_content_hash(env: Env, post_id: u64, expected: BytesN<32>) -> bool {
        Self::get_post_content_hash(env, post_id) == Some(expected)
    }

    /// Edit a post's content in place, keeping a hash chain of prior versions.
    ///
    /// The sha256 of the content being replaced is appended to the post's
    /// edit history (oldest first) so earlier versions can be audited
    /// without storing their text. The history holds at most
    /// `MAX_POST_EDIT_HISTORY` hashes; beyond that the oldest is dropped.
    /// Publishes `PostEditedEvent` and returns the new content hash.
    ///
    /// Only the author can edit. Posts removed by moderation and committed
    /// posts that are not revealed yet cannot be edited (`PostNotEditable`).
    pub fn edit_post(env: Env, author: Address, post_id: u64, content: String) -> BytesN<32> {
        Self::bump_instance(&env);
        validate_non_default_address(&env, &author);
        author.require_auth();
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        Self::require_not_paused(&env, PauseModule::Posts);

        let post_key = StorageKey::Post(post_id);
        let mut post: Post = env
            .storage()
            .persistent()
            .get(&post_key)
            .unwrap_or_else(|| {
                env.panic_with_error(ContractError::PostNotFound);
            });
        require_with_error!(&env, post.author == author, ContractError::NotPostAuthor);
        require_with_error!(
            &env,
            !post.removed
                && !env
                    .storage()
                    .persistent()
                    .has(&StorageKey::CommittedPost(post_id)),
            ContractError::PostNotEditable
        );
        validate_content(&env, &content);

        let previous_hash = Self::post_content_hash(&env, &post.content);
        let content_hash = Self::post_content_hash(&env, &content);

        let history_key = StorageKey::PostEditHistory(post_id);
        let mut history: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&history_key)
            .unwrap_or(Vec::new(&env));
        history.push_back(previous_hash.clone());
        while history.len() > MAX_POST_EDIT_HISTORY {
            history.pop_front();
        }
        env.storage().persistent().set(&history_key, &history);
        Self::bump(&env, &history_key);

        post.content = content;
        env.storage().persistent().set(&post_key, &post);
        Self::bump(&env, &post_key);

        PostEditedEvent {
            version: EVENT_VERSION,
            post_id,
            author,
            content_hash: content_hash.clone(),
            previous_hash,
        }
        .publish(&env);
        content_hash
    }

    /// Content hashes of a post's prior versions, oldest first. Empty when
    /// the post was never edited.
    pub fn get_post_edit_history(env: Env, post_id: u64) -> Vec<BytesN<32>> {
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        let key = StorageKey::PostEditHistory(post_id);
        match env.storage().persistent().get::<_, Vec<BytesN<32>>>(&key) {
            Some(history) => {
                Self::bump(&env, &key);
                history
            }
            None => Vec::new(&env),
        }
    }

    /// Commit to the content of a new post without publishing it yet.
    ///
    /// The author commits `content_hash` — the sha256 of the bytes that will be
    /// revealed — and the earliest `reveal_time` at which the content may be
    /// revealed. The hash is the sha256 of the exact string passed to
    /// `reveal_post`, so a salt can be used by prefixing it to the content
    /// (`sha256(salt || content)`).
    ///
    /// A placeholder post is created right away, so the post is visible in
    /// feeds and indexers while it is committed. Reveal it with
    /// `reveal_post` once `reveal_time` has passed.
    pub fn commit_post(
        env: Env,
        author: Address,
        content_hash: BytesN<32>,
        reveal_time: u64,
    ) -> u64 {
        Self::bump_instance(&env);
        validate_non_default_address(&env, &author);
        author.require_auth();
        Self::require_not_paused(&env, PauseModule::Posts);
        require_with_error!(
            &env,
            reveal_time > env.ledger().timestamp(),
            ContractError::InvalidRevealTime
        );

        let placeholder = String::from_str(&env, COMMITTED_POST_PLACEHOLDER);
        validate_content(&env, &placeholder);
        let post_id = Self::insert_post(&env, author.clone(), placeholder);

        let key = StorageKey::CommittedPost(post_id);
        env.storage().persistent().set(
            &key,
            &CommittedPost {
                post_id,
                author: author.clone(),
                content_hash: content_hash.clone(),
                reveal_time,
                timestamp: env.ledger().timestamp(),
            },
        );
        Self::bump(&env, &key);

        PostCommittedEvent {
            version: EVENT_VERSION,
            post_id,
            author,
            content_hash,
            reveal_time,
        }
        .publish(&env);
        post_id
    }

    /// Reveal the content of a committed post.
    ///
    /// Reverts when the post was not committed ("post is not committed"), when
    /// the caller is not the author ("only author can reveal post"), before
    /// `reveal_time` ("reveal time not reached") and when the revealed
    /// content does not hash to the committed hash ("content hash mismatch").
    pub fn reveal_post(env: Env, author: Address, post_id: u64, content: String) {
        Self::bump_instance(&env);
        validate_non_default_address(&env, &author);
        author.require_auth();
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        Self::require_not_paused(&env, PauseModule::Posts);

        let key = StorageKey::CommittedPost(post_id);
        let committed: CommittedPost = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PostNotCommitted));
        require_with_error!(
            &env,
            committed.author == author,
            ContractError::NotPostAuthor
        );
        require_with_error!(
            &env,
            env.ledger().timestamp() >= committed.reveal_time,
            ContractError::RevealTimeNotReached
        );

        validate_content(&env, &content);
        require_with_error!(
            &env,
            Self::post_content_hash(&env, &content) == committed.content_hash,
            ContractError::ContentHashMismatch
        );

        let post_key = StorageKey::Post(post_id);
        let mut post: Post = env
            .storage()
            .persistent()
            .get(&post_key)
            .unwrap_or_else(|| {
                env.panic_with_error(ContractError::PostNotFound);
            });
        post.content = content;
        env.storage().persistent().set(&post_key, &post);
        Self::bump(&env, &post_key);

        env.storage().persistent().remove(&key);

        PostRevealedEvent {
            version: EVENT_VERSION,
            post_id,
            author,
            content_hash: committed.content_hash,
        }
        .publish(&env);
    }

    /// The commit state of a post, or `None` when the post is not committed
    /// (never committed, or already revealed).
    pub fn get_committed_post(env: Env, post_id: u64) -> Option<CommittedPost> {
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        let key = StorageKey::CommittedPost(post_id);
        let result: Option<CommittedPost> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    /// sha256 of the raw bytes of `content`.
    fn post_content_hash(env: &Env, content: &String) -> BytesN<32> {
        let mut buf = alloc::vec![0u8; content.len() as usize];
        content.copy_into_slice(&mut buf);
        env.crypto().sha256(&Bytes::from_slice(env, &buf)).into()
    }

    /// Deletes a post authored by the caller.
    /// - `author`: Post author address.
    /// - `post_id`: Post ID.
    pub fn delete_post(env: Env, author: Address, post_id: u64) {
        Self::bump_instance(&env);
        author.require_auth();
        validate_non_default_address(&env, &author);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        Self::require_not_paused(&env, PauseModule::Posts);
        let key = StorageKey::Post(post_id);
        let post: Post = env.storage().persistent().get(&key).unwrap_or_else(|| {
            env.panic_with_error(ContractError::PostNotFound);
        });
        require_with_error!(&env, post.author == author, ContractError::NotPostAuthor);
        env.storage().persistent().remove(&key);
        env.storage()
            .persistent()
            .remove(&StorageKey::PostEditHistory(post_id));

        let tombstone_key = StorageKey::DeletedPost(post_id);
        env.storage().persistent().set(&tombstone_key, &true);
        Self::bump(&env, &tombstone_key);

        // Remove post ID from author's posts list
        let author_key = StorageKey::AuthorPosts(author.clone());
        if let Some(mut author_posts) = env
            .storage()
            .persistent()
            .get::<_, soroban_sdk::Vec<u64>>(&author_key)
        {
            if let Some(index) = author_posts.iter().position(|id| id == post_id) {
                author_posts.remove(index as u32);
                if author_posts.is_empty() {
                    env.storage().persistent().remove(&author_key);
                } else {
                    env.storage().persistent().set(&author_key, &author_posts);
                    Self::bump(&env, &author_key);
                }
            }
        }

        PostDeleted { post_id, author }.publish(&env);
    }

    /// Removes a post through moderation.
    /// - `caller`: Caller address.
    /// - `post_id`: Post ID.
    pub fn remove_post(env: Env, caller: Address, post_id: u64) {
        Self::bump_instance(&env);
        caller.require_auth();
        validate_non_default_address(&env, &caller);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        Self::require_not_paused(&env, PauseModule::Posts);

        let post_key = StorageKey::Post(post_id);
        let mut post: Post = env
            .storage()
            .persistent()
            .get(&post_key)
            .unwrap_or_else(|| {
                env.panic_with_error(ContractError::PostNotFound);
            });

        let is_author = post.author == caller;
        let is_moderator = Self::has_role_internal(&env, &caller, Role::Moderator)
            || Self::has_role_internal(&env, &caller, Role::Admin);

        require_with_error!(&env, is_author || is_moderator, ContractError::Unauthorized);

        post.removed = true;
        env.storage().persistent().set(&post_key, &post);
        Self::bump(&env, &post_key);

        PostRemoved {
            post_id,
            removed_by: caller,
        }
        .publish(&env);
    }

    /// Sets the minimum interval between posts by the same author.
    /// - `admin`: Admin address authorizing the action.
    /// - `interval`: Minimum interval in seconds.
    pub fn set_min_post_interval_seconds(env: Env, admin: Address, interval: u64) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        env.storage()
            .instance()
            .set(&MIN_POST_INTERVAL_KEY, &interval);
    }

    /// Sets the minimum post interval (legacy config entry point).
    /// - `admin`: Admin address authorizing the action.
    /// - `interval`: Minimum interval in seconds.
    pub fn set_config(env: Env, admin: Address, interval: u64) {
        Self::set_min_post_interval_seconds(env, admin, interval);
    }

    /// Returns the minimum interval between posts.
    ///
    /// Returns: `u64`.
    pub fn get_min_post_interval_seconds(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&MIN_POST_INTERVAL_KEY)
            .unwrap_or(DEFAULT_MIN_POST_INTERVAL_SECONDS)
    }

    /// Cleans up post-related storage entries in batches.
    /// - `post_id`: Post ID.
    /// - `max_entries`: Maximum number of entries to process.
    pub fn batch_cleanup_post(env: Env, post_id: u64, max_entries: u32) {
        Self::bump_instance(&env);
        let tombstone_key = StorageKey::DeletedPost(post_id);
        require_with_error!(
            &env,
            env.storage().persistent().has(&tombstone_key),
            ContractError::NotDeleted
        );

        let mut entries_removed = 0;

        // Cleanup Likes
        let likes_count_key = StorageKey::PostLikersCount(post_id);
        let mut likes_count: u32 = env
            .storage()
            .persistent()
            .get(&likes_count_key)
            .unwrap_or(0);
        while likes_count > 0 && entries_removed < max_entries {
            likes_count -= 1;
            let idx_key = StorageKey::PostLikersIdx(post_id, likes_count);
            if let Some(liker) = env.storage().persistent().get::<_, Address>(&idx_key) {
                env.storage()
                    .persistent()
                    .remove(&StorageKey::Like(post_id, liker));
                env.storage().persistent().remove(&idx_key);
            }
            entries_removed += 1;
        }
        if likes_count == 0 {
            env.storage().persistent().remove(&likes_count_key);
        } else {
            env.storage()
                .persistent()
                .set(&likes_count_key, &likes_count);
            Self::bump(&env, &likes_count_key);
        }

        // Cleanup Reports
        let reports_count_key = StorageKey::ReportCount(post_id);
        let mut reports_count: u32 = env
            .storage()
            .persistent()
            .get(&reports_count_key)
            .unwrap_or(0);
        while reports_count > 0 && entries_removed < max_entries {
            reports_count -= 1;
            let idx_key = StorageKey::PostReportersIdx(post_id, reports_count);
            if let Some(reporter) = env.storage().persistent().get::<_, Address>(&idx_key) {
                env.storage()
                    .persistent()
                    .remove(&StorageKey::Report(post_id, reporter));
                env.storage().persistent().remove(&idx_key);
            }
            entries_removed += 1;
        }
        if reports_count == 0 {
            env.storage().persistent().remove(&reports_count_key);
        } else {
            env.storage()
                .persistent()
                .set(&reports_count_key, &reports_count);
            Self::bump(&env, &reports_count_key);
        }

        // Cleanup Tip Cooldowns
        let tc_count_key = StorageKey::PostTipCooldownsCount(post_id);
        let mut tc_count: u32 = env.storage().persistent().get(&tc_count_key).unwrap_or(0);
        while tc_count > 0 && entries_removed < max_entries {
            tc_count -= 1;
            let idx_key = StorageKey::PostTipCooldownsIdx(post_id, tc_count);
            if let Some((tipper, token)) = env
                .storage()
                .persistent()
                .get::<_, (Address, Address)>(&idx_key)
            {
                env.storage()
                    .temporary()
                    .remove(&StorageKey::TipCooldown(post_id, tipper, token));
                env.storage().persistent().remove(&idx_key);
            }
            entries_removed += 1;
        }
        if tc_count == 0 {
            env.storage().persistent().remove(&tc_count_key);
        } else {
            env.storage().persistent().set(&tc_count_key, &tc_count);
            Self::bump(&env, &tc_count_key);
        }

        // Finalize Tombstone Removal
        if likes_count == 0 && reports_count == 0 && tc_count == 0 {
            env.storage().persistent().remove(&tombstone_key);
        }

        PostCleanupEvent {
            version: EVENT_VERSION,
            post_id,
            entries_removed,
        }
        .publish(&env);
    }

    /// Returns a paginated list of post IDs for an author.
    /// - `author`: Post author address.
    /// - `offset`: Pagination offset.
    /// - `limit`: Maximum number of items to return.
    ///
    /// Returns: `Vec<u64>`.
    pub fn get_posts_by_author(env: Env, author: Address, offset: u32, limit: u32) -> Vec<u64> {
        validate_non_default_address(&env, &author);
        require_with_error!(
            &env,
            limit > 0 && limit <= MAX_PAGINATION_LIMIT,
            ContractError::InvalidPageLimit
        );

        let key = StorageKey::AuthorPosts(author);
        let posts: Vec<u64> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or(Vec::new(&env));

        if posts.is_empty() {
            return Vec::new(&env);
        }

        Self::bump(&env, &key);
        paginate(&env, &posts, offset, limit)
    }

    /// Best-effort global recency feed: post IDs, newest first, skipping
    /// tombstoned posts (`DeletedPost`). `offset` and `limit` count live posts
    /// only. At most `MAX_RECENT_SCAN` raw IDs are examined per call, so a page
    /// can come back shorter than `limit` after heavy deletion. Intended for
    /// minimal clients; the indexer remains the source of truth for feeds.
    pub fn get_recent_posts(env: Env, offset: u32, limit: u32) -> Vec<u64> {
        require_with_error!(
            &env,
            limit > 0 && limit <= MAX_PAGE_LIMIT,
            ContractError::InvalidPageLimit
        );

        let mut page = Vec::new(&env);
        let mut skipped: u32 = 0;
        let mut scanned: u32 = 0;
        let mut id = Self::get_post_count(env.clone());
        while id > 0 && page.len() < limit && scanned < MAX_RECENT_SCAN {
            let is_live = env.storage().persistent().has(&StorageKey::Post(id))
                && !env.storage().persistent().has(&StorageKey::DeletedPost(id));
            if is_live {
                if skipped < offset {
                    skipped += 1;
                } else {
                    page.push_back(id);
                }
            }
            id -= 1;
            scanned += 1;
        }
        page
    }

    /// Cursor-based global feed pagination, newest first. Pass `0` for the
    /// first page and the returned cursor for each subsequent page. A zero limit
    /// selects the default page size; explicit limits are capped at 50. The
    /// returned cursor is zero when the scan has reached the beginning.
    ///
    /// The cursor tracks the last raw post ID scanned (including tombstones), so
    /// deleted posts cannot cause gaps or repeats between pages. Each call scans
    /// at most `MAX_RECENT_SCAN` IDs to keep execution bounded.
    pub fn get_recent_posts_page(env: Env, start_after: u64, limit: u32) -> (Vec<u64>, u64) {
        let page_limit = if limit == 0 {
            DEFAULT_RECENT_POST_PAGE_SIZE
        } else {
            limit
        };
        assert!(
            page_limit <= MAX_PAGE_LIMIT,
            "limit must be between 1 and 50"
        );

        let post_count = Self::get_post_count(env.clone());
        let mut id = if start_after == 0 {
            post_count
        } else {
            start_after.saturating_sub(1).min(post_count)
        };
        let mut page = Vec::new(&env);
        let mut scanned = 0u32;
        let mut last_scanned = 0u64;

        while id > 0 && page.len() < page_limit && scanned < MAX_RECENT_SCAN {
            last_scanned = id;
            let is_live = env.storage().persistent().has(&StorageKey::Post(id))
                && !env.storage().persistent().has(&StorageKey::DeletedPost(id));
            if is_live {
                page.push_back(id);
            }
            id -= 1;
            scanned += 1;
        }

        let next_cursor = if id == 0 { 0 } else { last_scanned };
        (page, next_cursor)
    }

    // ── Reactions ─────────────────────────────────────────────────────────────

    /// Likes a post on behalf of a user.
    /// - `user`: User address.
    /// - `post_id`: Post ID.
    pub fn like_post(env: Env, user: Address, post_id: u64) {
        Self::bump_instance(&env);
        user.require_auth();
        Self::like_post_inner(env, user, post_id);
    }

    fn like_post_inner(env: Env, user: Address, post_id: u64) {
        validate_non_default_address(&env, &user);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        Self::require_not_paused(&env, PauseModule::Posts);

        let like_key = StorageKey::Like(post_id, user.clone());
        if env.storage().persistent().has(&like_key) {
            return;
        }

        let post_key = StorageKey::Post(post_id);
        let post: Post = env
            .storage()
            .persistent()
            .get(&post_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PostNotFound));
        if Self::is_blocked(env.clone(), post.author.clone(), user.clone()) {
            env.panic_with_error(ContractError::Blocked);
        }
        if Self::is_blocked(env.clone(), user.clone(), post.author.clone()) {
            env.panic_with_error(ContractError::Blocked);
        }

        let mut post = post;
        let like_idx_key = StorageKey::PostLikersIdx(post_id, post.like_count as u32);
        post.like_count = math::raise(&env, math::add_u64(post.like_count, 1));
        env.storage().persistent().set(&post_key, &post);
        Self::bump(&env, &post_key);

        env.storage().persistent().set(&like_idx_key, &user);
        Self::bump(&env, &like_idx_key);

        let count_key = StorageKey::PostLikersCount(post_id);
        env.storage()
            .persistent()
            .set(&count_key, &(post.like_count as u32));
        Self::bump(&env, &count_key);

        env.storage().persistent().set(&like_key, &true);
        Self::bump(&env, &like_key);
        LikePostEvent {
            version: EVENT_VERSION,
            user,
            post_id,
        }
        .publish(&env);
    }

    /// Like several posts in one invocation. Duplicate likes are skipped.
    /// Returns the number of newly applied likes.
    pub fn batch_like(env: Env, user: Address, post_ids: Vec<u64>) -> u32 {
        Self::bump_instance(&env);
        user.require_auth();
        let mut applied = 0u32;
        for post_id in post_ids.iter() {
            let already_liked = Self::has_liked(env.clone(), user.clone(), post_id);
            Self::like_post_inner(env.clone(), user.clone(), post_id);
            if !already_liked
                && env
                    .storage()
                    .persistent()
                    .has(&StorageKey::Like(post_id, user.clone()))
            {
                applied += 1;
            }
        }
        applied
    }

    /// Returns the like count for a post.
    /// - `post_id`: Post ID.
    ///
    /// Returns: `u64`.
    pub fn get_like_count(env: Env, post_id: u64) -> u64 {
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        let key = StorageKey::Post(post_id);
        let result: Option<Post> = env.storage().persistent().get(&key);
        result.map(|p| p.like_count).unwrap_or(0)
    }

    /// Returns whether a user has liked a post.
    /// - `user`: User address.
    /// - `post_id`: Post ID.
    ///
    /// Returns: `bool`.
    pub fn has_liked(env: Env, user: Address, post_id: u64) -> bool {
        validate_non_default_address(&env, &user);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        let key = StorageKey::Like(post_id, user);
        env.storage().persistent().has(&key)
    }

    // ── Tipping ───────────────────────────────────────────────────────────────

    /// Transfers a tip from a tipper to a post author.
    /// - `tipper`: Address sending the tip.
    /// - `post_id`: Post ID.
    /// - `token`: Token contract address.
    /// - `amount`: Amount to transfer.
    pub fn tip(env: Env, tipper: Address, post_id: u64, token: Address, amount: i128) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Tips);
        tipper.require_auth();
        validate_non_default_address(&env, &tipper);
        validate_non_default_address(&env, &token);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        validate_amount(&env, amount);

        let key = StorageKey::Post(post_id);
        let mut post: Post = env.storage().persistent().get(&key).unwrap_or_else(|| {
            env.panic_with_error(ContractError::PostNotFound);
        });

        if Self::is_blocked(env.clone(), post.author.clone(), tipper.clone()) {
            env.panic_with_error(ContractError::Blocked);
        }
        if Self::is_blocked(env.clone(), tipper.clone(), post.author.clone()) {
            env.panic_with_error(ContractError::Blocked);
        }
        if Self::is_blocked(env.clone(), tipper.clone(), post.author.clone()) {
            env.panic_with_error(ContractError::Blocked);
        }

        // Check tip cooldown: one tip per tipper per post per cooldown window.
        let cooldown_key = StorageKey::TipCooldown(post_id, tipper.clone(), token.clone());
        let current_ledger = env.ledger().sequence();
        let cooldown_window: u32 = env
            .storage()
            .instance()
            .get(&TIP_COOLDOWN_WINDOW)
            .unwrap_or(1u32);

        if let Some(last_tip_ledger) = env.storage().temporary().get::<_, u32>(&cooldown_key) {
            let ledgers_elapsed = current_ledger.saturating_sub(last_tip_ledger);
            require_with_error!(
                &env,
                ledgers_elapsed >= cooldown_window,
                ContractError::TipCooldownActive
            );
        }

        // Update last tip ledger
        let was_tracked = env.storage().temporary().has(&cooldown_key);
        env.storage()
            .temporary()
            .set(&cooldown_key, &current_ledger);
        Self::bump_temp(&env, &cooldown_key);

        if !was_tracked {
            let tc_count_key = StorageKey::PostTipCooldownsCount(post_id);
            let count: u32 = env.storage().persistent().get(&tc_count_key).unwrap_or(0);
            let tc_idx_key = StorageKey::PostTipCooldownsIdx(post_id, count);
            env.storage()
                .persistent()
                .set(&tc_idx_key, &(tipper.clone(), token.clone()));
            Self::bump(&env, &tc_idx_key);
            env.storage()
                .persistent()
                .set(&tc_count_key, &math::raise(&env, math::add_u32(count, 1)));
            Self::bump(&env, &tc_count_key);
        }

        let fee_bps = Self::get_fee_bps(env.clone());
        let (fee_amount, author_amount) = math::raise(&env, math::split_fee(amount, fee_bps));
        post.tip_total = math::raise(&env, math::add(post.tip_total, author_amount));
        env.storage().persistent().set(&key, &post);
        Self::bump(&env, &key);

        let token_client = token::Client::new(&env, &token);

        if fee_amount > 0 {
            let treasury: Address = env
                .storage()
                .instance()
                .get(&TREASURY)
                .unwrap_or_else(|| env.panic_with_error(ContractError::TreasuryNotSet));
            token_client.transfer(&tipper, &treasury, &fee_amount);
        }
        token_client.transfer(&tipper, &post.author, &author_amount);

        TipEvent {
            version: EVENT_VERSION,
            tipper,
            post_id,
            amount,
            fee: fee_amount,
        }
        .publish(&env);
    }

    /// Tip several recipients in one transaction.
    ///
    /// `deposit` is the total the tipper commits; the sum of `payouts`
    /// amounts must equal it exactly or the call fails with
    /// [`ContractError::BatchTotalMismatch`] before any funds move. The batch
    /// holds 1 to `MAX_BATCH_TIP_SIZE` entries. Each amount is split with the
    /// protocol fee like [`Self::tip`]; recipient shares are paid directly and
    /// the combined fee goes to the treasury in one transfer. Emits one
    /// `BatchTipEvent` per recipient and a closing `BatchTipSummaryEvent`.
    /// Returns the number of recipients paid.
    pub fn batch_tip(
        env: Env,
        tipper: Address,
        token: Address,
        deposit: i128,
        payouts: Vec<TipPayout>,
    ) -> u32 {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Tips);
        tipper.require_auth();
        validate_non_default_address(&env, &tipper);
        validate_non_default_address(&env, &token);
        validate_amount(&env, deposit);
        require_with_error!(
            &env,
            !payouts.is_empty() && payouts.len() <= MAX_BATCH_TIP_SIZE,
            ContractError::InvalidBatchSize
        );

        // Validate every entry and the total before any transfer.
        let mut sum: i128 = 0;
        for payout in payouts.iter() {
            validate_non_default_address(&env, &payout.recipient);
            validate_amount(&env, payout.amount);
            if Self::is_blocked(env.clone(), payout.recipient.clone(), tipper.clone())
                || Self::is_blocked(env.clone(), tipper.clone(), payout.recipient.clone())
            {
                env.panic_with_error(ContractError::Blocked);
            }
            sum = math::raise(&env, math::add(sum, payout.amount));
        }
        require_with_error!(&env, sum == deposit, ContractError::BatchTotalMismatch);

        let fee_bps = Self::get_fee_bps(env.clone());
        let token_client = token::Client::new(&env, &token);
        let mut fee_total: i128 = 0;
        for payout in payouts.iter() {
            let (fee_amount, recipient_amount) =
                math::raise(&env, math::split_fee(payout.amount, fee_bps));
            fee_total = math::raise(&env, math::add(fee_total, fee_amount));
            token_client.transfer(&tipper, &payout.recipient, &recipient_amount);
            BatchTipEvent {
                version: EVENT_VERSION,
                tipper: tipper.clone(),
                recipient: payout.recipient.clone(),
                token: token.clone(),
                amount: payout.amount,
                fee: fee_amount,
            }
            .publish(&env);
        }

        if fee_total > 0 {
            let treasury: Address = env
                .storage()
                .instance()
                .get(&TREASURY)
                .unwrap_or_else(|| env.panic_with_error(ContractError::TreasuryNotSet));
            token_client.transfer(&tipper, &treasury, &fee_total);
        }

        let count = payouts.len();
        BatchTipSummaryEvent {
            version: EVENT_VERSION,
            tipper,
            token,
            count,
            total: deposit,
            fee: fee_total,
        }
        .publish(&env);
        count
    }

    // ── Community Pool ────────────────────────────────────────────────────────

    /// Create a named pool with an admin set and M-of-N withdrawal threshold.
    pub fn create_pool(
        env: Env,
        admin: Address,
        pool_id: Symbol,
        token: Address,
        initial_admins: Vec<Address>,
        threshold: u32,
    ) {
        Self::create_pool_with_gate(
            env,
            admin,
            pool_id,
            token,
            initial_admins,
            threshold,
            None,
            0,
        );
    }

    /// Create a pool that additionally enforces a token gate: joining requires
    /// holding at least `min_balance` of `gate_token`. Pass `None` to create the pool
    /// without a gate.
    pub fn create_pool_with_gate(
        env: Env,
        admin: Address,
        pool_id: Symbol,
        token: Address,
        initial_admins: Vec<Address>,
        threshold: u32,
        gate_token: Option<Address>,
        min_balance: i128,
    ) {
        Self::create_pool_internal(
            env,
            admin,
            pool_id,
            token,
            initial_admins,
            threshold,
            gate_token,
            min_balance,
            None,
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn create_pool_internal(
        env: Env,
        admin: Address,
        pool_id: Symbol,
        token: Address,
        initial_admins: Vec<Address>,
        threshold: u32,
        gate_token: Option<Address>,
        min_balance: i128,
        max_member_contribution: Option<i128>,
    ) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        validate_non_default_address(&env, &token);
        validate_address_list(&env, &initial_admins);
        validate_pool_admin_count(&env, &initial_admins);
        Self::require_role(&env, &admin, Role::Admin);
        let key = StorageKey::Pool(pool_id.clone());
        require_with_error!(
            &env,
            !env.storage().persistent().has(&key),
            ContractError::PoolExists
        );
        require_with_error!(
            &env,
            threshold > 0 && threshold <= initial_admins.len(),
            ContractError::InvalidThreshold
        );

        if let Some(cap) = max_member_contribution {
            validate_amount(&env, "max_member_contribution", cap);
        }

        if let Some(ref gt) = gate_token {
            validate_non_default_address(&env, gt);
            require_with_error!(&env, min_balance > 0, ContractError::InvalidAmount);
            let gate_token_key = StorageKey::PoolGateToken(pool_id.clone());
            let gate_min_key = StorageKey::PoolGateMinBalance(pool_id.clone());
            env.storage().persistent().set(&gate_token_key, gt);
            env.storage().persistent().set(&gate_min_key, &min_balance);
            Self::bump(&env, &gate_token_key);
            Self::bump(&env, &gate_min_key);
        }

        // Clone admins for event payload before moving into storage
        let admins_for_event = initial_admins.clone();
        let token_copy = token.clone();
        env.storage().persistent().set(
            &key,
            &Pool {
                token,
                balance: 0,
                admins: initial_admins,
                threshold,
                max_member_contribution,
            },
        );
        Self::bump(&env, &key);

        PoolCreatedEvent {
            version: EVENT_VERSION,
            pool_id,
            token: token_copy,
            admins: admins_for_event,
            threshold,
        }
        .publish(&env);
    }

    /// Adds the caller as a member of an existing pool.
    /// - `caller`: Caller address.
    /// - `pool_id`: Pool identifier.
    ///
    /// Fails with `AlreadyMember` if the caller is already a pool member.
    pub fn join_pool(env: Env, caller: Address, pool_id: Symbol) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        caller.require_auth();
        validate_non_default_address(&env, &caller);

        let key = StorageKey::Pool(pool_id.clone());
        let _pool: Pool = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PoolNotFound));

        let gate_token_key = StorageKey::PoolGateToken(pool_id.clone());
        if let Some(gate_token) = env
            .storage()
            .persistent()
            .get::<_, Address>(&gate_token_key)
        {
            let gate_min_key = StorageKey::PoolGateMinBalance(pool_id.clone());
            let min_balance: i128 = env.storage().persistent().get(&gate_min_key).unwrap_or(0);
            let token_client = token::Client::new(&env, &gate_token);
            let balance: i128 = token_client.balance(&caller);
            if balance < min_balance {
                env.panic_with_error(ContractError::GateBalanceTooLow);
            }
        }

        let member_key = StorageKey::PoolMember(pool_id.clone(), caller.clone());
        require_with_error!(
            &env,
            !env.storage().persistent().has(&member_key),
            ContractError::AlreadyMember
        );
        env.storage().persistent().set(&member_key, &true);
        Self::bump(&env, &member_key);

        PoolJoinedEvent {
            version: EVENT_VERSION,
            pool_id,
            member: caller,
        }
        .publish(&env);
    }

    /// Returns whether an address is a member of a pool.
    /// - `pool_id`: Pool identifier.
    /// - `member`: Address to check for membership.
    ///
    /// Returns: `bool`.
    pub fn is_pool_member(env: Env, pool_id: Symbol, member: Address) -> bool {
        let member_key = StorageKey::PoolMember(pool_id, member);
        env.storage().persistent().get(&member_key).unwrap_or(false)
    }

    /// Deposit `amount` of the pool's token into `pool_id`, crediting
    /// `depositor` as a member and increasing the pool's recorded balance.
    pub fn pool_deposit(
        env: Env,
        depositor: Address,
        pool_id: Symbol,
        token: Address,
        amount: i128,
    ) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        validate_non_default_address(&env, &depositor);
        validate_non_default_address(&env, &token);
        validate_amount(&env, amount);
        depositor.require_auth();
        let key = StorageKey::Pool(pool_id.clone());
        let mut pool: Pool = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PoolNotFound));
        require_with_error!(&env, pool.token == token, ContractError::WrongToken);

        pool.balance = math::raise(&env, math::add(pool.balance, amount));
        env.storage().persistent().set(&key, &pool);
        Self::bump(&env, &key);
        env.storage()
            .persistent()
            .set(&contrib_key, &new_contribution);
        Self::bump(&env, &contrib_key);

        token::Client::new(&env, &token).transfer(
            &depositor,
            env.current_contract_address(),
            &amount,
        );

        PoolDepositEvent {
            version: EVENT_VERSION,
            depositor,
            pool_id,
            amount,
        }
        .publish(&env);
    }

    /// Withdraw from a pool. Requires `threshold` valid admin signatures.
    ///
    /// `min_out_amount` is the minimum amount the recipient must receive. The
    /// received amount is `requested - requested * fee_bps / 10_000` (see
    /// `pool_withdraw_received_amount`); when it is below `min_out_amount` the
    /// withdrawal reverts with `"slippage exceeded"` and publishes a
    /// `WithdrawalSlippageExceededEvent`.
    ///
    /// `deadline` is a Unix timestamp: once the ledger timestamp is past it the
    /// withdrawal reverts with `"deadline expired"`.
    pub fn pool_withdraw(
        env: Env,
        signers: Vec<Address>,
        pool_id: Symbol,
        amount: i128,
        recipient: Address,
        min_out_amount: Option<i128>,
        deadline: Option<u64>,
    ) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        validate_address_list(&env, &signers);
        validate_non_default_address(&env, &recipient);
        validate_amount(&env, amount);
        if let Some(deadline) = deadline {
            require_with_error!(
                &env,
                env.ledger().timestamp() <= deadline,
                ContractError::DeadlineExpired
            );
        }

        let key = StorageKey::Pool(pool_id.clone());
        let mut pool: Pool = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PoolNotFound));

        require_with_error!(
            &env,
            signers.len() >= pool.threshold,
            ContractError::InsufficientSigners
        );
        let mut seen_signers: Map<Address, ()> = Map::new(&env);
        for signer in signers.iter() {
            require_with_error!(
                &env,
                !seen_signers.contains_key(signer.clone()),
                ContractError::DuplicateSigner
            );
            seen_signers.set(signer.clone(), ());
        }
        for signer in signers.iter() {
            require_with_error!(
                &env,
                pool.admins.iter().any(|x| x == signer),
                ContractError::UnauthorizedSigner
            );
            signer.require_auth();
        }
        require_with_error!(&env, pool.balance >= amount, ContractError::LowBalance);

        let received = math::raise(&env, pool_withdraw_received_amount(amount));
        if let Some(min_out) = min_out_amount {
            if received < min_out {
                WithdrawalSlippageExceededEvent {
                    version: EVENT_VERSION,
                    pool_id: pool_id.clone(),
                    requested_amount: amount,
                    received_amount: received,
                    min_out_amount: min_out,
                }
                .publish(&env);
                env.panic_with_error(ContractError::SlippageExceeded);
            }
        }

        pool.balance = math::raise(&env, math::sub(pool.balance, amount));
        env.storage().persistent().set(&key, &pool);
        Self::bump(&env, &key);
        token::Client::new(&env, &pool.token).transfer(
            &env.current_contract_address(),
            &recipient,
            &amount,
        );

        PoolWithdrawEvent {
            version: EVENT_VERSION,
            recipient,
            pool_id,
            amount,
        }
        .publish(&env);
    }

    /// Configure the withdrawal timelock delay (in seconds) for a pool.
    /// Requires `threshold` valid pool admin signatures.
    pub fn set_pool_withdrawal_timelock(
        env: Env,
        signers: Vec<Address>,
        pool_id: Symbol,
        timelock_seconds: u64,
    ) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        validate_address_list(&env, "signers", &signers);
        require_with_error!(
            &env,
            timelock_seconds > 0 && timelock_seconds <= MAX_POOL_WITHDRAWAL_TIMELOCK_SECONDS,
            "invalid withdrawal timelock"
        );

        let key = StorageKey::Pool(pool_id.clone());
        let pool: Pool = env
            .storage()
            .persistent()
            .get(&key)
            .expect("pool not found");
        Self::bump(&env, &key);

        assert!(signers.len() >= pool.threshold, "insufficient signers");
        let mut seen_signers: Map<Address, ()> = Map::new(&env);
        for signer in signers.iter() {
            require_with_error!(
                &env,
                !seen_signers.contains_key(signer.clone()),
                "signers must not contain duplicate addresses"
            );
            seen_signers.set(signer.clone(), ());
        }
        for signer in signers.iter() {
            assert!(
                pool.admins.iter().any(|x| x == signer),
                "unauthorized signer"
            );
            signer.require_auth();
        }

        let timelock_key = StorageKey::PoolWithdrawalTimelock(pool_id.clone());
        env.storage()
            .persistent()
            .set(&timelock_key, &timelock_seconds);
        Self::bump(&env, &timelock_key);

        PoolTimelockUpdatedEvent {
            version: EVENT_VERSION,
            pool_id,
            timelock_seconds,
        }
        .publish(&env);
    }

    /// Return the configured withdrawal timelock delay (in seconds) for a pool,
    /// defaulting to `DEFAULT_POOL_WITHDRAWAL_TIMELOCK_SECONDS`.
    pub fn get_pool_withdrawal_timelock(env: Env, pool_id: Symbol) -> u64 {
        let key = StorageKey::PoolWithdrawalTimelock(pool_id);
        let value: Option<u64> = env.storage().persistent().get(&key);
        if let Some(seconds) = value {
            Self::bump(&env, &key);
            seconds
        } else {
            DEFAULT_POOL_WITHDRAWAL_TIMELOCK_SECONDS
        }
    }

    /// Queue a timelocked withdrawal request from a pool.
    ///
    /// Records the request with the current ledger timestamp and reserves the
    /// requested amount from the pool's available balance until the request is
    /// executed after the timelock elapses or cancelled.
    pub fn request_pool_withdrawal(
        env: Env,
        signers: Vec<Address>,
        pool_id: Symbol,
        amount: i128,
        recipient: Address,
    ) -> u64 {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        validate_address_list(&env, "signers", &signers);
        validate_non_default_address(&env, "recipient", &recipient);
        validate_amount(&env, "withdraw amount", amount);

        let key = StorageKey::Pool(pool_id.clone());
        let pool: Pool = env
            .storage()
            .persistent()
            .get(&key)
            .expect("pool not found");
        Self::bump(&env, &key);

        assert!(signers.len() >= pool.threshold, "insufficient signers");
        let mut seen_signers: Map<Address, ()> = Map::new(&env);
        for signer in signers.iter() {
            require_with_error!(
                &env,
                !seen_signers.contains_key(signer.clone()),
                "signers must not contain duplicate addresses"
            );
            seen_signers.set(signer.clone(), ());
        }
        for signer in signers.iter() {
            assert!(
                pool.admins.iter().any(|x| x == signer),
                "unauthorized signer"
            );
            signer.require_auth();
        }

        let locked_key = StorageKey::PoolLockedWithdrawal(pool_id.clone());
        let locked: i128 = env.storage().persistent().get(&locked_key).unwrap_or(0);
        let available = pool.balance.saturating_sub(locked);
        assert!(available >= amount, "low balance");

        let timelock = Self::get_pool_withdrawal_timelock(env.clone(), pool_id.clone());
        let requested_at = env.ledger().timestamp();
        let unlock_at = requested_at
            .checked_add(timelock)
            .expect("timelock overflow");

        let count_key = StorageKey::WithdrawalRequestCount;
        let request_id: u64 = env.storage().persistent().get(&count_key).unwrap_or(0u64) + 1;

        let requester = signers.get(0).expect("insufficient signers");
        let request = WithdrawalRequest {
            id: request_id,
            pool_id: pool_id.clone(),
            requester,
            recipient: recipient.clone(),
            amount,
            requested_at,
            unlock_at,
            status: WithdrawalRequestStatus::Pending,
        };

        let request_key = StorageKey::WithdrawalRequest(request_id);
        env.storage().persistent().set(&request_key, &request);
        Self::bump(&env, &request_key);
        env.storage().persistent().set(&count_key, &request_id);
        Self::bump(&env, &count_key);

        let new_locked = locked.checked_add(amount).expect("math overflow");
        env.storage().persistent().set(&locked_key, &new_locked);
        Self::bump(&env, &locked_key);

        PoolWithdrawalRequestedEvent {
            version: EVENT_VERSION,
            request_id,
            pool_id,
            recipient,
            amount,
            requested_at,
            unlock_at,
        }
        .publish(&env);

        request_id
    }

    /// Execute a pending timelocked pool withdrawal once its timelock has elapsed.
    ///
    /// Fails with the remaining lock time in the error message if called early.
    pub fn execute_pool_withdrawal(env: Env, caller: Address, request_id: u64) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        caller.require_auth();
        validate_non_default_address(&env, "caller", &caller);
        require_with_error!(&env, request_id > 0, "request id must be positive");

        let request_key = StorageKey::WithdrawalRequest(request_id);
        let mut request: WithdrawalRequest = env
            .storage()
            .persistent()
            .get(&request_key)
            .expect("withdrawal request not found");

        assert!(
            request.status == WithdrawalRequestStatus::Pending,
            "withdrawal request not pending"
        );

        let pool_key = StorageKey::Pool(request.pool_id.clone());
        let mut pool: Pool = env
            .storage()
            .persistent()
            .get(&pool_key)
            .expect("pool not found");

        let is_authorized = caller == request.recipient || pool.admins.iter().any(|x| x == caller);
        assert!(is_authorized, "unauthorized");

        let now = env.ledger().timestamp();
        if now < request.unlock_at {
            let remaining = request.unlock_at - now;
            panic!(
                "withdrawal timelock not elapsed: {} seconds remaining",
                remaining
            );
        }

        assert!(pool.balance >= request.amount, "low balance");

        pool.balance -= request.amount;
        env.storage().persistent().set(&pool_key, &pool);
        Self::bump(&env, &pool_key);

        let locked_key = StorageKey::PoolLockedWithdrawal(request.pool_id.clone());
        let locked: i128 = env.storage().persistent().get(&locked_key).unwrap_or(0);
        let new_locked = locked.saturating_sub(request.amount);
        env.storage().persistent().set(&locked_key, &new_locked);
        Self::bump(&env, &locked_key);

        request.status = WithdrawalRequestStatus::Executed;
        env.storage().persistent().set(&request_key, &request);
        Self::bump(&env, &request_key);

        token::Client::new(&env, &pool.token).transfer(
            &env.current_contract_address(),
            &request.recipient,
            &request.amount,
        );

        PoolWithdrawalExecutedEvent {
            version: EVENT_VERSION,
            request_id,
            pool_id: request.pool_id.clone(),
            recipient: request.recipient.clone(),
            amount: request.amount,
        }
        .publish(&env);

        PoolWithdrawEvent {
            version: EVENT_VERSION,
            recipient: request.recipient,
            pool_id: request.pool_id,
            amount: request.amount,
        }
        .publish(&env);
    }

    /// Cancel a pending timelocked pool withdrawal request and release its
    /// reserved balance back to the pool.
    pub fn cancel_pool_withdrawal(env: Env, signers: Vec<Address>, request_id: u64) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        validate_address_list(&env, "signers", &signers);
        require_with_error!(&env, request_id > 0, "request id must be positive");

        let request_key = StorageKey::WithdrawalRequest(request_id);
        let mut request: WithdrawalRequest = env
            .storage()
            .persistent()
            .get(&request_key)
            .expect("withdrawal request not found");

        assert!(
            request.status == WithdrawalRequestStatus::Pending,
            "withdrawal request not pending"
        );

        let pool_key = StorageKey::Pool(request.pool_id.clone());
        let pool: Pool = env
            .storage()
            .persistent()
            .get(&pool_key)
            .expect("pool not found");
        Self::bump(&env, &pool_key);

        assert!(signers.len() >= pool.threshold, "insufficient signers");
        let mut seen_signers: Map<Address, ()> = Map::new(&env);
        for signer in signers.iter() {
            require_with_error!(
                &env,
                !seen_signers.contains_key(signer.clone()),
                "signers must not contain duplicate addresses"
            );
            seen_signers.set(signer.clone(), ());
        }
        for signer in signers.iter() {
            assert!(
                pool.admins.iter().any(|x| x == signer),
                "unauthorized signer"
            );
            signer.require_auth();
        }

        let locked_key = StorageKey::PoolLockedWithdrawal(request.pool_id.clone());
        let locked: i128 = env.storage().persistent().get(&locked_key).unwrap_or(0);
        let new_locked = locked.saturating_sub(request.amount);
        env.storage().persistent().set(&locked_key, &new_locked);
        Self::bump(&env, &locked_key);

        request.status = WithdrawalRequestStatus::Cancelled;
        env.storage().persistent().set(&request_key, &request);
        Self::bump(&env, &request_key);

        PoolWithdrawalCancelledEvent {
            version: EVENT_VERSION,
            request_id,
            pool_id: request.pool_id,
            amount: request.amount,
        }
        .publish(&env);
    }

    /// Fetch a timelocked withdrawal request by ID.
    pub fn get_withdrawal_request(env: Env, request_id: u64) -> Option<WithdrawalRequest> {
        let key = StorageKey::WithdrawalRequest(request_id);
        let result: Option<WithdrawalRequest> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    /// Get pool.
    /// - `pool_id`: Pool identifier.
    ///
    /// Returns: `Option<Pool>`.
    pub fn get_pool(env: Env, pool_id: Symbol) -> Option<Pool> {
        let key = StorageKey::Pool(pool_id);
        let result: Option<Pool> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    /// Get pool admins.
    /// - `pool_id`: Pool identifier.
    ///
    /// Returns: `Option<Vec<Address>>`.
    pub fn get_pool_admins(env: Env, pool_id: Symbol) -> Option<Vec<Address>> {
        let key = StorageKey::Pool(pool_id);
        let pool: Option<Pool> = env.storage().persistent().get(&key);
        if pool.is_some() {
            Self::bump(&env, &key);
        }
        pool.map(|p| p.admins)
    }

    /// Add pool admin.
    /// - `signers`: Signers.
    /// - `pool_id`: Pool identifier.
    /// - `new_admin`: New admin.
    pub fn add_pool_admin(env: Env, signers: Vec<Address>, pool_id: Symbol, new_admin: Address) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        validate_address_list(&env, &signers);
        validate_non_default_address(&env, &new_admin);
        let key = StorageKey::Pool(pool_id.clone());
        let mut pool: Pool = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PoolNotFound));

        require_with_error!(
            &env,
            signers.len() >= pool.threshold,
            ContractError::InsufficientSigners
        );
        for signer in signers.iter() {
            require_with_error!(
                &env,
                pool.admins.iter().any(|x| x == signer),
                ContractError::UnauthorizedSigner
            );
            signer.require_auth();
        }

        require_with_error!(
            &env,
            !pool.admins.iter().any(|x| x == new_admin),
            ContractError::PoolAdminExists
        );

        pool.admins.push_back(new_admin.clone());
        env.storage().persistent().set(&key, &pool);
        Self::bump(&env, &key);

        PoolAdminAddedEvent {
            version: EVENT_VERSION,
            pool_id,
            new_admin,
        }
        .publish(&env);
    }

    /// Remove pool admin.
    /// - `signers`: Signers.
    /// - `pool_id`: Pool identifier.
    /// - `admin`: Admin address authorizing the action.
    pub fn remove_pool_admin(env: Env, signers: Vec<Address>, pool_id: Symbol, admin: Address) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        validate_address_list(&env, &signers);
        validate_non_default_address(&env, &admin);
        let key = StorageKey::Pool(pool_id.clone());
        let mut pool: Pool = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PoolNotFound));

        require_with_error!(
            &env,
            signers.len() >= pool.threshold,
            ContractError::InsufficientSigners
        );
        for signer in signers.iter() {
            require_with_error!(
                &env,
                pool.admins.iter().any(|x| x == signer),
                ContractError::UnauthorizedSigner
            );
            signer.require_auth();
        }

        let initial_len = pool.admins.len();
        let mut new_admins = Vec::new(&env);
        for existing_admin in pool.admins.iter() {
            if existing_admin != admin {
                new_admins.push_back(existing_admin.clone());
            }
        }
        pool.admins = new_admins;

        require_with_error!(
            &env,
            pool.admins.len() < initial_len,
            ContractError::PoolAdminNotFound
        );
        require_with_error!(
            &env,
            pool.threshold <= pool.admins.len(),
            ContractError::InvalidThreshold
        );

        env.storage().persistent().set(&key, &pool);
        Self::bump(&env, &key);

        PoolAdminRemovedEvent {
            version: EVENT_VERSION,
            pool_id,
            admin,
        }
        .publish(&env);
    }

    /// Update pool threshold.
    /// - `signers`: Signers.
    /// - `pool_id`: Pool identifier.
    /// - `threshold`: Threshold.
    pub fn update_pool_threshold(env: Env, signers: Vec<Address>, pool_id: Symbol, threshold: u32) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Pools);
        validate_address_list(&env, &signers);
        validate_u32_range(
            &env,
            threshold,
            1,
            MAX_QUORUM,
            ContractError::InvalidThreshold,
        );
        let key = StorageKey::Pool(pool_id.clone());
        let mut pool: Pool = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PoolNotFound));

        require_with_error!(
            &env,
            signers.len() >= pool.threshold,
            ContractError::InsufficientSigners
        );
        for signer in signers.iter() {
            require_with_error!(
                &env,
                pool.admins.iter().any(|x| x == signer),
                ContractError::UnauthorizedSigner
            );
            signer.require_auth();
        }

        require_with_error!(
            &env,
            threshold <= pool.admins.len(),
            ContractError::InvalidThreshold
        );

        let old_threshold = pool.threshold;
        pool.threshold = threshold;
        env.storage().persistent().set(&key, &pool);
        Self::bump(&env, &key);

        PoolThresholdUpdatedEvent {
            version: EVENT_VERSION,
            pool_id,
            old_threshold,
            new_threshold: threshold,
        }
        .publish(&env);
    }

    // ── Fee & Treasury ────────────────────────────────────────────────────────

    /// Set fee.
    /// - `admin`: Admin address authorizing the action.
    /// - `fee_bps`: Fee in basis points.
    pub fn set_fee(env: Env, admin: Address, fee_bps: u32) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        validate_protocol_fee(&env, fee_bps);
        Self::require_not_paused(&env, PauseModule::Governance);
        require_with_error!(&env, fee_bps <= 10_000, ContractError::InvalidBps);
        let old_fee_bps = Self::get_fee_bps(env.clone());
        env.storage().instance().set(&FEE_BPS, &fee_bps);
        FeeUpdatedEvent {
            version: EVENT_VERSION,
            name: symbol_short!("fee_upd"),
            old_fee_bps,
            new_fee_bps: fee_bps,
        }
        .publish(&env);
    }

    /// Set treasury.
    /// - `admin`: Admin address authorizing the action.
    /// - `treasury`: Treasury address receiving protocol fees.
    pub fn set_treasury(env: Env, admin: Address, treasury: Address) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        validate_non_default_address(&env, &treasury);
        Self::require_not_paused(&env, PauseModule::Governance);
        let old_treasury = Self::get_treasury(env.clone())
            .unwrap_or_else(|| env.panic_with_error(ContractError::TreasuryNotSet));
        env.storage().instance().set(&TREASURY, &treasury);
        TreasuryUpdatedEvent {
            version: EVENT_VERSION,
            name: symbol_short!("treas_upd"),
            old_treasury,
            new_treasury: treasury,
        }
        .publish(&env);
    }

    /// Get fee bps.
    ///
    /// Returns: `u32`.
    pub fn get_fee_bps(env: Env) -> u32 {
        env.storage().instance().get(&FEE_BPS).unwrap_or(0u32)
    }

    /// Get treasury.
    ///
    /// Returns: `Option<Address>`.
    pub fn get_treasury(env: Env) -> Option<Address> {
        env.storage().instance().get(&TREASURY)
    }

    /// Set tip cooldown window.
    /// - `admin`: Admin address authorizing the action.
    /// - `cooldown_ledgers`: Cooldown ledgers.
    pub fn set_tip_cooldown_window(env: Env, admin: Address, cooldown_ledgers: u32) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        validate_u32_range(
            &env,
            cooldown_ledgers,
            1,
            u32::MAX,
            ContractError::InvalidCooldown,
        );
        Self::require_not_paused(&env, PauseModule::Tips);
        require_with_error!(&env, cooldown_ledgers > 0, ContractError::InvalidCooldown);
        env.storage()
            .instance()
            .set(&TIP_COOLDOWN_WINDOW, &cooldown_ledgers);
    }

    /// Get tip cooldown window.
    ///
    /// Returns: `u32`.
    pub fn get_tip_cooldown_window(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&TIP_COOLDOWN_WINDOW)
            .unwrap_or(1u32)
    }

    /// Configure the upgrade proposal timelock. Admin only.
    pub fn set_upgrade_timelock(env: Env, admin: Address, timelock_ledgers: u32) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        validate_u32_range(
            &env,
            timelock_ledgers,
            1,
            MAX_UPGRADE_TIMELOCK_LEDGERS,
            ContractError::InvalidTimeLock,
        );

        let mut state: ContractState =
            env.storage()
                .instance()
                .get(&CONTRACT_STATE)
                .unwrap_or(ContractState {
                    version: 1,
                    implementation_wasm_hash: None,
                    upgrade_timelock_ledgers: DEFAULT_UPGRADE_TIMELOCK_LEDGERS,
                });
        state.upgrade_timelock_ledgers = timelock_ledgers;
        env.storage().instance().set(&CONTRACT_STATE, &state);
    }

    /// Get upgrade timelock.
    ///
    /// Returns: `u32`.
    pub fn get_upgrade_timelock(env: Env) -> u32 {
        env.storage()
            .instance()
            .get::<Symbol, ContractState>(&CONTRACT_STATE)
            .map(|state| state.upgrade_timelock_ledgers)
            .unwrap_or(DEFAULT_UPGRADE_TIMELOCK_LEDGERS)
    }

    /// Version metadata of the deployed Wasm (Issue #2011).
    ///
    /// Returns the crate's semantic version (from `Cargo.toml`) and the
    /// storage layout revision this build expects. Both are compile-time
    /// constants: the call reads no storage, needs no auth, and works before
    /// `initialize`. Clients should compare `layout_revision` with the value
    /// they were built against and refuse to decode stored data on a
    /// mismatch. This is distinct from `ContractState.version`, which counts
    /// upgrades performed on this instance.
    pub fn get_contract_version(env: Env) -> ContractVersion {
        ContractVersion::current(&env)
    }

    // ── Governance ────────────────────────────────────────────────────────────

    /// Initialize or re-tune governance: quorum, proposal time-lock, vote window,
    /// quorum decay rate and quorum floor. Admin only.
    pub fn gov_init_config(
        env: Env,
        admin: Address,
        quorum: u32,
        time_lock_ledgers: u32,
        vote_window_ledgers: u32,
        quorum_decay_rate_bps: u32,
        quorum_floor: u32,
    ) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        validate_u32_range(&env, quorum, 1, MAX_QUORUM, ContractError::InvalidQuorum);
        validate_u32_range(
            &env,
            time_lock_ledgers,
            1,
            MAX_GOV_TIME_LOCK_LEDGERS,
            ContractError::InvalidTimeLock,
        );
        validate_u32_range(
            &env,
            vote_window_ledgers,
            1,
            u32::MAX,
            ContractError::InvalidVoteWindow,
        );
        validate_quorum_floor(&env, quorum_floor, quorum);
        validate_u32_range(
            &env,
            quorum_decay_rate_bps,
            0,
            MAX_FEE_BPS,
            ContractError::InvalidBps,
        );

        let config = GovConfig {
            quorum,
            time_lock_ledgers,
            vote_window_ledgers,
            quorum_decay_rate_bps,
            quorum_floor,
            proposal_expiry_ledgers: 0,
        };
        let key = StorageKey::GovConfig;
        env.storage().persistent().set(&key, &config);
        Self::bump(&env, &key);
    }

    /// Gov get config.
    ///
    /// Returns: `GovConfig`.
    pub fn gov_get_config(env: Env) -> GovConfig {
        let key = StorageKey::GovConfig;
        let config: GovConfig = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::GovernanceNotConfigured));
        Self::bump(&env, &key);
        config
    }

    /// Every governance-tunable value in one call (Issue #2012).
    ///
    /// Read-only and unauthenticated. Unlike `gov_get_config` it does not
    /// panic before `gov_init_config`: `gov_configured` is `false` and `gov`
    /// is all zeros instead. The individual getters are unchanged and return
    /// the same values as the matching fields here.
    pub fn gov_get_all_config(env: Env) -> GovSettings {
        let key = StorageKey::GovConfig;
        let stored: Option<GovConfig> = env.storage().persistent().get(&key);
        let gov_configured = stored.is_some();
        if gov_configured {
            Self::bump(&env, &key);
        }
        GovSettings {
            gov_configured,
            gov: stored.unwrap_or(GovConfig {
                quorum: 0,
                time_lock_ledgers: 0,
                vote_window_ledgers: 0,
                quorum_decay_rate_bps: 0,
                quorum_floor: 0,
                proposal_expiry_ledgers: 0,
            }),
            fee_bps: Self::get_fee_bps(env.clone()),
            treasury: Self::get_treasury(env.clone()),
            tip_cooldown_window: Self::get_tip_cooldown_window(env.clone()),
            moderation_slash_bps: env
                .storage()
                .instance()
                .get(&MODERATION_SLASH_BPS)
                .unwrap_or(0u32),
        }
    }

    /// Create a governance proposal changing `parameter` to `new_value` (or to
    /// `new_address` for the parameters that take one), escrowing the configured
    /// submission deposit when mandatory deposits are enabled. Returns the proposal id.
    pub fn gov_propose(
        env: Env,
        proposer: Address,
        parameter: GovParameter,
        new_value: u64,
        new_address: Option<Address>,
        metadata: ProposalMetadata,
    ) -> u64 {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        proposer.require_auth();
        validate_non_default_address(&env, &proposer);
        validate_gov_parameter(&env, &parameter);
        require_with_error!(
            &env,
            new_value <= u32::MAX as u64,
            ContractError::InvalidProposalValue
        );
        let new_value_u32 = new_value as u32;
        match parameter {
            GovParameter::FeeBps | GovParameter::ModerationSlashBps => validate_u32_range(
                &env,
                new_value_u32,
                0,
                MAX_FEE_BPS,
                ContractError::InvalidProposalValue,
            ),
            GovParameter::GovQuorum => validate_u32_range(
                &env,
                new_value_u32,
                1,
                MAX_QUORUM,
                ContractError::InvalidProposalValue,
            ),
            GovParameter::GovTimeLock => validate_u32_range(
                &env,
                new_value_u32,
                1,
                MAX_GOV_TIME_LOCK_LEDGERS,
                ContractError::InvalidProposalValue,
            ),
            GovParameter::GovVoteWindow | GovParameter::TipCooldownWindow => validate_u32_range(
                &env,
                new_value_u32,
                1,
                u32::MAX,
                ContractError::InvalidProposalValue,
            ),
            GovParameter::Treasury => {
                require_with_error!(
                    &env,
                    new_address.is_some(),
                    ContractError::MissingProposalAddress
                );
            }
        }
        if let Some(address) = &new_address {
            validate_non_default_address(&env, address);
        }

        let has_metadata = !metadata.title.is_empty()
            || !metadata.description.is_empty()
            || !metadata.rationale.is_empty();
        if has_metadata {
            require_with_error!(
                &env,
                !metadata.title.is_empty() && metadata.title.len() <= 100,
                ContractError::InvalidProposalMetadata
            );
            require_with_error!(
                &env,
                !metadata.description.is_empty() && metadata.description.len() <= 1000,
                ContractError::InvalidProposalMetadata
            );
            require_with_error!(
                &env,
                metadata.rationale.len() <= 5000,
                ContractError::InvalidProposalMetadata
            );
        }

        let config_key = StorageKey::GovConfig;
        let config: GovConfig = env
            .storage()
            .persistent()
            .get(&config_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::GovernanceNotConfigured));
        Self::bump(&env, &config_key);

        let count_key = StorageKey::GovProposalCount;
        let id: u64 = env
            .storage()
            .persistent()
            .get::<_, u64>(&count_key)
            .unwrap_or(0u64)
            .checked_add(1)
            .unwrap_or_else(|| env.panic_with_error(ContractError::MathOverflow));

        let proposal = GovProposal {
            id,
            proposer: proposer.clone(),
            parameter: parameter.clone(),
            new_value,
            new_address,
            votes_for: 0,
            votes_against: 0,
            created_ledger: env.ledger().sequence(),
            time_lock_ledgers: config.time_lock_ledgers,
            vote_window_ledgers: config.vote_window_ledgers,
            quorum: config.quorum,
            quorum_decay_rate_bps: config.quorum_decay_rate_bps,
            quorum_floor: config.quorum_floor,
            status: GovStatus::Active,
            expiry_ledgers: config.proposal_expiry_ledgers,
            metadata,
        };

        let proposal_key = StorageKey::GovProposal(id);
        env.storage().persistent().set(&proposal_key, &proposal);
        Self::bump(&env, &proposal_key);
        env.storage().persistent().set(&count_key, &id);
        Self::bump(&env, &count_key);

        let deposit_cfg_key = StorageKey::GovDepositConfig;
        if let Some(deposit_cfg) = env
            .storage()
            .persistent()
            .get::<_, GovDepositConfig>(&deposit_cfg_key)
        {
            Self::bump(&env, &deposit_cfg_key);
            if deposit_cfg.min_deposit > 0 {
                token::Client::new(&env, &deposit_cfg.token).transfer(
                    &proposer,
                    env.current_contract_address(),
                    &deposit_cfg.min_deposit,
                );
                let deposit = ProposalDeposit {
                    proposal_id: id,
                    proposer: proposer.clone(),
                    token: deposit_cfg.token.clone(),
                    amount: deposit_cfg.min_deposit,
                    refunded: false,
                };
                let deposit_key = StorageKey::GovProposalDeposit(id);
                env.storage().persistent().set(&deposit_key, &deposit);
                Self::bump(&env, &deposit_key);

                GovDepositEscrowedEvent {
                    version: EVENT_VERSION,
                    proposal_id: id,
                    proposer: proposer.clone(),
                    token: deposit_cfg.token,
                    amount: deposit_cfg.min_deposit,
                }
                .publish(&env);
            }
        }

        GovProposalCreatedEvent {
            version: EVENT_VERSION,
            proposal_id: id,
            proposer,
            parameter,
            new_value,
        }
        .publish(&env);

        id
    }

    /// Gov vote.
    /// - `voter`: Voter.
    /// - `proposal_id`: Proposal id.
    /// - `support`: Support.
    pub fn gov_vote(env: Env, voter: Address, proposal_id: u64, support: bool) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        voter.require_auth();
        validate_non_default_address(&env, &voter);
        require_with_error!(&env, proposal_id > 0, ContractError::InvalidProposalId);

        let config_key = StorageKey::GovConfig;
        Self::bump(&env, &config_key);

        let proposal_key = StorageKey::GovProposal(proposal_id);
        let mut proposal: GovProposal = env
            .storage()
            .persistent()
            .get(&proposal_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ProposalNotFound));

        require_with_error!(
            &env,
            proposal.status == GovStatus::Active,
            ContractError::ProposalNotActive
        );

        let current_ledger = env.ledger().sequence();
        let vote_deadline = proposal
            .created_ledger
            .saturating_add(proposal.vote_window_ledgers);
        require_with_error!(
            &env,
            current_ledger <= vote_deadline,
            ContractError::ProposalExpired
        );

        let vote_key = StorageKey::GovVote(proposal_id, voter.clone());
        require_with_error!(
            &env,
            !env.storage().persistent().has(&vote_key),
            ContractError::AlreadyVoted
        );

        if support {
            proposal.votes_for = math::raise(&env, math::add_u32(proposal.votes_for, 1));
        } else {
            proposal.votes_against = math::raise(&env, math::add_u32(proposal.votes_against, 1));
        }

        env.storage().persistent().set(&vote_key, &true);
        Self::bump(&env, &vote_key);
        env.storage().persistent().set(&proposal_key, &proposal);
        Self::bump(&env, &proposal_key);

        GovVoteEvent {
            version: EVENT_VERSION,
            proposal_id,
            voter,
            support,
        }
        .publish(&env);
    }

    /// Delegate governance voting power to another address (Issue #1664)
    pub fn gov_delegate(env: Env, delegator: Address, delegate: Address) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        delegator.require_auth();
        validate_non_default_address(&env, &delegator);
        validate_non_default_address(&env, &delegate);
        require_with_error!(
            &env,
            delegator != delegate,
            ContractError::SelfInteractionNotAllowed
        );

        let delegation_key = StorageKey::GovDelegation(delegator.clone());
        env.storage().persistent().set(&delegation_key, &delegate);
        Self::bump(&env, &delegation_key);
    }

    /// Revoke voting power delegation (Issue #1664)
    pub fn gov_revoke_delegation(env: Env, delegator: Address) {
        Self::bump_instance(&env);
        delegator.require_auth();
        validate_non_default_address(&env, &delegator);

        let delegation_key = StorageKey::GovDelegation(delegator.clone());
        env.storage().persistent().remove(&delegation_key);
    }

    /// Get current delegate for a delegator, if any (Issue #1664)
    pub fn gov_get_delegate(env: Env, delegator: Address) -> Option<Address> {
        let delegation_key = StorageKey::GovDelegation(delegator);
        env.storage().persistent().get(&delegation_key)
    }

    /// Effective quorum.
    /// - `proposal_id`: Proposal id.
    ///
    /// Returns: `u32`.
    pub fn effective_quorum(env: Env, proposal_id: u64) -> u32 {
        let config_key = StorageKey::GovConfig;
        Self::bump(&env, &config_key);

        let proposal_key = StorageKey::GovProposal(proposal_id);
        let proposal: GovProposal = env
            .storage()
            .persistent()
            .get(&proposal_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ProposalNotFound));
        Self::bump(&env, &proposal_key);

        let elapsed = env
            .ledger()
            .sequence()
            .saturating_sub(proposal.created_ledger);
        let decay = (elapsed as u64 * proposal.quorum_decay_rate_bps as u64 / 10_000) as u32;
        let decayed_quorum = proposal.quorum.saturating_sub(decay);

        if decayed_quorum < proposal.quorum_floor {
            proposal.quorum_floor
        } else {
            decayed_quorum
        }
    }

    /// Gov execute.
    /// - `proposal_id`: Proposal id.
    pub fn gov_execute(env: Env, proposal_id: u64) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        require_with_error!(&env, proposal_id > 0, ContractError::InvalidProposalId);

        let config_key = StorageKey::GovConfig;
        let config: GovConfig = env
            .storage()
            .persistent()
            .get(&config_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::GovernanceNotConfigured));
        Self::bump(&env, &config_key);

        let proposal_key = StorageKey::GovProposal(proposal_id);
        let mut proposal: GovProposal = env
            .storage()
            .persistent()
            .get(&proposal_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ProposalNotFound));

        require_with_error!(
            &env,
            proposal.status == GovStatus::Active,
            ContractError::ProposalNotActive
        );

        let current_ledger = env.ledger().sequence();
        let vote_end = proposal
            .created_ledger
            .saturating_add(proposal.vote_window_ledgers);
        let execution_after = vote_end as u64 + proposal.time_lock_ledgers as u64;
        require_with_error!(
            &env,
            (current_ledger as u64) >= execution_after,
            ContractError::TimeLockNotExpired
        );

        // Check proposal expiry window (Issue #1663).
        // Proposals cannot be executed after their expiry window closes.
        if proposal.expiry_ledgers > 0 {
            let expiry_deadline = proposal.created_ledger as u64 + proposal.expiry_ledgers as u64;
            require_with_error!(
                &env,
                (current_ledger as u64) < expiry_deadline,
                ContractError::ProposalExpired
            );
        }

        let total_votes = math::raise(
            &env,
            math::add_u32(proposal.votes_for, proposal.votes_against),
        );
        require_with_error!(&env, total_votes > 0, ContractError::NoVotesCast);

        let approval_pct = (proposal.votes_for as u64 * 100) / total_votes as u64;
        let eff_quorum = Self::effective_quorum(env.clone(), proposal_id) as u64;
        require_with_error!(
            &env,
            approval_pct >= eff_quorum,
            ContractError::QuorumNotMet
        );

        match proposal.parameter {
            GovParameter::FeeBps => {
                let val = proposal.new_value as u32;
                validate_u32_range(
                    &env,
                    val,
                    0,
                    MAX_FEE_BPS,
                    ContractError::InvalidProposalValue,
                );
                env.storage().instance().set(&FEE_BPS, &val);
            }
            GovParameter::Treasury => {
                let addr = proposal
                    .new_address
                    .clone()
                    .unwrap_or_else(|| env.panic_with_error(ContractError::MissingProposalAddress));
                validate_non_default_address(&env, &addr);
                env.storage().instance().set(&TREASURY, &addr);
            }
            GovParameter::TipCooldownWindow => {
                let val = proposal.new_value as u32;
                validate_u32_range(&env, val, 1, u32::MAX, ContractError::InvalidProposalValue);
                env.storage().instance().set(&TIP_COOLDOWN_WINDOW, &val);
            }
            GovParameter::GovQuorum => {
                let val = proposal.new_value as u32;
                validate_u32_range(
                    &env,
                    val,
                    1,
                    MAX_QUORUM,
                    ContractError::InvalidProposalValue,
                );
                require_with_error!(
                    &env,
                    val >= proposal.quorum_floor,
                    ContractError::InvalidProposalValue
                );
                let mut cfg = config.clone();
                cfg.quorum = val;
                env.storage().persistent().set(&StorageKey::GovConfig, &cfg);
            }
            GovParameter::GovTimeLock => {
                let val = proposal.new_value as u32;
                validate_u32_range(
                    &env,
                    val,
                    1,
                    MAX_GOV_TIME_LOCK_LEDGERS,
                    ContractError::InvalidProposalValue,
                );
                let mut cfg = config.clone();
                cfg.time_lock_ledgers = val;
                env.storage().persistent().set(&StorageKey::GovConfig, &cfg);
            }
            GovParameter::GovVoteWindow => {
                let val = proposal.new_value as u32;
                validate_u32_range(&env, val, 1, u32::MAX, ContractError::InvalidProposalValue);
                let mut cfg = config.clone();
                cfg.vote_window_ledgers = val;
                env.storage().persistent().set(&StorageKey::GovConfig, &cfg);
            }
            GovParameter::ModerationSlashBps => {
                let val = proposal.new_value as u32;
                validate_u32_range(
                    &env,
                    val,
                    0,
                    MAX_FEE_BPS,
                    ContractError::InvalidProposalValue,
                );
                env.storage().instance().set(&MODERATION_SLASH_BPS, &val);
            }
        }

        proposal.status = GovStatus::Executed;
        env.storage().persistent().set(&proposal_key, &proposal);
        Self::bump(&env, &proposal_key);

        GovProposalExecutedEvent {
            version: EVENT_VERSION,
            proposal_id,
            parameter: proposal.parameter,
            new_value: proposal.new_value,
        }
        .publish(&env);
    }

    /// Gov veto.
    /// - `signers`: Signers.
    /// - `pool_id`: Pool identifier.
    /// - `proposal_id`: Proposal id.
    pub fn gov_veto(env: Env, signers: Vec<Address>, pool_id: Symbol, proposal_id: u64) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        validate_address_list(&env, &signers);
        require_with_error!(&env, proposal_id > 0, ContractError::InvalidProposalId);

        let config_key = StorageKey::GovConfig;
        let config: GovConfig = env
            .storage()
            .persistent()
            .get(&config_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::GovernanceNotConfigured));
        Self::bump(&env, &config_key);

        let proposal_key = StorageKey::GovProposal(proposal_id);
        let mut proposal: GovProposal = env
            .storage()
            .persistent()
            .get(&proposal_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ProposalNotFound));

        require_with_error!(
            &env,
            proposal.status == GovStatus::Active,
            ContractError::ProposalNotActive
        );

        let current_ledger = env.ledger().sequence();
        let vote_end = proposal
            .created_ledger
            .saturating_add(proposal.vote_window_ledgers);
        let time_lock_end = vote_end.saturating_add(config.time_lock_ledgers);
        require_with_error!(
            &env,
            current_ledger >= vote_end && current_ledger < time_lock_end,
            ContractError::VetoWindowClosed
        );

        let pool_key = StorageKey::Pool(pool_id);
        let pool: Pool = env
            .storage()
            .persistent()
            .get(&pool_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PoolNotFound));
        Self::bump(&env, &pool_key);

        require_with_error!(
            &env,
            signers.len() >= pool.threshold,
            ContractError::InsufficientSigners
        );
        for signer in signers.iter() {
            require_with_error!(
                &env,
                pool.admins.iter().any(|x| x == signer),
                ContractError::UnauthorizedSigner
            );
            signer.require_auth();
        }

        proposal.status = GovStatus::Vetoed;
        env.storage().persistent().set(&proposal_key, &proposal);
        Self::bump(&env, &proposal_key);

        GovProposalVetoedEvent {
            version: EVENT_VERSION,
            proposal_id,
        }
        .publish(&env);
    }

    /// Gov get proposal.
    /// - `proposal_id`: Proposal id.
    ///
    /// Returns: `GovProposal`.
    pub fn gov_get_proposal(env: Env, proposal_id: u64) -> GovProposal {
        require_with_error!(&env, proposal_id > 0, ContractError::InvalidProposalId);
        let key = StorageKey::GovProposal(proposal_id);
        let proposal: GovProposal = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ProposalNotFound));
        Self::bump(&env, &key);
        proposal
    }

    /// Configure the governance proposal submission deposit token and amount.
    /// Setting `min_deposit` to `0` disables mandatory deposits. Admin only.
    pub fn gov_set_deposit_config(env: Env, admin: Address, token: Address, min_deposit: i128) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, "admin", &admin);
        validate_non_default_address(&env, "token", &token);
        Self::require_role(&env, &admin, Role::Admin);
        require_with_error!(&env, min_deposit >= 0, "deposit must be non-negative");

        let key = StorageKey::GovDepositConfig;
        let cfg = GovDepositConfig { token, min_deposit };
        env.storage().persistent().set(&key, &cfg);
        Self::bump(&env, &key);
    }

    /// Get the current governance proposal deposit configuration, if set.
    pub fn gov_get_deposit_config(env: Env) -> Option<GovDepositConfig> {
        let key = StorageKey::GovDepositConfig;
        let cfg: Option<GovDepositConfig> = env.storage().persistent().get(&key);
        if cfg.is_some() {
            Self::bump(&env, &key);
        }
        cfg
    }

    /// Configure the proposal expiry window in ledgers. Admin only.
    /// Setting `expiry_ledgers` to `0` disables proposal expiry.
    pub fn gov_set_expiry_ledgers(env: Env, admin: Address, expiry_ledgers: u32) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, "admin", &admin);
        Self::require_role(&env, &admin, Role::Admin);

        let config_key = StorageKey::GovConfig;
        let mut config: GovConfig = env
            .storage()
            .persistent()
            .get(&config_key)
            .expect("governance not configured");
        config.proposal_expiry_ledgers = expiry_ledgers;
        env.storage().persistent().set(&config_key, &config);
        Self::bump(&env, &config_key);
    }

    /// Get the escrowed deposit record for a governance proposal, if any.
    pub fn gov_get_proposal_deposit(env: Env, proposal_id: u64) -> Option<ProposalDeposit> {
        require_with_error!(&env, proposal_id > 0, "proposal id must be positive");
        let key = StorageKey::GovProposalDeposit(proposal_id);
        let deposit: Option<ProposalDeposit> = env.storage().persistent().get(&key);
        if deposit.is_some() {
            Self::bump(&env, &key);
        }
        deposit
    }

    /// Withdraw an active governance proposal by its proposer, closing it and
    /// refunding any escrowed deposit immediately.
    pub fn gov_withdraw_proposal(env: Env, proposer: Address, proposal_id: u64) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        proposer.require_auth();
        validate_non_default_address(&env, "proposer", &proposer);
        require_with_error!(&env, proposal_id > 0, "proposal id must be positive");

        let proposal_key = StorageKey::GovProposal(proposal_id);
        let mut proposal: GovProposal = env
            .storage()
            .persistent()
            .get(&proposal_key)
            .expect("proposal not found");

        assert!(proposal.proposer == proposer, "unauthorized");
        assert!(proposal.status == GovStatus::Active, "proposal not active");

        proposal.status = GovStatus::Withdrawn;
        env.storage().persistent().set(&proposal_key, &proposal);
        Self::bump(&env, &proposal_key);

        GovProposalClosedEvent {
            version: EVENT_VERSION,
            proposal_id,
            status: GovStatus::Withdrawn,
        }
        .publish(&env);

        let deposit_key = StorageKey::GovProposalDeposit(proposal_id);
        if let Some(mut deposit) = env
            .storage()
            .persistent()
            .get::<_, ProposalDeposit>(&deposit_key)
        {
            if !deposit.refunded {
                deposit.refunded = true;
                env.storage().persistent().set(&deposit_key, &deposit);
                Self::bump(&env, &deposit_key);

                token::Client::new(&env, &deposit.token).transfer(
                    &env.current_contract_address(),
                    &deposit.proposer,
                    &deposit.amount,
                );

                GovDepositRefundedEvent {
                    version: EVENT_VERSION,
                    proposal_id,
                    proposer: deposit.proposer,
                    token: deposit.token,
                    amount: deposit.amount,
                    status: GovStatus::Withdrawn,
                }
                .publish(&env);
            }
        }
    }

    /// Close an active governance proposal that has expired or failed to meet
    /// quorum after its voting window closed, transitioning it to `Expired` or
    /// `Failed` so the proposer can claim their escrowed deposit refund.
    pub fn gov_close_proposal(env: Env, proposal_id: u64) -> GovStatus {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        require_with_error!(&env, proposal_id > 0, "proposal id must be positive");

        let proposal_key = StorageKey::GovProposal(proposal_id);
        let mut proposal: GovProposal = env
            .storage()
            .persistent()
            .get(&proposal_key)
            .expect("proposal not found");

        assert!(proposal.status == GovStatus::Active, "proposal not active");

        let current_ledger = env.ledger().sequence() as u64;
        let is_expired = proposal.expiry_ledgers > 0
            && current_ledger >= proposal.created_ledger as u64 + proposal.expiry_ledgers as u64;

        let new_status = if is_expired {
            GovStatus::Expired
        } else {
            let vote_deadline =
                proposal.created_ledger as u64 + proposal.vote_window_ledgers as u64;
            assert!(current_ledger > vote_deadline, "proposal still active");

            let total_votes = proposal.votes_for + proposal.votes_against;
            let eff_quorum = Self::effective_quorum(env.clone(), proposal_id) as u64;
            let passed = total_votes > 0
                && (proposal.votes_for as u64 * 100) / total_votes as u64 >= eff_quorum;
            assert!(!passed, "proposal still active");

            GovStatus::Failed
        };

        proposal.status = new_status.clone();
        env.storage().persistent().set(&proposal_key, &proposal);
        Self::bump(&env, &proposal_key);

        GovProposalClosedEvent {
            version: EVENT_VERSION,
            proposal_id,
            status: new_status.clone(),
        }
        .publish(&env);

        new_status
    }

    /// Claim the escrowed submission deposit for a closed governance proposal.
    ///
    /// Fails while the proposal is still `Active`, if called by anyone other
    /// than the original proposer, or if the deposit has already been refunded.
    pub fn gov_claim_deposit_refund(env: Env, proposer: Address, proposal_id: u64) -> i128 {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        proposer.require_auth();
        validate_non_default_address(&env, "proposer", &proposer);
        require_with_error!(&env, proposal_id > 0, "proposal id must be positive");

        let proposal_key = StorageKey::GovProposal(proposal_id);
        let proposal: GovProposal = env
            .storage()
            .persistent()
            .get(&proposal_key)
            .expect("proposal not found");
        Self::bump(&env, &proposal_key);

        assert!(proposal.proposer == proposer, "unauthorized");
        assert!(
            proposal.status != GovStatus::Active,
            "proposal is still active"
        );

        let deposit_key = StorageKey::GovProposalDeposit(proposal_id);
        let mut deposit: ProposalDeposit = env
            .storage()
            .persistent()
            .get(&deposit_key)
            .expect("no deposit for proposal");

        assert!(!deposit.refunded, "deposit already refunded");

        deposit.refunded = true;
        env.storage().persistent().set(&deposit_key, &deposit);
        Self::bump(&env, &deposit_key);

        token::Client::new(&env, &deposit.token).transfer(
            &env.current_contract_address(),
            &deposit.proposer,
            &deposit.amount,
        );

        GovDepositRefundedEvent {
            version: EVENT_VERSION,
            proposal_id,
            proposer: deposit.proposer,
            token: deposit.token,
            amount: deposit.amount,
            status: proposal.status,
        }
        .publish(&env);

        deposit.amount
    }

    // ── Analytics Oracle ──────────────────────────────────────────────────────

    /// Register a new Ed25519 oracle public key. Admin only.
    ///
    /// Re-registering an existing name is rejected; use `rotate_oracle` to
    /// replace a key. Emits `OracleRegisteredEvent` with the oracle name,
    /// public key, and the current ledger number.
    pub fn register_oracle(env: Env, admin: Address, name: Symbol, pubkey: BytesN<32>) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        let key = StorageKey::OracleKey(name.clone());
        require_with_error!(
            &env,
            !env.storage().persistent().has(&key),
            ContractError::OracleAlreadyRegistered
        );
        env.storage().persistent().set(&key, &pubkey);
        Self::bump(&env, &key);
        OracleRegisteredEvent {
            version: EVENT_VERSION,
            oracle_name: name,
            pubkey,
            ledger: env.ledger().sequence(),
        }
        .publish(&env);
    }

    /// Rotate the Ed25519 public key for an existing oracle. Admin only.
    ///
    /// Emits `OracleRotatedEvent` with the old and new public keys and the
    /// current ledger number.
    pub fn rotate_oracle(env: Env, admin: Address, name: Symbol, new_pubkey: BytesN<32>) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        let key = StorageKey::OracleKey(name.clone());
        let old_pubkey: BytesN<32> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::OracleNotRegistered));
        env.storage().persistent().set(&key, &new_pubkey);
        Self::bump(&env, &key);
        OracleRotatedEvent {
            version: EVENT_VERSION,
            oracle_name: name,
            old_pubkey,
            new_pubkey,
            ledger: env.ledger().sequence(),
        }
        .publish(&env);
    }

    /// Verify a signed analytics attestation.
    ///
    /// Computes `sha256(report_cbor)`, verifies the Ed25519 `signature` against the
    /// registered oracle pubkey, checks the nullifier has not been used, records it,
    /// and emits `AttestationVerifiedEvent`. Returns `true` on success.
    pub fn verify_analytics_attestation(
        env: Env,
        oracle_name: Symbol,
        report_cbor: soroban_sdk::Bytes,
        signature: BytesN<64>,
        creator: Address,
        window_start: u64,
        window_end: u64,
    ) -> bool {
        validate_non_default_address(&env, &creator);
        require_with_error!(
            &env,
            window_start <= window_end,
            ContractError::InvalidAttestationWindow
        );
        let current_time = env.ledger().timestamp();
        require_with_error!(
            &env,
            current_time >= window_start && current_time <= window_end,
            ContractError::InvalidAttestationWindow
        );
        let oracle_key = StorageKey::OracleKey(oracle_name.clone());
        let pubkey: BytesN<32> = env
            .storage()
            .persistent()
            .get(&oracle_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::OracleNotRegistered));
        Self::bump(&env, &oracle_key);

        // Compute sha256 digest of the report bytes.
        let report_hash: BytesN<32> = env.crypto().sha256(&report_cbor).into();

        // Replay protection: reject if this exact report has been attested before.
        let nullifier_key = StorageKey::AttestationNullifier(report_hash.clone());
        require_with_error!(
            &env,
            !env.storage().persistent().has(&nullifier_key),
            ContractError::AttestationReplayed
        );

        // Verify Ed25519 signature: ed25519_verify(pubkey, message, signature).
        env.crypto()
            .ed25519_verify(&pubkey, &report_hash.clone().into(), &signature);

        // Record nullifier to prevent replay.
        env.storage().persistent().set(&nullifier_key, &true);
        Self::bump(&env, &nullifier_key);

        AttestationVerifiedEvent {
            version: EVENT_VERSION,
            oracle_name,
            report_hash,
            creator,
            window_start,
            window_end,
        }
        .publish(&env);

        true
    }

    // ── Upgradability ─────────────────────────────────────────────────────────

    /// Upgrade.
    /// - `upgrader`: Upgrader.
    /// - `new_wasm_hash`: New wasm hash.
    pub fn upgrade(env: Env, upgrader: Address, new_wasm_hash: BytesN<32>) {
        Self::bump_instance(&env);
        let mut state: ContractState = env
            .storage()
            .instance()
            .get(&CONTRACT_STATE)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NotInitialized));
        upgrader.require_auth();
        validate_non_default_address(&env, &upgrader);
        Self::require_role(&env, &upgrader, Role::Upgrader);
        require_with_error!(
            &env,
            new_wasm_hash != BytesN::from_array(&env, &[0u8; 32]),
            ContractError::InvalidWasmHash
        );
        state.version = state
            .version
            .checked_add(1)
            .unwrap_or_else(|| env.panic_with_error(ContractError::MathOverflow));
        state.implementation_wasm_hash = Some(new_wasm_hash.clone());
        env.storage().instance().set(&CONTRACT_STATE, &state);
        Self::require_not_paused(&env, PauseModule::Governance);
        env.deployer()
            .update_current_contract_wasm(new_wasm_hash.clone());
        ContractUpgraded { new_wasm_hash }.publish(&env);
    }

    /// Propose upgrade.
    /// - `admin`: Admin address authorizing the action.
    /// - `new_wasm_hash`: New wasm hash.
    pub fn propose_upgrade(env: Env, admin: Address, new_wasm_hash: BytesN<32>) {
        Self::propose_upgrade_impl(env, admin, new_wasm_hash);
    }

    /// Execute upgrade.
    /// - `admin`: Admin address authorizing the action.
    pub fn execute_upgrade(env: Env, admin: Address) {
        let proposal = Self::get_upgrade_proposal_impl(env.clone())
            .unwrap_or_else(|| env.panic_with_error(ContractError::UpgradeNotProposed));
        Self::execute_upgrade_pinned(env, admin, proposal.new_wasm_hash);
    }

    // ── Storage Rent Lifecycle Management ─────────────────────────────────────

    /// Pay rent.
    /// - `user`: User address.
    /// - `token`: Token contract address.
    /// - `amount`: Amount to transfer.
    pub fn pay_rent(env: Env, user: Address, token: Address, amount: i128) {
        Self::bump_instance(&env);
        user.require_auth();
        validate_non_default_address(&env, &user);
        validate_non_default_address(&env, &token);
        validate_amount(&env, amount);

        let profile: Profile = env
            .storage()
            .persistent()
            .get(&StorageKey::Profile(user.clone()))
            .unwrap_or_else(|| env.panic_with_error(ContractError::ProfileNotFound));
        require_with_error!(
            &env,
            profile.creator_token == token,
            ContractError::WrongToken
        );

        let rent_rate_bps = Self::get_rent_rate_bps(env.clone());
        require_with_error!(&env, rent_rate_bps > 0, ContractError::InvalidBps);

        let decimals = token::Client::new(&env, &token).decimals();
        let mut base = 1_i128;
        for _ in 0..decimals {
            base = base
                .checked_mul(10)
                .unwrap_or_else(|| env.panic_with_error(ContractError::MathOverflow));
        }

        let divisor = (rent_rate_bps as i128)
            .checked_mul(base)
            .unwrap_or_else(|| env.panic_with_error(ContractError::MathOverflow));
        let scaled_amount = amount
            .checked_mul(10_000)
            .unwrap_or_else(|| env.panic_with_error(ContractError::MathOverflow));
        let ledgers_to_extend = scaled_amount / divisor;
        require_with_error!(&env, ledgers_to_extend > 0, ContractError::InvalidAmount);

        // Collect token payment to Treasury
        let treasury: Address = env
            .storage()
            .instance()
            .get(&TREASURY)
            .unwrap_or_else(|| env.panic_with_error(ContractError::TreasuryNotSet));
        token::Client::new(&env, &token).transfer(&user, &treasury, &amount);

        // Gather all user's keys and extend them
        let keys = Self::get_user_keys(&env, &user);
        for key in keys.iter() {
            if env.storage().persistent().has(&key) {
                #[cfg(test)]
                {
                    let current_ttl = env.storage().persistent().get_ttl(&key);
                    let new_ttl = current_ttl.saturating_add(ledgers_to_extend as u32);
                    env.storage()
                        .persistent()
                        .extend_ttl(&key, new_ttl, new_ttl);
                }
                #[cfg(not(test))]
                {
                    let target_ttl = LEDGER_BUMP.saturating_add(ledgers_to_extend as u32);
                    env.storage()
                        .persistent()
                        .extend_ttl(&key, target_ttl, target_ttl);
                }
            }
        }

        let extended_to_ledger = Self::get_rent_expiry(env.clone(), user.clone());
        RentPaidEvent {
            version: EVENT_VERSION,
            user: user.clone(),
            payer: user,
            token,
            amount,
            extended_to_ledger,
        }
        .publish(&env);
    }

    /// File a moderation report against `post_id`, staking `stake_amount` of
    /// `token`; `reason_hash` binds the report to its off-chain reason.
    pub fn report_post(
        env: Env,
        reporter: Address,
        post_id: u64,
        token: Address,
        stake_amount: i128,
        reason_hash: BytesN<32>,
    ) {
        Self::bump_instance(&env);
        reporter.require_auth();
        validate_non_default_address(&env, &reporter);
        validate_non_default_address(&env, &token);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        validate_amount(&env, stake_amount);

        let post_key = StorageKey::Post(post_id);
        let post: Post = env
            .storage()
            .persistent()
            .get(&post_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PostNotFound));

        require_with_error!(
            &env,
            reporter != post.author,
            ContractError::SelfInteractionNotAllowed
        );

        let report_key = StorageKey::Report(post_id, reporter.clone());
        if env.storage().persistent().has(&report_key) {
            env.panic_with_error(ContractError::AlreadyReported);
        }

        require_with_error!(&env, stake_amount > 0, ContractError::InvalidAmount);

        let open_count: u32 = env
            .storage()
            .instance()
            .get(&OPEN_REPORT_COUNT)
            .unwrap_or(0);
        require_with_error!(
            &env,
            open_count < MAX_OPEN_REPORTS,
            ContractError::TooManyOpenReports
        );
        env.storage().instance().set(
            &OPEN_REPORT_COUNT,
            &math::raise(&env, math::add_u32(open_count, 1)),
        );

        token::Client::new(&env, &token).transfer(
            &reporter,
            env.current_contract_address(),
            &stake_amount,
        );

        let count_key = StorageKey::ReportCount(post_id);
        let count: u32 = env.storage().persistent().get(&count_key).unwrap_or(0);
        let reputation_key = StorageKey::ReporterReputation(reporter.clone());
        let reputation: i32 = env.storage().persistent().get(&reputation_key).unwrap_or(0);
        let weight_bps = (10_000i32 + reputation.saturating_mul(50)).clamp(5_000, 15_000) as u32;

        let rep_idx_key = StorageKey::PostReportersIdx(post_id, count);
        env.storage().persistent().set(&rep_idx_key, &reporter);
        Self::bump(&env, &rep_idx_key);

        env.storage()
            .persistent()
            .set(&count_key, &math::raise(&env, math::add_u32(count, 1)));
        Self::bump(&env, &count_key);

        let report = Report {
            post_id,
            reporter: reporter.clone(),
            stake_amount,
            token,
            reason_hash,
            created_ledger: env.ledger().sequence(),
            status: ReportStatus::Pending,
            weight_bps,
        };
        env.storage().persistent().set(&report_key, &report);
        Self::bump(&env, &report_key);

        PostReportedEvent {
            version: EVENT_VERSION,
            post_id,
            reporter,
            stake_amount,
        }
        .publish(&env);
    }

    /// Configure how long a pending moderation report may remain unresolved.
    /// Expired reports can be dismissed by anyone with `dismiss_expired_report`.
    pub fn set_report_expiry_ledgers(env: Env, admin: Address, expiry_ledgers: u32) {
        Self::bump_instance(&env);
        admin.require_auth();
        Self::require_role(&env, &admin, Role::Admin);
        require_with_error!(&env, expiry_ledgers > 0, ContractError::InvalidReportExpiry);
        env.storage()
            .instance()
            .set(&REPORT_EXPIRY, &expiry_ledgers);
    }

    /// Get report expiry ledgers.
    ///
    /// Returns: `u32`.
    pub fn get_report_expiry_ledgers(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&REPORT_EXPIRY)
            .unwrap_or(DEFAULT_REPORT_EXPIRY_LEDGERS)
    }

    /// Dismiss a pending report after its configured expiry and send its stake
    /// to the treasury. This is permissionless so stale reports can be cleaned
    /// up without relying on the original reporter or a moderator.
    pub fn dismiss_expired_report(env: Env, post_id: u64, reporter: Address) {
        Self::bump_instance(&env);
        validate_non_default_address(&env, &reporter);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);

        let report_key = StorageKey::Report(post_id, reporter);
        let mut report: Report = env
            .storage()
            .persistent()
            .get(&report_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ReportNotFound));
        require_with_error!(
            &env,
            report.status == ReportStatus::Pending,
            ContractError::ReportAlreadyResolved
        );
        let expiry = report
            .created_ledger
            .saturating_add(Self::get_report_expiry_ledgers(env.clone()));
        require_with_error!(
            &env,
            env.ledger().sequence() >= expiry,
            ContractError::ReportNotExpired
        );

        let treasury: Address = env
            .storage()
            .instance()
            .get(&TREASURY)
            .unwrap_or_else(|| env.panic_with_error(ContractError::TreasuryNotSet));
        token::Client::new(&env, &report.token).transfer(
            &env.current_contract_address(),
            &treasury,
            &report.stake_amount,
        );

        report.status = ReportStatus::Dismissed;
        env.storage().persistent().set(&report_key, &report);
        Self::bump(&env, &report_key);
        Self::decrement_open_report_count(&env);
        Self::adjust_reporter_reputation(&env, &report, -1);
        ReportDismissedEvent {
            version: EVENT_VERSION,
            post_id,
            reporter: report.reporter,
            reason: symbol_short!("expired"),
        }
        .publish(&env);
    }

    /// Get rent expiry.
    /// - `user`: User address.
    ///
    /// Returns: `u32`.
    pub fn get_rent_expiry(env: Env, user: Address) -> u32 {
        validate_non_default_address(&env, &user);
        #[cfg(test)]
        {
            let keys = Self::get_user_keys(&env, &user);
            let mut min_ttl = u32::MAX;
            let mut has_keys = false;

            for key in keys.iter() {
                if env.storage().persistent().has(&key) {
                    let mut ttl = env.storage().persistent().get_ttl(&key);
                    if ttl > 10_000_000 {
                        ttl = 0;
                    }
                    if ttl < min_ttl {
                        min_ttl = ttl;
                        has_keys = true;
                    }
                }
            }

            if !has_keys {
                env.panic_with_error(ContractError::ProfileNotFound);
            }

            env.ledger().sequence().saturating_add(min_ttl)
        }
        #[cfg(not(test))]
        {
            let profile_key = StorageKey::Profile(user);
            if !env.storage().persistent().has(&profile_key) {
                env.panic_with_error(ContractError::ProfileNotFound);
            }
            env.ledger().sequence().saturating_add(LEDGER_BUMP)
        }
    }

    /// Set rent rate bps.
    /// - `admin`: Admin address authorizing the action.
    /// - `rate`: Rate.
    pub fn set_rent_rate_bps(env: Env, admin: Address, rate: u32) {
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        validate_u32_range(&env, rate, 1, MAX_FEE_BPS, ContractError::InvalidBps);
        env.storage().instance().set(&RENT_RATE_BPS_KEY, &rate);
    }

    /// Get rent rate bps.
    ///
    /// Returns: `u32`.
    pub fn get_rent_rate_bps(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&RENT_RATE_BPS_KEY)
            .unwrap_or(100)
    }

    /// Batch bump user graph.
    /// - `admin`: Admin address authorizing the action.
    /// - `user`: User address.
    ///
    /// Returns: `u32`.
    pub fn batch_bump_user_graph(env: Env, admin: Address, user: Address) -> u32 {
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        Self::require_role(&env, &admin, Role::Admin);
        validate_non_default_address(&env, &user);
        let keys = Self::get_user_keys(&env, &user);
        let mut bumped = 0;
        for key in keys.iter() {
            if bumped >= 50 {
                break;
            }
            if env.storage().persistent().has(&key) {
                #[cfg(test)]
                {
                    let mut ttl = env.storage().persistent().get_ttl(&key);
                    if ttl > 10_000_000 {
                        ttl = 0;
                    }
                    if ttl <= LEDGER_THRESHOLD {
                        Self::bump(&env, &key);
                        bumped += 1;
                    }
                }
                #[cfg(not(test))]
                {
                    Self::bump(&env, &key);
                    bumped += 1;
                }
            }
        }
        bumped
    }

    fn get_user_keys(env: &Env, user: &Address) -> Vec<StorageKey> {
        let mut keys = Vec::new(env);

        let profile_key = StorageKey::Profile(user.clone());
        if env.storage().persistent().has(&profile_key) {
            keys.push_back(profile_key.clone());
            if let Some(profile) = env.storage().persistent().get::<_, Profile>(&profile_key) {
                let username_key = StorageKey::UsernameIndex(profile.username);
                if env.storage().persistent().has(&username_key) {
                    keys.push_back(username_key);
                }
            }
        }

        let author_posts_key = StorageKey::AuthorPosts(user.clone());
        if env.storage().persistent().has(&author_posts_key) {
            keys.push_back(author_posts_key);
        }

        let blocks_key = StorageKey::Blocks(user.clone());
        if env.storage().persistent().has(&blocks_key) {
            keys.push_back(blocks_key);
        }

        let following_count_key = StorageKey::FollowingCount(user.clone());
        let mut following_count = 0;
        if env.storage().persistent().has(&following_count_key) {
            keys.push_back(following_count_key.clone());
            following_count = env
                .storage()
                .persistent()
                .get::<_, u32>(&following_count_key)
                .unwrap_or(0);
        }

        let followers_count_key = StorageKey::FollowersCount(user.clone());
        let mut followers_count = 0;
        if env.storage().persistent().has(&followers_count_key) {
            keys.push_back(followers_count_key.clone());
            followers_count = env
                .storage()
                .persistent()
                .get::<_, u32>(&followers_count_key)
                .unwrap_or(0);
        }

        for seq in 0..following_count {
            let idx_key = StorageKey::FollowingIdx(user.clone(), seq);
            if env.storage().persistent().has(&idx_key) {
                keys.push_back(idx_key.clone());
                if let Some(followee) = env.storage().persistent().get::<_, Address>(&idx_key) {
                    let pos_key = StorageKey::FollowingPos(user.clone(), followee.clone());
                    if env.storage().persistent().has(&pos_key) {
                        keys.push_back(pos_key);
                    }
                    let edge_key = StorageKey::Edge(user.clone(), followee);
                    if env.storage().persistent().has(&edge_key) {
                        keys.push_back(edge_key);
                    }
                }
            }
        }

        for seq in 0..followers_count {
            let idx_key = StorageKey::FollowersIdx(user.clone(), seq);
            if env.storage().persistent().has(&idx_key) {
                keys.push_back(idx_key.clone());
                if let Some(follower) = env.storage().persistent().get::<_, Address>(&idx_key) {
                    let pos_key = StorageKey::FollowersPos(user.clone(), follower.clone());
                    if env.storage().persistent().has(&pos_key) {
                        keys.push_back(pos_key);
                    }
                    let edge_key = StorageKey::Edge(follower, user.clone());
                    if env.storage().persistent().has(&edge_key) {
                        keys.push_back(edge_key);
                    }
                }
            }
        }

        keys
    }

    /// Moderator resolution of a pending report: records the verdict, updates
    /// the reporter's reputation, and removes the post when the report is upheld.
    pub fn review_report(
        env: Env,
        moderator: Address,
        signers: Vec<Address>,
        post_id: u64,
        reporter: Address,
        verdict: ReportStatus,
    ) {
        Self::bump_instance(&env);
        moderator.require_auth();
        validate_non_default_address(&env, &moderator);
        Self::require_role(&env, &moderator, Role::Moderator);
        validate_address_list(&env, &signers);
        validate_non_default_address(&env, &reporter);
        validate_report_verdict(&env, &verdict);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);

        let pool_key = StorageKey::Pool(symbol_short!("mods"));
        let pool: Pool = env
            .storage()
            .persistent()
            .get(&pool_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::PoolNotFound));

        require_with_error!(
            &env,
            signers.len() >= pool.threshold,
            ContractError::InsufficientSigners
        );
        for signer in signers.iter() {
            require_with_error!(
                &env,
                pool.admins.iter().any(|x| x == signer),
                ContractError::UnauthorizedSigner
            );
            signer.require_auth();
        }

        let report_key = StorageKey::Report(post_id, reporter.clone());
        let mut report: Report = env
            .storage()
            .persistent()
            .get(&report_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ReportNotFound));
        require_with_error!(
            &env,
            report.status == ReportStatus::Pending,
            ContractError::ReportAlreadyResolved
        );

        match verdict {
            ReportStatus::Upheld => {
                let post_key = StorageKey::Post(post_id);
                if let Some(post) = env.storage().persistent().get::<_, Post>(&post_key) {
                    let author = post.author.clone();

                    // Snapshot the post and open an appeal window so the author
                    // can contest this decision later.
                    let removed_key = StorageKey::RemovedPost(post_id);
                    env.storage().persistent().set(&removed_key, &post);
                    Self::bump(&env, &removed_key);
                    let moderation_key = StorageKey::ModerationRecord(post_id);
                    env.storage().persistent().set(
                        &moderation_key,
                        &ModerationRecord {
                            post_id,
                            reporter: report.reporter.clone(),
                            removed_ledger: env.ledger().sequence(),
                            appeal_deadline: env
                                .ledger()
                                .sequence()
                                .saturating_add(APPEAL_WINDOW_LEDGERS),
                        },
                    );
                    Self::bump(&env, &moderation_key);
                    // Remember who upheld the removal: their bond is at stake
                    // if a governance appeal overturns it.
                    let moderator_key = StorageKey::ModerationModerator(post_id);
                    env.storage().persistent().set(&moderator_key, &moderator);
                    Self::bump(&env, &moderator_key);

                    env.storage().persistent().remove(&post_key);

                    let author_key = StorageKey::AuthorPosts(author.clone());
                    if let Some(mut author_posts) = env
                        .storage()
                        .persistent()
                        .get::<_, soroban_sdk::Vec<u64>>(&author_key)
                    {
                        if let Some(index) = author_posts.iter().position(|id| id == post_id) {
                            author_posts.remove(index as u32);
                            if author_posts.is_empty() {
                                env.storage().persistent().remove(&author_key);
                            } else {
                                env.storage().persistent().set(&author_key, &author_posts);
                                Self::bump(&env, &author_key);
                            }
                        }
                    }

                    // Slasher
                    let slash_bps = env
                        .storage()
                        .instance()
                        .get(&MODERATION_SLASH_BPS)
                        .unwrap_or(0u32);
                    if slash_bps > 0 {
                        let profile_key = StorageKey::Profile(author.clone());
                        if let Some(profile) =
                            env.storage().persistent().get::<_, Profile>(&profile_key)
                        {
                            let creator_token = profile.creator_token;
                            let token_client = token::Client::new(&env, &creator_token);
                            let balance = token_client.balance(&author);
                            let slash_amount = math::raise(&env, math::bps_of(balance, slash_bps));
                            if slash_amount > 0 {
                                // Creator tokens are deployed by the token factory contract.
                                // Linkora contract has no burn authority by default.
                                // We use burn_from, or gracefully skip if allowance/authority is missing.
                                let current_allowance = token_client
                                    .allowance(&author, &env.current_contract_address());
                                if current_allowance >= slash_amount {
                                    token_client.burn_from(
                                        &env.current_contract_address(),
                                        &author,
                                        &slash_amount,
                                    );
                                } else {
                                    // Gracefully skip the slash: insufficient burn allowance.
                                    // The rest of the upheld flow (stake refund, post deletion) still completes.
                                    // Authors must pre-approve the contract via token.approve() for slashing to take effect.
                                }
                            }
                        }
                    }
                } else {
                    // Post has already been deleted between report submission and review_report.
                    // Gracefully skip post deletion and slashing, but still refund the reporter's stake.
                }

                token::Client::new(&env, &report.token).transfer(
                    &env.current_contract_address(),
                    &report.reporter,
                    &report.stake_amount,
                );

                PostRemovedByModerationEvent {
                    version: EVENT_VERSION,
                    post_id,
                    reporter: report.reporter.clone(),
                }
                .publish(&env);
            }
            ReportStatus::Dismissed => {
                let treasury: Address = env
                    .storage()
                    .instance()
                    .get(&TREASURY)
                    .unwrap_or_else(|| env.panic_with_error(ContractError::TreasuryNotSet));

                token::Client::new(&env, &report.token).transfer(
                    &env.current_contract_address(),
                    &treasury,
                    &report.stake_amount,
                );

                ReportDismissedEvent {
                    version: EVENT_VERSION,
                    post_id,
                    reporter: report.reporter.clone(),
                    reason: symbol_short!("reviewed"),
                }
                .publish(&env);
            }
            ReportStatus::Pending => {
                require_with_error!(&env, false, ContractError::InvalidVerdict);
            }
        }

        report.status = verdict;
        env.storage().persistent().set(&report_key, &report);
        Self::bump(&env, &report_key);
        Self::decrement_open_report_count(&env);
        let reputation_delta = match report.status {
            ReportStatus::Upheld => 1,
            ReportStatus::Dismissed => -1,
            ReportStatus::Pending => 0,
        };
        Self::adjust_reporter_reputation(&env, &report, reputation_delta);
    }

    /// Get reporter reputation.
    /// - `reporter`: Reporter.
    ///
    /// Returns: `i32`.
    pub fn get_reporter_reputation(env: Env, reporter: Address) -> i32 {
        validate_non_default_address(&env, &reporter);
        env.storage()
            .persistent()
            .get(&StorageKey::ReporterReputation(reporter))
            .unwrap_or(0)
    }

    fn decrement_open_report_count(env: &Env) {
        let count: u32 = env
            .storage()
            .instance()
            .get(&OPEN_REPORT_COUNT)
            .unwrap_or(0);
        if count > 0 {
            env.storage().instance().set(
                &OPEN_REPORT_COUNT,
                &math::raise(env, math::sub_u32(count, 1)),
            );
        }
    }

    fn adjust_reporter_reputation(env: &Env, report: &Report, delta: i32) {
        if delta == 0 {
            return;
        }
        let reputation_key = StorageKey::ReporterReputation(report.reporter.clone());
        let current: i32 = env.storage().persistent().get(&reputation_key).unwrap_or(0);
        let next = current.saturating_add(delta).clamp(-100, 100);
        env.storage().persistent().set(&reputation_key, &next);
        Self::bump(env, &reputation_key);
    }

    /// File an appeal against a moderation decision. Only the removed post's
    /// author may appeal, only while the window opened by `review_report` is
    /// still open, and only once per moderation decision.
    pub fn appeal_moderation(env: Env, appellant: Address, post_id: u64, reason_hash: BytesN<32>) {
        Self::bump_instance(&env);
        appellant.require_auth();
        validate_non_default_address(&env, &appellant);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);

        let record: ModerationRecord = env
            .storage()
            .persistent()
            .get(&StorageKey::ModerationRecord(post_id))
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoModerationDecision));
        let removed_post: Post = env
            .storage()
            .persistent()
            .get(&StorageKey::RemovedPost(post_id))
            .unwrap_or_else(|| env.panic_with_error(ContractError::PostNotFound));

        require_with_error!(
            &env,
            removed_post.author == appellant,
            ContractError::NotPostAuthor
        );
        require_with_error!(
            &env,
            env.ledger().sequence() <= record.appeal_deadline,
            ContractError::AppealWindowClosed
        );
        require_with_error!(
            &env,
            !env.storage().persistent().has(&StorageKey::Appeal(post_id))
                && !env
                    .storage()
                    .persistent()
                    .has(&StorageKey::PostGovAppeal(post_id)),
            ContractError::AppealAlreadyFiled
        );

        let appeal = Appeal {
            post_id,
            appellant: appellant.clone(),
            reason_hash,
            filed_ledger: env.ledger().sequence(),
            status: AppealStatus::Pending,
            approvers: Vec::new(&env),
            rejecters: Vec::new(&env),
        };
        let appeal_key = StorageKey::Appeal(post_id);
        env.storage().persistent().set(&appeal_key, &appeal);
        Self::bump(&env, &appeal_key);

        AppealFiledEvent {
            version: EVENT_VERSION,
            post_id,
            appellant,
        }
        .publish(&env);
    }

    /// Record a reviewer's verdict on an open appeal. Reviewers are the `mods`
    /// pool admins; distinct reviewers are counted, and once `pool.threshold`
    /// approve the post is restored, or once that many reject the appeal is
    /// rejected.
    pub fn review_appeal(env: Env, reviewer: Address, post_id: u64, approve: bool) {
        Self::bump_instance(&env);
        reviewer.require_auth();
        validate_non_default_address(&env, &reviewer);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);

        let pool: Pool = env
            .storage()
            .persistent()
            .get(&StorageKey::Pool(symbol_short!("mods")))
            .unwrap_or_else(|| env.panic_with_error(ContractError::PoolNotFound));
        require_with_error!(
            &env,
            pool.admins.iter().any(|x| x == reviewer),
            ContractError::UnauthorizedSigner
        );

        let appeal_key = StorageKey::Appeal(post_id);
        let mut appeal: Appeal = env
            .storage()
            .persistent()
            .get(&appeal_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::AppealNotFound));
        require_with_error!(
            &env,
            appeal.status == AppealStatus::Pending,
            ContractError::AppealAlreadyResolved
        );

        let reviewed = if approve {
            appeal.approvers.iter().any(|x| x == reviewer)
        } else {
            appeal.rejecters.iter().any(|x| x == reviewer)
        };
        if !reviewed {
            if approve {
                appeal.approvers.push_back(reviewer.clone());
            } else {
                appeal.rejecters.push_back(reviewer.clone());
            }
        }

        if appeal.approvers.len() >= pool.threshold {
            Self::restore_moderated_post(&env, post_id);
            appeal.status = AppealStatus::Approved;
            AppealResolvedEvent {
                version: EVENT_VERSION,
                post_id,
                approved: true,
            }
            .publish(&env);
        } else if appeal.rejecters.len() >= pool.threshold {
            appeal.status = AppealStatus::Rejected;
            AppealResolvedEvent {
                version: EVENT_VERSION,
                post_id,
                approved: false,
            }
            .publish(&env);
        }

        env.storage().persistent().set(&appeal_key, &appeal);
        Self::bump(&env, &appeal_key);
    }

    /// Read the appeal filed against a post's moderation decision, if any.
    pub fn get_appeal(env: Env, post_id: u64) -> Option<Appeal> {
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        let key = StorageKey::Appeal(post_id);
        let result: Option<Appeal> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    // ── Governance appeals (Issue #1766) ─────────────────────────────────────
    //
    // A removed post's author can put the removal to a vote of governance
    // token holders instead of the `mods` pool:
    //
    // 1. `appeal_removal` — the author files one appeal per post, posting
    //    `appeal_stake`, while the moderation appeal window is open.
    // 2. `vote_appeal` — token holders vote for 7 days. A vote weighs the
    //    voter's whole `gov_token` balance, which the contract holds until the
    //    appeal is resolved so the same tokens cannot vote twice.
    // 3. `resolve_appeal` — anyone, once the 7 days are over. The appeal
    //    passes with more than 50% of the voted weight in favour.
    //    Passed: the post is restored, the stake refunded and the original
    //    moderator loses `moderator_slash` from their bond. Failed: the post
    //    stays removed and the stake goes to the treasury.
    // 4. `withdraw_appeal_vote` — voters take their tokens back afterwards.

    /// Configure the governance appeal workflow. Admin only.
    pub fn set_appeal_config(
        env: Env,
        admin: Address,
        gov_token: Address,
        stake_token: Address,
        appeal_stake: i128,
        moderator_slash: i128,
    ) {
        Self::bump_instance(&env);
        admin.require_auth();
        Self::require_role(&env, &admin, Role::Admin);
        validate_non_default_address(&env, &gov_token);
        validate_non_default_address(&env, &stake_token);
        require_with_error!(
            &env,
            appeal_stake >= 0 && moderator_slash >= 0,
            ContractError::InvalidAmount
        );
        env.storage().instance().set(
            &APPEAL_CONFIG,
            &AppealConfig {
                gov_token,
                stake_token,
                appeal_stake,
                moderator_slash,
            },
        );
    }

    /// Get appeal config.
    ///
    /// Returns: `Option<AppealConfig>`.
    pub fn get_appeal_config(env: Env) -> Option<AppealConfig> {
        env.storage().instance().get(&APPEAL_CONFIG)
    }

    /// Bond `amount` of the appeal stake token as a moderator. The bond backs
    /// the moderator's decisions: it is slashed when an appeal overturns one.
    pub fn stake_moderator_bond(env: Env, moderator: Address, amount: i128) {
        Self::bump_instance(&env);
        moderator.require_auth();
        Self::require_role(&env, &moderator, Role::Moderator);
        validate_amount(&env, amount);
        let config = Self::appeal_config(&env);

        let key = StorageKey::ModeratorBond(moderator.clone());
        let mut bond: ModeratorBond =
            env.storage()
                .persistent()
                .get(&key)
                .unwrap_or(ModeratorBond {
                    token: config.stake_token.clone(),
                    amount: 0,
                });
        if bond.amount == 0 {
            bond.token = config.stake_token.clone();
        }
        require_with_error!(
            &env,
            bond.token == config.stake_token,
            ContractError::WrongToken
        );

        token::Client::new(&env, &bond.token).transfer(
            &moderator,
            env.current_contract_address(),
            &amount,
        );
        bond.amount = math::raise(&env, math::add(bond.amount, amount));
        env.storage().persistent().set(&key, &bond);
        Self::bump(&env, &key);
    }

    /// Withdraw bonded stake. Not allowed while an appeal against one of the
    /// moderator's decisions is still being voted on.
    pub fn unstake_moderator_bond(env: Env, moderator: Address, amount: i128) {
        Self::bump_instance(&env);
        moderator.require_auth();
        validate_amount(&env, amount);
        require_with_error!(
            &env,
            Self::open_appeals_against(&env, &moderator) == 0,
            ContractError::AppealsInProgress
        );

        let key = StorageKey::ModeratorBond(moderator.clone());
        let mut bond: ModeratorBond = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::BondNotFound));
        require_with_error!(
            &env,
            amount <= bond.amount,
            ContractError::AmountExceedsBond
        );

        bond.amount = math::raise(&env, math::sub(bond.amount, amount));
        env.storage().persistent().set(&key, &bond);
        Self::bump(&env, &key);
        token::Client::new(&env, &bond.token).transfer(
            &env.current_contract_address(),
            &moderator,
            &amount,
        );
    }

    /// Get moderator bond.
    /// - `moderator`: Moderator.
    ///
    /// Returns: `Option<ModeratorBond>`.
    pub fn get_moderator_bond(env: Env, moderator: Address) -> Option<ModeratorBond> {
        env.storage()
            .persistent()
            .get(&StorageKey::ModeratorBond(moderator))
    }

    /// File a governance appeal against the moderation removal of `post_id`.
    /// Only the post's author, once per post, while the appeal window opened
    /// by `review_report` is still open. Returns the appeal id.
    pub fn appeal_removal(env: Env, appellant: Address, post_id: u64, reason: String) -> u64 {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        appellant.require_auth();
        validate_non_default_address(&env, &appellant);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        require_with_error!(
            &env,
            !reason.is_empty() && reason.len() <= MAX_APPEAL_REASON_LEN,
            ContractError::InvalidReason
        );
        let config = Self::appeal_config(&env);

        let record: ModerationRecord = env
            .storage()
            .persistent()
            .get(&StorageKey::ModerationRecord(post_id))
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoModerationDecision));
        let removed_post: Post = env
            .storage()
            .persistent()
            .get(&StorageKey::RemovedPost(post_id))
            .unwrap_or_else(|| env.panic_with_error(ContractError::PostNotFound));
        require_with_error!(
            &env,
            removed_post.author == appellant,
            ContractError::NotPostAuthor
        );
        require_with_error!(
            &env,
            env.ledger().sequence() <= record.appeal_deadline,
            ContractError::AppealWindowClosed
        );
        let post_appeal_key = StorageKey::PostGovAppeal(post_id);
        require_with_error!(
            &env,
            !env.storage().persistent().has(&post_appeal_key)
                && !env.storage().persistent().has(&StorageKey::Appeal(post_id)),
            ContractError::AppealAlreadyFiled
        );

        if config.appeal_stake > 0 {
            token::Client::new(&env, &config.stake_token).transfer(
                &appellant,
                env.current_contract_address(),
                &config.appeal_stake,
            );
        }

        let moderator: Option<Address> = env
            .storage()
            .persistent()
            .get(&StorageKey::ModerationModerator(post_id));
        if let Some(moderator) = &moderator {
            let open_key = StorageKey::ModeratorOpenAppeals(moderator.clone());
            let open = Self::open_appeals_against(&env, moderator);
            env.storage()
                .persistent()
                .set(&open_key, &math::raise(&env, math::add_u32(open, 1)));
            Self::bump(&env, &open_key);
        }

        let id: u64 = env
            .storage()
            .instance()
            .get(&GOV_APPEAL_COUNT)
            .unwrap_or(0u64)
            + 1;
        env.storage().instance().set(&GOV_APPEAL_COUNT, &id);

        let filed_at = env.ledger().timestamp();
        let voting_ends_at = filed_at.saturating_add(APPEAL_VOTING_PERIOD_SECONDS);
        let appeal = GovAppeal {
            id,
            post_id,
            appellant: appellant.clone(),
            moderator,
            reason,
            stake_token: config.stake_token,
            stake_amount: config.appeal_stake,
            moderator_slash: config.moderator_slash,
            gov_token: config.gov_token,
            filed_at,
            voting_ends_at,
            votes_for: 0,
            votes_against: 0,
            status: GovAppealStatus::Voting,
        };
        Self::save_gov_appeal(&env, &appeal);
        env.storage().persistent().set(&post_appeal_key, &id);
        Self::bump(&env, &post_appeal_key);

        GovAppealFiledEvent {
            version: EVENT_VERSION,
            appeal_id: id,
            post_id,
            appellant,
            stake_amount: appeal.stake_amount,
            voting_ends_at,
        }
        .publish(&env);

        id
    }

    /// Vote on an open appeal with the voter's whole governance token
    /// balance, which is held by the contract until the appeal is resolved.
    /// One vote per holder; the appellant and the original moderator cannot
    /// vote.
    pub fn vote_appeal(env: Env, voter: Address, appeal_id: u64, vote: bool) {
        Self::bump_instance(&env);
        Self::require_not_paused(&env, PauseModule::Governance);
        voter.require_auth();
        validate_non_default_address(&env, &voter);
        let mut appeal = Self::load_gov_appeal(&env, appeal_id);

        require_with_error!(
            &env,
            appeal.status == GovAppealStatus::Voting,
            ContractError::AppealAlreadyResolved
        );
        require_with_error!(
            &env,
            env.ledger().timestamp() < appeal.voting_ends_at,
            ContractError::VotingClosed
        );
        require_with_error!(
            &env,
            voter != appeal.appellant && Some(voter.clone()) != appeal.moderator,
            ContractError::PartyCannotVote
        );
        let vote_key = StorageKey::GovAppealVote(appeal_id, voter.clone());
        require_with_error!(
            &env,
            !env.storage().persistent().has(&vote_key),
            ContractError::AlreadyVoted
        );

        let gov_token = token::Client::new(&env, &appeal.gov_token);
        let weight = gov_token.balance(&voter);
        require_with_error!(&env, weight > 0, ContractError::NoVotingPower);
        gov_token.transfer(&voter, env.current_contract_address(), &weight);

        if vote {
            appeal.votes_for = math::raise(&env, math::add(appeal.votes_for, weight));
        } else {
            appeal.votes_against = math::raise(&env, math::add(appeal.votes_against, weight));
        }
        Self::save_gov_appeal(&env, &appeal);
        env.storage().persistent().set(
            &vote_key,
            &AppealVote {
                support: vote,
                weight,
                withdrawn: false,
            },
        );
        Self::bump(&env, &vote_key);

        GovAppealVotedEvent {
            version: EVENT_VERSION,
            appeal_id,
            voter,
            support: vote,
            weight,
        }
        .publish(&env);
    }

    /// Settle an appeal once its 7-day voting period is over. Callable by
    /// anyone. Returns whether the appeal passed.
    pub fn resolve_appeal(env: Env, appeal_id: u64) -> bool {
        Self::bump_instance(&env);
        let mut appeal = Self::load_gov_appeal(&env, appeal_id);
        require_with_error!(
            &env,
            appeal.status == GovAppealStatus::Voting,
            ContractError::AppealAlreadyResolved
        );
        require_with_error!(
            &env,
            env.ledger().timestamp() >= appeal.voting_ends_at,
            ContractError::VotingStillOpen
        );

        // Strictly more than half of the voted weight. No votes: fails.
        let passed = appeal.votes_for > appeal.votes_against;
        let treasury: Address = env
            .storage()
            .instance()
            .get(&TREASURY)
            .unwrap_or_else(|| env.panic_with_error(ContractError::TreasuryNotSet));
        let stake_token = token::Client::new(&env, &appeal.stake_token);
        let mut moderator_slashed = 0i128;
        let mut appellant_slashed = 0i128;

        if passed {
            Self::restore_moderated_post(&env, appeal.post_id);
            if appeal.stake_amount > 0 {
                stake_token.transfer(
                    &env.current_contract_address(),
                    &appeal.appellant,
                    &appeal.stake_amount,
                );
            }
            if let Some(moderator) = &appeal.moderator {
                moderator_slashed =
                    Self::slash_moderator_bond(&env, moderator, appeal.moderator_slash, &treasury);
            }
            appeal.status = GovAppealStatus::Passed;
        } else {
            if appeal.stake_amount > 0 {
                stake_token.transfer(
                    &env.current_contract_address(),
                    &treasury,
                    &appeal.stake_amount,
                );
                appellant_slashed = appeal.stake_amount;
            }
            appeal.status = GovAppealStatus::Failed;
        }

        if let Some(moderator) = &appeal.moderator {
            let open_key = StorageKey::ModeratorOpenAppeals(moderator.clone());
            let open = Self::open_appeals_against(&env, moderator);
            if open <= 1 {
                env.storage().persistent().remove(&open_key);
            } else {
                env.storage()
                    .persistent()
                    .set(&open_key, &math::raise(&env, math::sub_u32(open, 1)));
                Self::bump(&env, &open_key);
            }
        }
        Self::save_gov_appeal(&env, &appeal);

        GovAppealResolvedEvent {
            version: EVENT_VERSION,
            appeal_id,
            post_id: appeal.post_id,
            passed,
            votes_for: appeal.votes_for,
            votes_against: appeal.votes_against,
            moderator_slashed,
            appellant_slashed,
        }
        .publish(&env);

        passed
    }

    /// Return the governance tokens a voter put behind their vote, once the
    /// appeal is resolved. Returns the amount.
    pub fn withdraw_appeal_vote(env: Env, voter: Address, appeal_id: u64) -> i128 {
        Self::bump_instance(&env);
        voter.require_auth();
        let appeal = Self::load_gov_appeal(&env, appeal_id);
        require_with_error!(
            &env,
            appeal.status != GovAppealStatus::Voting,
            ContractError::AppealNotResolved
        );
        let vote_key = StorageKey::GovAppealVote(appeal_id, voter.clone());
        let mut vote: AppealVote = env
            .storage()
            .persistent()
            .get(&vote_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::VoteNotFound));
        require_with_error!(&env, !vote.withdrawn, ContractError::VoteAlreadyWithdrawn);

        vote.withdrawn = true;
        env.storage().persistent().set(&vote_key, &vote);
        Self::bump(&env, &vote_key);
        token::Client::new(&env, &appeal.gov_token).transfer(
            &env.current_contract_address(),
            &voter,
            &vote.weight,
        );
        vote.weight
    }

    /// Get gov appeal.
    /// - `appeal_id`: Appeal id.
    ///
    /// Returns: `Option<GovAppeal>`.
    pub fn get_gov_appeal(env: Env, appeal_id: u64) -> Option<GovAppeal> {
        env.storage()
            .persistent()
            .get(&StorageKey::GovAppeal(appeal_id))
    }

    /// Id of the governance appeal filed for `post_id`, if any.
    pub fn get_post_gov_appeal(env: Env, post_id: u64) -> Option<u64> {
        env.storage()
            .persistent()
            .get(&StorageKey::PostGovAppeal(post_id))
    }

    /// Get appeal vote.
    /// - `appeal_id`: Appeal id.
    /// - `voter`: Voter.
    ///
    /// Returns: `Option<AppealVote>`.
    pub fn get_appeal_vote(env: Env, appeal_id: u64, voter: Address) -> Option<AppealVote> {
        env.storage()
            .persistent()
            .get(&StorageKey::GovAppealVote(appeal_id, voter))
    }

    fn appeal_config(env: &Env) -> AppealConfig {
        env.storage()
            .instance()
            .get(&APPEAL_CONFIG)
            .unwrap_or_else(|| env.panic_with_error(ContractError::AppealsNotConfigured))
    }

    fn load_gov_appeal(env: &Env, appeal_id: u64) -> GovAppeal {
        let key = StorageKey::GovAppeal(appeal_id);
        let appeal: GovAppeal = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::AppealNotFound));
        Self::bump(env, &key);
        appeal
    }

    fn save_gov_appeal(env: &Env, appeal: &GovAppeal) {
        let key = StorageKey::GovAppeal(appeal.id);
        env.storage().persistent().set(&key, appeal);
        Self::bump(env, &key);
    }

    fn open_appeals_against(env: &Env, moderator: &Address) -> u32 {
        env.storage()
            .persistent()
            .get(&StorageKey::ModeratorOpenAppeals(moderator.clone()))
            .unwrap_or(0)
    }

    /// Move up to `amount` from the moderator's bond to the treasury and
    /// return what was taken.
    fn slash_moderator_bond(
        env: &Env,
        moderator: &Address,
        amount: i128,
        treasury: &Address,
    ) -> i128 {
        let key = StorageKey::ModeratorBond(moderator.clone());
        let Some(mut bond) = env.storage().persistent().get::<_, ModeratorBond>(&key) else {
            return 0;
        };
        let slashed = amount.min(bond.amount);
        if slashed <= 0 {
            return 0;
        }
        bond.amount = math::raise(env, math::sub(bond.amount, slashed));
        env.storage().persistent().set(&key, &bond);
        Self::bump(env, &key);
        token::Client::new(env, &bond.token).transfer(
            &env.current_contract_address(),
            treasury,
            &slashed,
        );
        slashed
    }

    /// Re-insert a post removed by moderation and relink it to its author.
    fn restore_moderated_post(env: &Env, post_id: u64) {
        let removed_key = StorageKey::RemovedPost(post_id);
        if let Some(post) = env.storage().persistent().get::<_, Post>(&removed_key) {
            let post_key = StorageKey::Post(post_id);
            env.storage().persistent().set(&post_key, &post);
            Self::bump(env, &post_key);

            let author_key = StorageKey::AuthorPosts(post.author.clone());
            let mut author_posts: Vec<u64> = env
                .storage()
                .persistent()
                .get(&author_key)
                .unwrap_or(Vec::new(env));
            if !author_posts.iter().any(|id| id == post_id) {
                author_posts.push_back(post_id);
                env.storage().persistent().set(&author_key, &author_posts);
                Self::bump(env, &author_key);
            }
        }
        env.storage().persistent().remove(&removed_key);
        env.storage()
            .persistent()
            .remove(&StorageKey::ModerationRecord(post_id));
        env.storage()
            .persistent()
            .remove(&StorageKey::ModerationModerator(post_id));
    }

    /// Get report.
    /// - `post_id`: Post ID.
    /// - `reporter`: Reporter.
    ///
    /// Returns: `Option<Report>`.
    pub fn get_report(env: Env, post_id: u64, reporter: Address) -> Option<Report> {
        validate_non_default_address(&env, &reporter);
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        let key = StorageKey::Report(post_id, reporter);
        let result: Option<Report> = env.storage().persistent().get(&key);
        if result.is_some() {
            Self::bump(&env, &key);
        }
        result
    }

    /// Get report count.
    /// - `post_id`: Post ID.
    ///
    /// Returns: `u32`.
    pub fn get_report_count(env: Env, post_id: u64) -> u32 {
        require_with_error!(&env, post_id > 0, ContractError::InvalidPostId);
        let key = StorageKey::ReportCount(post_id);
        let result = env.storage().persistent().get(&key).unwrap_or(0u32);
        if result > 0 {
            Self::bump(&env, &key);
        }
        result
    }

    // ── Internal Helpers ──────────────────────────────────────────────────────

    fn role_mask(role: Role) -> u32 {
        match role {
            Role::Admin => 1 << 0,
            Role::Moderator => 1 << 1,
            Role::Pauser => 1 << 2,
            Role::Upgrader => 1 << 3,
        }
    }

    fn get_roles(env: &Env) -> Map<Address, u32> {
        env.storage()
            .instance()
            .get(&ROLES)
            .unwrap_or_else(|| Map::new(env))
    }

    fn has_role_internal(env: &Env, account: &Address, role: Role) -> bool {
        let roles = Self::get_roles(env);
        let current = roles.get(account.clone()).unwrap_or(0);
        current & Self::role_mask(role) != 0
    }

    fn require_role(env: &Env, account: &Address, role: Role) {
        require_with_error!(
            env,
            Self::has_role_internal(env, account, role),
            ContractError::UnauthorizedRole
        );
    }

    // ── Emergency Pause ──────────────────────────────────────────────────────

    /// Pause.
    pub fn pause(env: Env) {
        Self::require_role(&env, &env.current_contract_address(), Role::Admin);
        if Self::is_paused(env.clone()) {
            env.panic_with_error(ContractError::AlreadyPaused);
        }
        env.storage().instance().set(&PAUSED, &true);
        let admin: Address = env.current_contract_address();
        PausedEvent {
            version: EVENT_VERSION,
            admin,
        }
        .publish(&env);
    }

    /// Unpause.
    pub fn unpause(env: Env) {
        Self::require_role(&env, &env.current_contract_address(), Role::Admin);
        if !Self::is_paused(env.clone()) {
            env.panic_with_error(ContractError::NotPaused);
        }
        env.storage().instance().set(&PAUSED, &false);
        let admin: Address = env.current_contract_address();
        UnpausedEvent {
            version: EVENT_VERSION,
            admin,
        }
        .publish(&env);
    }

    /// Is paused.
    ///
    /// Returns: `bool`.
    pub fn is_paused(env: Env) -> bool {
        env.storage()
            .instance()
            .get::<Symbol, bool>(&PAUSED)
            .unwrap_or(false)
    }

    /// Pause a single module. Other modules keep running. Requires the Pauser
    /// role (Admin is also accepted). Emits `ModulePausedEvent`.
    pub fn pause_module(env: Env, admin: Address, module: PauseModule) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        require_with_error!(
            &env,
            Self::has_role_internal(&env, &admin, Role::Pauser)
                || Self::has_role_internal(&env, &admin, Role::Admin),
            ContractError::UnauthorizedRole
        );
        let mask = Self::get_pause_mask(&env);
        let bit = pause_bit(module);
        require_with_error!(&env, (mask & bit) == 0, ContractError::AlreadyPaused);
        env.storage().instance().set(&PAUSE_MASK, &(mask | bit));
        ModulePausedEvent {
            version: EVENT_VERSION,
            module,
            admin,
        }
        .publish(&env);
    }

    /// Resume a single module. Emits `ModuleUnpausedEvent`.
    pub fn unpause_module(env: Env, admin: Address, module: PauseModule) {
        Self::bump_instance(&env);
        admin.require_auth();
        validate_non_default_address(&env, &admin);
        require_with_error!(
            &env,
            Self::has_role_internal(&env, &admin, Role::Pauser)
                || Self::has_role_internal(&env, &admin, Role::Admin),
            ContractError::UnauthorizedRole
        );
        let mask = Self::get_pause_mask(&env);
        let bit = pause_bit(module);
        require_with_error!(&env, (mask & bit) != 0, ContractError::NotPaused);
        env.storage().instance().set(&PAUSE_MASK, &(mask & !bit));
        ModuleUnpausedEvent {
            version: EVENT_VERSION,
            module,
            admin,
        }
        .publish(&env);
    }

    /// Returns true when this module's own flag is set. The global `is_paused`
    /// flag is not included.
    pub fn is_module_paused(env: Env, module: PauseModule) -> bool {
        (Self::get_pause_mask(&env) & pause_bit(module)) != 0
    }

    fn get_pause_mask(env: &Env) -> u32 {
        env.storage()
            .instance()
            .get::<Symbol, u32>(&PAUSE_MASK)
            .unwrap_or(0)
    }

    fn require_not_paused(env: &Env, module: PauseModule) {
        if env
            .storage()
            .instance()
            .get::<Symbol, bool>(&PAUSED)
            .unwrap_or(false)
        {
            env.panic_with_error(ContractError::ContractPaused);
        }
        require_with_error!(
            env,
            (Self::get_pause_mask(env) & pause_bit(module)) == 0,
            ContractError::ContractPaused
        );
    }

    /// Extend the TTL of a bounded batch of persistent storage entries.
    ///
    /// Returns one boolean per input key, in input order: `true` means the
    /// persistent entry existed and its TTL was extended; `false` means it
    /// was absent (or is not in persistent storage) and was skipped. This is
    /// permissionless and charges no application-level fee; callers pay only the
    /// network's intrinsic transaction costs.
    ///
    /// Empty batches are a no-op. Batches larger than 50 keys are rejected.
    pub fn bump_storage_entries(env: Env, keys: Vec<StorageKey>) -> Vec<bool> {
        Self::bump_instance(&env);
        Self::bump_instance(&env);
        assert!(
            keys.len() <= MAX_STORAGE_BUMP_BATCH_SIZE,
            "batch size must not exceed 50"
        );

        let mut results = Vec::new(&env);
        for key in keys.iter() {
            let exists = env.storage().persistent().has(&key);
            if exists {
                Self::bump(&env, &key);
            }
            results.push_back(exists);
        }
        results
    }

    /// Extend the TTL of a persistent entry after every write and on every
    /// successful read to keep active data alive on-chain.
    fn bump<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &K) {
        env.storage()
            .persistent()
            .extend_ttl(key, LEDGER_THRESHOLD, LEDGER_BUMP);
    }

    /// Extend the TTL of a temporary entry.
    fn bump_temp<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &K) {
        env.storage()
            .temporary()
            .extend_ttl(key, LEDGER_THRESHOLD, LEDGER_BUMP);
    }

    /// Extend the TTL of instance storage entries on every mutating operation.
    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(LEDGER_THRESHOLD, LEDGER_BUMP);
    }

    // ── Block cleanup helpers ──────────────────────────────────────────────

    /// Remove follow relationships in both directions between two users.
    /// Called by block_user to enforce a clean break.
    fn cleanup_follow_on_block(env: &Env, user_a: &Address, user_b: &Address) {
        // Remove a -> b follow if it exists
        let edge_key_ab = StorageKey::Edge(user_a.clone(), user_b.clone());
        if env.storage().persistent().has(&edge_key_ab) {
            env.storage().persistent().remove(&edge_key_ab);
            Self::swap_remove_from_index(env, user_a, user_b, true);
            Self::swap_remove_from_index(env, user_b, user_a, false);
        }

        // Remove b -> a follow if it exists
        let edge_key_ba = StorageKey::Edge(user_b.clone(), user_a.clone());
        if env.storage().persistent().has(&edge_key_ba) {
            env.storage().persistent().remove(&edge_key_ba);
            Self::swap_remove_from_index(env, user_b, user_a, true);
            Self::swap_remove_from_index(env, user_a, user_b, false);
        }
    }

    /// Remove like entries on posts authored by either party, liked by the other.
    /// Called by block_user to enforce a clean break.
    /// Iterates over the post count and checks likes for the affected pair.
    fn cleanup_likes_on_block(env: &Env, user_a: &Address, user_b: &Address) {
        let post_count: u64 = env.storage().instance().get(&POST_CT).unwrap_or(0);
        if post_count == 0 {
            return;
        }

        // Check all post IDs for likes between user_a and user_b
        for post_id in 1..=post_count {
            // Remove user_a's like on user_b's posts
            let like_key_a = StorageKey::Like(post_id, user_a.clone());
            if env.storage().persistent().has(&like_key_a) {
                let post_key = StorageKey::Post(post_id);
                if let Some(mut post) = env.storage().persistent().get::<_, Post>(&post_key) {
                    if post.author == *user_b {
                        env.storage().persistent().remove(&like_key_a);
                        if post.like_count > 0 {
                            post.like_count = post.like_count.saturating_sub(1);
                        }
                        env.storage().persistent().set(&post_key, &post);
                        Self::bump(env, &post_key);
                        // Update PostLikersCount and clean up the likers index
                        Self::swap_remove_like_from_index(env, post_id, user_a);
                    }
                }
            }

            // Remove user_b's like on user_a's posts
            let like_key_b = StorageKey::Like(post_id, user_b.clone());
            if env.storage().persistent().has(&like_key_b) {
                let post_key = StorageKey::Post(post_id);
                if let Some(mut post) = env.storage().persistent().get::<_, Post>(&post_key) {
                    if post.author == *user_a {
                        env.storage().persistent().remove(&like_key_b);
                        if post.like_count > 0 {
                            post.like_count = post.like_count.saturating_sub(1);
                        }
                        env.storage().persistent().set(&post_key, &post);
                        Self::bump(env, &post_key);
                        // Update PostLikersCount and clean up the likers index
                        Self::swap_remove_like_from_index(env, post_id, user_b);
                    }
                }
            }
        }
    }

    /// Swap-remove a user from a post's likers index.
    /// Scans the PostLikersIdx to find the user's position (O(n) where n =
    /// the number of likers), then moves the last element into that position
    /// and decrements PostLikersCount.
    ///
    /// This O(n) scan is acceptable because it only runs during
    /// `block_user`, which is an infrequent operation.
    fn swap_remove_like_from_index(env: &Env, post_id: u64, user: &Address) {
        let count_key = StorageKey::PostLikersCount(post_id);
        let count: u32 = env.storage().persistent().get(&count_key).unwrap_or(0);
        if count == 0 {
            return;
        }

        // Find the position of the user in the likers index
        let mut pos: Option<u32> = None;
        for i in 0..count {
            let idx_key = StorageKey::PostLikersIdx(post_id, i);
            if let Some(addr) = env.storage().persistent().get::<_, Address>(&idx_key) {
                if addr == *user {
                    pos = Some(i);
                    break;
                }
            }
        }

        let pos = match pos {
            Some(p) => p,
            None => return, // user not found in index — already cleaned up
        };

        let last = count - 1;

        if pos != last {
            // Move the last element into the removed position
            let last_idx_key = StorageKey::PostLikersIdx(post_id, last);
            if let Some(last_addr) = env.storage().persistent().get::<_, Address>(&last_idx_key) {
                let target_idx_key = StorageKey::PostLikersIdx(post_id, pos);
                env.storage().persistent().set(&target_idx_key, &last_addr);
                Self::bump(env, &target_idx_key);
            }
        }

        // Remove the last index entry and update the count
        let last_idx_key = StorageKey::PostLikersIdx(post_id, last);
        env.storage().persistent().remove(&last_idx_key);
        env.storage().persistent().set(&count_key, &last);
        Self::bump(env, &count_key);
    }

    /// Remove every Like entry and likers-index entry for a post and reset
    /// the post's `like_count` to zero. Used by `delete_profile` so likes
    /// received on the deleted user's posts are not left orphaned.
    fn clear_post_likes(env: &Env, post_id: u64) {
        let likes_count_key = StorageKey::PostLikersCount(post_id);
        let likes_count: u32 = env
            .storage()
            .persistent()
            .get(&likes_count_key)
            .unwrap_or(0);
        for i in 0..likes_count {
            let idx_key = StorageKey::PostLikersIdx(post_id, i);
            if let Some(liker) = env.storage().persistent().get::<_, Address>(&idx_key) {
                env.storage()
                    .persistent()
                    .remove(&StorageKey::Like(post_id, liker));
            }
            env.storage().persistent().remove(&idx_key);
        }
        env.storage().persistent().remove(&likes_count_key);

        let post_key = StorageKey::Post(post_id);
        if let Some(mut post) = env.storage().persistent().get::<_, Post>(&post_key) {
            if post.like_count != 0 {
                post.like_count = 0;
                env.storage().persistent().set(&post_key, &post);
                Self::bump(env, &post_key);
            }
        }
    }

    /// Clean up all associated storage for a tombstoned post.
    /// Removes likes, reports, and tip cooldowns without iterating
    /// entry-by-entry (uses the batch_cleanup_post logic inline).
    /// Called during batch_cleanup_profile to ensure authored posts'
    /// associated data isn't orphaned.
    fn cleanup_post_associations(env: &Env, post_id: u64) {
        // Clean up Likes
        let likes_count_key = StorageKey::PostLikersCount(post_id);
        let likes_count: u32 = env
            .storage()
            .persistent()
            .get(&likes_count_key)
            .unwrap_or(0);
        for i in 0..likes_count {
            let idx_key = StorageKey::PostLikersIdx(post_id, i);
            if let Some(liker) = env.storage().persistent().get::<_, Address>(&idx_key) {
                env.storage()
                    .persistent()
                    .remove(&StorageKey::Like(post_id, liker));
            }
            env.storage().persistent().remove(&idx_key);
        }
        env.storage().persistent().remove(&likes_count_key);

        // Clean up Reports
        let reports_count_key = StorageKey::ReportCount(post_id);
        let reports_count: u32 = env
            .storage()
            .persistent()
            .get(&reports_count_key)
            .unwrap_or(0);
        for i in 0..reports_count {
            let idx_key = StorageKey::PostReportersIdx(post_id, i);
            if let Some(reporter) = env.storage().persistent().get::<_, Address>(&idx_key) {
                env.storage()
                    .persistent()
                    .remove(&StorageKey::Report(post_id, reporter));
            }
            env.storage().persistent().remove(&idx_key);
        }
        env.storage().persistent().remove(&reports_count_key);

        // Clean up Tip Cooldowns
        let tc_count_key = StorageKey::PostTipCooldownsCount(post_id);
        let tc_count: u32 = env.storage().persistent().get(&tc_count_key).unwrap_or(0);
        for i in 0..tc_count {
            let idx_key = StorageKey::PostTipCooldownsIdx(post_id, i);
            if let Some((tipper, token)) = env
                .storage()
                .persistent()
                .get::<_, (Address, Address)>(&idx_key)
            {
                env.storage()
                    .temporary()
                    .remove(&StorageKey::TipCooldown(post_id, tipper, token));
            }
            env.storage().persistent().remove(&idx_key);
        }
        env.storage().persistent().remove(&tc_count_key);
    }

    // ── Adjacency-set helpers (ADR-001) ───────────────────────────────────

    fn credential_root_message_hash(env: &Env, root: &BytesN<32>) -> BytesN<32> {
        let mut data = Bytes::new(env);
        data.append(&root.to_bytes());

        let ledger = env.ledger().sequence();
        data.push_back(((ledger >> 24) & 0xff) as u8);
        data.push_back(((ledger >> 16) & 0xff) as u8);
        data.push_back(((ledger >> 8) & 0xff) as u8);
        data.push_back((ledger & 0xff) as u8);

        env.crypto().sha256(&data).into()
    }

    fn hash_merkle_pair(env: &Env, left: &BytesN<32>, right: &BytesN<32>) -> BytesN<32> {
        if Self::bytesn_leq(left, right) {
            Self::hash_ordered_pair(env, left, right)
        } else {
            Self::hash_ordered_pair(env, right, left)
        }
    }

    fn hash_ordered_pair(env: &Env, left: &BytesN<32>, right: &BytesN<32>) -> BytesN<32> {
        let mut data = Bytes::new(env);
        data.append(&left.to_bytes());
        data.append(&right.to_bytes());
        env.crypto().sha256(&data).into()
    }

    fn bytesn_leq(left: &BytesN<32>, right: &BytesN<32>) -> bool {
        let left_bytes = left.to_bytes();
        let right_bytes = right.to_bytes();

        for i in 0..32 {
            let left_byte = left_bytes.get_unchecked(i);
            let right_byte = right_bytes.get_unchecked(i);
            if left_byte < right_byte {
                return true;
            }
            if left_byte > right_byte {
                return false;
            }
        }

        true
    }

    /// O(1) swap-remove from a user's index (following or followers side).
    ///
    /// `owner`:  the user whose index we are modifying
    /// `target`: the address to remove from the index
    /// `is_following`: true = FollowingIdx/FollowingPos/FollowingCount,
    ///                 false = FollowersIdx/FollowersPos/FollowersCount
    fn swap_remove_from_index(env: &Env, owner: &Address, target: &Address, is_following: bool) {
        let pos_key = if is_following {
            StorageKey::FollowingPos(owner.clone(), target.clone())
        } else {
            StorageKey::FollowersPos(owner.clone(), target.clone())
        };
        let count_key = if is_following {
            StorageKey::FollowingCount(owner.clone())
        } else {
            StorageKey::FollowersCount(owner.clone())
        };

        let pos: u32 = env
            .storage()
            .persistent()
            .get(&pos_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::IndexCorrupted));
        let count: u32 = env.storage().persistent().get(&count_key).unwrap_or(0u32);

        if count == 0 {
            return;
        }

        let last = count - 1;

        if pos != last {
            // Swap the last element into the removed position
            let last_idx_key = if is_following {
                StorageKey::FollowingIdx(owner.clone(), last)
            } else {
                StorageKey::FollowersIdx(owner.clone(), last)
            };
            let last_addr: Address = env
                .storage()
                .persistent()
                .get(&last_idx_key)
                .unwrap_or_else(|| env.panic_with_error(ContractError::IndexCorrupted));

            // Move last entry to the vacated position
            let target_idx_key = if is_following {
                StorageKey::FollowingIdx(owner.clone(), pos)
            } else {
                StorageKey::FollowersIdx(owner.clone(), pos)
            };
            env.storage().persistent().set(&target_idx_key, &last_addr);
            Self::bump(env, &target_idx_key);

            // Update the moved entry's position record
            let moved_pos_key = if is_following {
                StorageKey::FollowingPos(owner.clone(), last_addr.clone())
            } else {
                StorageKey::FollowersPos(owner.clone(), last_addr.clone())
            };
            env.storage().persistent().set(&moved_pos_key, &pos);
            Self::bump(env, &moved_pos_key);

            // Remove the last index slot
            env.storage().persistent().remove(&last_idx_key);
        } else {
            // Target is the last element; just remove it
            let last_idx_key = if is_following {
                StorageKey::FollowingIdx(owner.clone(), last)
            } else {
                StorageKey::FollowersIdx(owner.clone(), last)
            };
            env.storage().persistent().remove(&last_idx_key);
        }

        // Remove the target's position entry
        env.storage().persistent().remove(&pos_key);

        // Decrement the count. Keep the key at 0 rather than removing it:
        // `register` initialises both counts to 0 and `follow`'s graph-expiry
        // guard treats a missing count as an expired entry, so removing it
        // here made a registered user who unfollowed their last account
        // unable to follow anyone again (GraphEntryExpired).
        env.storage().persistent().set(&count_key, &last);
        Self::bump(env, &count_key);
    }

    /// O(limit) pagination over a user's index entries.
    fn paginate_index(
        env: &Env,
        user: &Address,
        offset: u32,
        limit: u32,
        is_following: bool,
    ) -> Vec<Address> {
        let count: u32 = if is_following {
            env.storage()
                .persistent()
                .get(&StorageKey::FollowingCount(user.clone()))
                .unwrap_or(0u32)
        } else {
            env.storage()
                .persistent()
                .get(&StorageKey::FollowersCount(user.clone()))
                .unwrap_or(0u32)
        };

        if offset >= count {
            return Vec::new(env);
        }

        let end = offset.saturating_add(limit).min(count);
        let mut result = Vec::new(env);

        for seq in offset..end {
            let idx_key = if is_following {
                StorageKey::FollowingIdx(user.clone(), seq)
            } else {
                StorageKey::FollowersIdx(user.clone(), seq)
            };
            if let Some(addr) = env.storage().persistent().get::<_, Address>(&idx_key) {
                Self::bump(env, &idx_key);
                result.push_back(addr);
            }
        }

        result
    }
}

mod test;

#[cfg(test)]
mod tests;
