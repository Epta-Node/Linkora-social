//! Contract error codes: the single source of every failure the Linkora
//! contract can raise.
//!
//! Every guard in the contract aborts through
//! `env.panic_with_error(ContractError::X)` (usually via the
//! `require_with_error!` macro), so a failed invocation surfaces to callers as
//! `Error(Contract, #code)`. The codes are **stable**: a variant is never
//! renumbered or reused, and new variants are appended at the end. SDK
//! clients map the code to a typed error (`packages/sdk/src/errors.ts`)
//! without parsing any message text.
//!
//! The human-readable message for each code is available off-chain via
//! [`ContractError::message`] and is mirrored in the "Contract Error Codes"
//! table of `docs/CONTRACT_API.md` (code, message and trigger).
//!
//! `RentError::Expired` (code `1`) is kept separate for the storage-rent/TTL
//! guard path.
//!
//! # Code catalogue
//!
//! | Code | Variant                   | Message |
//! |------|---------------------------|---------|
//! | 100  | AlreadyInitialized        | contract already initialized |
//! | 101  | NotInitialized            | contract not initialized |
//! | 102  | UsernameTaken             | username taken |
//! | 103  | UsernameTooShort          | username must be at least 3 characters |
//! | 104  | UsernameTooLong           | username must be at most 32 characters |
//! | 105  | ContentTooLong            | content must be at most 280 characters |
//! | 106  | ContentEmpty              | content cannot be empty |
//! | 107  | Blocked                   | blocked |
//! | 108  | NotBlocked                | user is not blocked |
//! | 109  | Unauthorized              | unauthorized |
//! | 110  | PostNotFound              | post not found |
//! | 111  | ProfileNotFound           | profile not found |
//! | 112  | PoolNotFound              | pool not found |
//! | 113  | PoolExists                | pool exists |
//! | 114  | InvalidThreshold          | invalid threshold |
//! | 115  | InsufficientSigners       | insufficient signers |
//! | 116  | UnauthorizedSigner        | unauthorized signer |
//! | 117  | LowBalance                | low balance |
//! | 118  | WrongToken                | wrong token |
//! | 119  | AlreadyPaused             | already paused |
//! | 120  | NotPaused                 | not paused |
//! | 121  | ContractPaused            | contract is paused |
//! | 122  | AlreadyFollowing          | already following |
//! | 123  | NotFollowing              | not following |
//! | 124  | SelfInteractionNotAllowed | self interaction not allowed |
//! | 125  | InvalidAmount             | invalid amount |
//! | 126  | TipCooldownActive         | tip cooldown not expired |
//! | 127  | InvalidCooldown           | invalid cooldown |
//! | 128  | GraphEntryExpired         | graph entry expired - pay rent |
//! | 129  | UnauthorizedRole          | role required |
//! | 130  | PoolAdminNotFound         | pool admin not found |
//! | 131  | PoolAdminExists           | pool admin already exists |
//! | 132  | ProposalNotFound          | proposal not found |
//! | 133  | ProposalExpired           | proposal has expired |
//! | 134  | TimeLockNotExpired        | time-lock not expired |
//! | 135  | QuorumNotMet              | quorum not met |
//! | 136  | AlreadyVoted              | already voted |
//! | 137  | ReportNotFound            | report not found |
//! | 138  | InvalidVerdict            | verdict must be upheld or dismissed |
//! | 139  | InvalidPostId             | post id must be positive |
//! | 140  | ZeroAddress               | address must not be the zero address |
//! | 141  | CannotRemoveLastAdmin     | cannot revoke last admin |
//! | 142  | CannotRemoveLastUpgrader  | cannot revoke last upgrader |
//! | 143  | MathOverflow              | arithmetic overflow |
//! | 144  | RateLimited               | rate limited |
//! | 145  | NotPostAuthor             | only the post author can do this |
//! | 146  | InvalidRevealTime         | reveal time must be in the future |
//! | 147  | PostNotCommitted          | post is not committed |
//! | 148  | RevealTimeNotReached      | reveal time not reached |
//! | 149  | ContentHashMismatch       | content hash mismatch |
//! | 150  | NotDeleted                | entry is not deleted |
//! | 151  | InvalidPageLimit          | limit must be between 1 and 50 |
//! | 152  | InvalidBatchSize          | invalid batch size |
//! | 153  | InvalidReason             | invalid reason length |
//! | 154  | TreasuryNotSet            | treasury not set |
//! | 155  | GateBalanceTooLow         | insufficient balance for pool entry |
//! | 156  | AlreadyMember             | already a member |
//! | 157  | DeadlineExpired           | deadline expired |
//! | 158  | DuplicateSigner           | signers must not contain duplicate addresses |
//! | 159  | SlippageExceeded          | slippage exceeded |
//! | 160  | InvalidBps                | basis points out of range |
//! | 161  | GovernanceNotConfigured   | governance not configured |
//! | 162  | InvalidProposalValue      | proposal value out of range |
//! | 163  | MissingProposalAddress    | treasury proposals require new_address |
//! | 164  | InvalidProposalMetadata   | invalid proposal metadata |
//! | 165  | InvalidProposalId         | proposal id must be positive |
//! | 166  | ProposalNotActive         | proposal not active |
//! | 167  | NoVotesCast               | no votes cast |
//! | 168  | VetoWindowClosed          | veto only during time-lock window |
//! | 169  | OracleAlreadyRegistered   | oracle already registered; use rotate_oracle |
//! | 170  | OracleNotRegistered       | oracle not registered |
//! | 171  | InvalidAttestationWindow  | attestation outside time window |
//! | 172  | AttestationReplayed       | attestation already submitted |
//! | 173  | InvalidWasmHash           | wasm hash must not be empty |
//! | 174  | UpgradeHashMismatch       | wasm hash does not match proposed hash |
//! | 175  | UpgradeNotProposed        | no upgrade proposal found |
//! | 176  | AlreadyReported           | already reported |
//! | 177  | TooManyOpenReports        | open reports limit reached |
//! | 178  | InvalidReportExpiry       | report expiry must be positive |
//! | 179  | ReportAlreadyResolved     | report already resolved |
//! | 180  | ReportNotExpired          | report has not expired |
//! | 181  | NoModerationDecision      | no moderation decision to appeal |
//! | 182  | AppealWindowClosed        | appeal window has closed |
//! | 183  | AppealAlreadyFiled        | appeal already filed |
//! | 184  | AppealNotFound            | appeal not found |
//! | 185  | AppealAlreadyResolved     | appeal already resolved |
//! | 186  | AppealsInProgress         | moderator has appeals in progress |
//! | 187  | BondNotFound              | no moderator bond |
//! | 188  | AmountExceedsBond         | amount exceeds bond |
//! | 189  | VotingClosed              | voting period has ended |
//! | 190  | VotingStillOpen           | voting period still open |
//! | 191  | PartyCannotVote           | parties to the appeal cannot vote |
//! | 192  | NoVotingPower             | only governance token holders can vote |
//! | 193  | AppealNotResolved         | appeal not resolved yet |
//! | 194  | VoteNotFound              | no vote to withdraw |
//! | 195  | VoteAlreadyWithdrawn      | vote already withdrawn |
//! | 196  | AppealsNotConfigured      | appeal voting not configured |
//! | 197  | CredentialAuthorityNotSet | credential authority not set |
//! | 198  | InvalidPublicKey          | public key must not be all-zero |
//! | 199  | InvalidCredentialRoot     | credential root must not be all-zero |
//! | 200  | ProofTooDeep              | credential proof exceeds the maximum supported depth |
//! | 201  | EpochStillActive          | credential epoch is still active |
//! | 202  | InvalidSignature          | signature must not be all-zero |
//! | 203  | InvalidUsernameFormat     | username must start with a letter and contain only letters, digits and underscores |
//! | 204  | UsernameReserved          | username is reserved |
//! | 205  | EmptyList                 | list cannot be empty |
//! | 206  | TooManyPoolAdmins         | too many pool admins |
//! | 207  | InvalidQuorum             | quorum out of range |
//! | 208  | InvalidQuorumFloor        | invalid quorum floor |
//! | 209  | InvalidTimeLock           | time-lock out of range |
//! | 210  | InvalidVoteWindow         | vote window must be positive |
//! | 211  | IndexCorrupted            | storage index entry missing |
//! | 212  | BatchTotalMismatch        | batch amounts must sum to the deposit |
//! | 213  | PostNotEditable           | post cannot be edited |

use soroban_sdk::contracterror;

/// Storage-rent guard errors.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RentError {
    /// A social-graph or profile entry's TTL lapsed before the operation could
    /// bump it. The caller must pay rent or re-create the entry before retrying.
    Expired = 1,
}

/// Domain errors returned across the contract's public API.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ContractError {
    /// Contract already initialized.
    AlreadyInitialized = 100,
    /// Contract not initialized.
    NotInitialized = 101,
    /// Username taken.
    UsernameTaken = 102,
    /// Username must be at least 3 characters.
    UsernameTooShort = 103,
    /// Username must be at most 32 characters.
    UsernameTooLong = 104,
    /// Content must be at most 280 characters.
    ContentTooLong = 105,
    /// Content cannot be empty.
    ContentEmpty = 106,
    /// Blocked.
    Blocked = 107,
    /// User is not blocked.
    NotBlocked = 108,
    /// Unauthorized.
    Unauthorized = 109,
    /// Post not found.
    PostNotFound = 110,
    /// Profile not found.
    ProfileNotFound = 111,
    /// Pool not found.
    PoolNotFound = 112,
    /// Pool exists.
    PoolExists = 113,
    /// Invalid threshold.
    InvalidThreshold = 114,
    /// Insufficient signers.
    InsufficientSigners = 115,
    /// Unauthorized signer.
    UnauthorizedSigner = 116,
    /// Low balance.
    LowBalance = 117,
    /// Wrong token.
    WrongToken = 118,
    /// Already paused.
    AlreadyPaused = 119,
    /// Not paused.
    NotPaused = 120,
    /// Contract is paused.
    ContractPaused = 121,
    /// Already following.
    AlreadyFollowing = 122,
    /// Not following.
    NotFollowing = 123,
    /// Self interaction not allowed.
    SelfInteractionNotAllowed = 124,
    /// Invalid amount.
    InvalidAmount = 125,
    /// Tip cooldown not expired.
    TipCooldownActive = 126,
    /// Invalid cooldown.
    InvalidCooldown = 127,
    /// Graph entry expired - pay rent.
    GraphEntryExpired = 128,
    /// Role required.
    UnauthorizedRole = 129,
    /// Pool admin not found.
    PoolAdminNotFound = 130,
    /// Pool admin already exists.
    PoolAdminExists = 131,
    /// Proposal not found.
    ProposalNotFound = 132,
    /// Proposal has expired.
    ProposalExpired = 133,
    /// Time-lock not expired.
    TimeLockNotExpired = 134,
    /// Quorum not met.
    QuorumNotMet = 135,
    /// Already voted.
    AlreadyVoted = 136,
    /// Report not found.
    ReportNotFound = 137,
    /// Verdict must be upheld or dismissed.
    InvalidVerdict = 138,
    /// Post id must be positive.
    InvalidPostId = 139,
    /// Address must not be the zero address.
    ZeroAddress = 140,
    /// Cannot revoke last admin.
    CannotRemoveLastAdmin = 141,
    /// Cannot revoke last upgrader.
    CannotRemoveLastUpgrader = 142,
    /// Arithmetic overflow.
    MathOverflow = 143,
    /// Rate limited.
    RateLimited = 144,
    /// Only the post author can do this.
    NotPostAuthor = 145,
    /// Reveal time must be in the future.
    InvalidRevealTime = 146,
    /// Post is not committed.
    PostNotCommitted = 147,
    /// Reveal time not reached.
    RevealTimeNotReached = 148,
    /// Content hash mismatch.
    ContentHashMismatch = 149,
    /// Entry is not deleted.
    NotDeleted = 150,
    /// Limit must be between 1 and 50.
    InvalidPageLimit = 151,
    /// Invalid batch size.
    InvalidBatchSize = 152,
    /// Invalid reason length.
    InvalidReason = 153,
    /// Treasury not set.
    TreasuryNotSet = 154,
    /// Insufficient balance for pool entry.
    GateBalanceTooLow = 155,
    /// Already a member.
    AlreadyMember = 156,
    /// Deadline expired.
    DeadlineExpired = 157,
    /// Signers must not contain duplicate addresses.
    DuplicateSigner = 158,
    /// Slippage exceeded.
    SlippageExceeded = 159,
    /// Basis points out of range.
    InvalidBps = 160,
    /// Governance not configured.
    GovernanceNotConfigured = 161,
    /// Proposal value out of range.
    InvalidProposalValue = 162,
    /// Treasury proposals require new_address.
    MissingProposalAddress = 163,
    /// Invalid proposal metadata.
    InvalidProposalMetadata = 164,
    /// Proposal id must be positive.
    InvalidProposalId = 165,
    /// Proposal not active.
    ProposalNotActive = 166,
    /// No votes cast.
    NoVotesCast = 167,
    /// Veto only during time-lock window.
    VetoWindowClosed = 168,
    /// Oracle already registered; use rotate_oracle.
    OracleAlreadyRegistered = 169,
    /// Oracle not registered.
    OracleNotRegistered = 170,
    /// Attestation outside time window.
    InvalidAttestationWindow = 171,
    /// Attestation already submitted.
    AttestationReplayed = 172,
    /// Wasm hash must not be empty.
    InvalidWasmHash = 173,
    /// Wasm hash does not match proposed hash.
    UpgradeHashMismatch = 174,
    /// No upgrade proposal found.
    UpgradeNotProposed = 175,
    /// Already reported.
    AlreadyReported = 176,
    /// Open reports limit reached.
    TooManyOpenReports = 177,
    /// Report expiry must be positive.
    InvalidReportExpiry = 178,
    /// Report already resolved.
    ReportAlreadyResolved = 179,
    /// Report has not expired.
    ReportNotExpired = 180,
    /// No moderation decision to appeal.
    NoModerationDecision = 181,
    /// Appeal window has closed.
    AppealWindowClosed = 182,
    /// Appeal already filed.
    AppealAlreadyFiled = 183,
    /// Appeal not found.
    AppealNotFound = 184,
    /// Appeal already resolved.
    AppealAlreadyResolved = 185,
    /// Moderator has appeals in progress.
    AppealsInProgress = 186,
    /// No moderator bond.
    BondNotFound = 187,
    /// Amount exceeds bond.
    AmountExceedsBond = 188,
    /// Voting period has ended.
    VotingClosed = 189,
    /// Voting period still open.
    VotingStillOpen = 190,
    /// Parties to the appeal cannot vote.
    PartyCannotVote = 191,
    /// Only governance token holders can vote.
    NoVotingPower = 192,
    /// Appeal not resolved yet.
    AppealNotResolved = 193,
    /// No vote to withdraw.
    VoteNotFound = 194,
    /// Vote already withdrawn.
    VoteAlreadyWithdrawn = 195,
    /// Appeal voting not configured.
    AppealsNotConfigured = 196,
    /// Credential authority not set.
    CredentialAuthorityNotSet = 197,
    /// Public key must not be all-zero.
    InvalidPublicKey = 198,
    /// Credential root must not be all-zero.
    InvalidCredentialRoot = 199,
    /// Credential proof exceeds the maximum supported depth.
    ProofTooDeep = 200,
    /// Credential epoch is still active.
    EpochStillActive = 201,
    /// Signature must not be all-zero.
    InvalidSignature = 202,
    /// Username must start with a letter and contain only letters, digits and underscores.
    InvalidUsernameFormat = 203,
    /// Username is reserved.
    UsernameReserved = 204,
    /// List cannot be empty.
    EmptyList = 205,
    /// Too many pool admins.
    TooManyPoolAdmins = 206,
    /// Quorum out of range.
    InvalidQuorum = 207,
    /// Invalid quorum floor.
    InvalidQuorumFloor = 208,
    /// Time-lock out of range.
    InvalidTimeLock = 209,
    /// Vote window must be positive.
    InvalidVoteWindow = 210,
    /// Storage index entry missing.
    IndexCorrupted = 211,
    /// Batch amounts must sum to the deposit.
    BatchTotalMismatch = 212,
    /// Post cannot be edited (removed by moderation, or committed and not revealed).
    PostNotEditable = 213,
}

impl ContractError {
    /// Every variant, in code order. Used by tests and documentation checks.
    pub const ALL: &'static [ContractError] = &[
        ContractError::AlreadyInitialized,
        ContractError::NotInitialized,
        ContractError::UsernameTaken,
        ContractError::UsernameTooShort,
        ContractError::UsernameTooLong,
        ContractError::ContentTooLong,
        ContractError::ContentEmpty,
        ContractError::Blocked,
        ContractError::NotBlocked,
        ContractError::Unauthorized,
        ContractError::PostNotFound,
        ContractError::ProfileNotFound,
        ContractError::PoolNotFound,
        ContractError::PoolExists,
        ContractError::InvalidThreshold,
        ContractError::InsufficientSigners,
        ContractError::UnauthorizedSigner,
        ContractError::LowBalance,
        ContractError::WrongToken,
        ContractError::AlreadyPaused,
        ContractError::NotPaused,
        ContractError::ContractPaused,
        ContractError::AlreadyFollowing,
        ContractError::NotFollowing,
        ContractError::SelfInteractionNotAllowed,
        ContractError::InvalidAmount,
        ContractError::TipCooldownActive,
        ContractError::InvalidCooldown,
        ContractError::GraphEntryExpired,
        ContractError::UnauthorizedRole,
        ContractError::PoolAdminNotFound,
        ContractError::PoolAdminExists,
        ContractError::ProposalNotFound,
        ContractError::ProposalExpired,
        ContractError::TimeLockNotExpired,
        ContractError::QuorumNotMet,
        ContractError::AlreadyVoted,
        ContractError::ReportNotFound,
        ContractError::InvalidVerdict,
        ContractError::InvalidPostId,
        ContractError::ZeroAddress,
        ContractError::CannotRemoveLastAdmin,
        ContractError::CannotRemoveLastUpgrader,
        ContractError::MathOverflow,
        ContractError::RateLimited,
        ContractError::NotPostAuthor,
        ContractError::InvalidRevealTime,
        ContractError::PostNotCommitted,
        ContractError::RevealTimeNotReached,
        ContractError::ContentHashMismatch,
        ContractError::NotDeleted,
        ContractError::InvalidPageLimit,
        ContractError::InvalidBatchSize,
        ContractError::InvalidReason,
        ContractError::TreasuryNotSet,
        ContractError::GateBalanceTooLow,
        ContractError::AlreadyMember,
        ContractError::DeadlineExpired,
        ContractError::DuplicateSigner,
        ContractError::SlippageExceeded,
        ContractError::InvalidBps,
        ContractError::GovernanceNotConfigured,
        ContractError::InvalidProposalValue,
        ContractError::MissingProposalAddress,
        ContractError::InvalidProposalMetadata,
        ContractError::InvalidProposalId,
        ContractError::ProposalNotActive,
        ContractError::NoVotesCast,
        ContractError::VetoWindowClosed,
        ContractError::OracleAlreadyRegistered,
        ContractError::OracleNotRegistered,
        ContractError::InvalidAttestationWindow,
        ContractError::AttestationReplayed,
        ContractError::InvalidWasmHash,
        ContractError::UpgradeHashMismatch,
        ContractError::UpgradeNotProposed,
        ContractError::AlreadyReported,
        ContractError::TooManyOpenReports,
        ContractError::InvalidReportExpiry,
        ContractError::ReportAlreadyResolved,
        ContractError::ReportNotExpired,
        ContractError::NoModerationDecision,
        ContractError::AppealWindowClosed,
        ContractError::AppealAlreadyFiled,
        ContractError::AppealNotFound,
        ContractError::AppealAlreadyResolved,
        ContractError::AppealsInProgress,
        ContractError::BondNotFound,
        ContractError::AmountExceedsBond,
        ContractError::VotingClosed,
        ContractError::VotingStillOpen,
        ContractError::PartyCannotVote,
        ContractError::NoVotingPower,
        ContractError::AppealNotResolved,
        ContractError::VoteNotFound,
        ContractError::VoteAlreadyWithdrawn,
        ContractError::AppealsNotConfigured,
        ContractError::CredentialAuthorityNotSet,
        ContractError::InvalidPublicKey,
        ContractError::InvalidCredentialRoot,
        ContractError::ProofTooDeep,
        ContractError::EpochStillActive,
        ContractError::InvalidSignature,
        ContractError::InvalidUsernameFormat,
        ContractError::UsernameReserved,
        ContractError::EmptyList,
        ContractError::TooManyPoolAdmins,
        ContractError::InvalidQuorum,
        ContractError::InvalidQuorumFloor,
        ContractError::InvalidTimeLock,
        ContractError::InvalidVoteWindow,
        ContractError::IndexCorrupted,
        ContractError::BatchTotalMismatch,
        ContractError::PostNotEditable,
    ];

    /// Stable numeric code (the `#[repr(u32)]` discriminant).
    pub const fn code(self) -> u32 {
        self as u32
    }

    /// Human-readable message for the code. Not emitted on-chain (the host
    /// only carries the numeric code); provided for tests, tooling and docs.
    pub const fn message(self) -> &'static str {
        match self {
            ContractError::AlreadyInitialized => "contract already initialized",
            ContractError::NotInitialized => "contract not initialized",
            ContractError::UsernameTaken => "username taken",
            ContractError::UsernameTooShort => "username must be at least 3 characters",
            ContractError::UsernameTooLong => "username must be at most 32 characters",
            ContractError::ContentTooLong => "content must be at most 280 characters",
            ContractError::ContentEmpty => "content cannot be empty",
            ContractError::Blocked => "blocked",
            ContractError::NotBlocked => "user is not blocked",
            ContractError::Unauthorized => "unauthorized",
            ContractError::PostNotFound => "post not found",
            ContractError::ProfileNotFound => "profile not found",
            ContractError::PoolNotFound => "pool not found",
            ContractError::PoolExists => "pool exists",
            ContractError::InvalidThreshold => "invalid threshold",
            ContractError::InsufficientSigners => "insufficient signers",
            ContractError::UnauthorizedSigner => "unauthorized signer",
            ContractError::LowBalance => "low balance",
            ContractError::WrongToken => "wrong token",
            ContractError::AlreadyPaused => "already paused",
            ContractError::NotPaused => "not paused",
            ContractError::ContractPaused => "contract is paused",
            ContractError::AlreadyFollowing => "already following",
            ContractError::NotFollowing => "not following",
            ContractError::SelfInteractionNotAllowed => "self interaction not allowed",
            ContractError::InvalidAmount => "invalid amount",
            ContractError::TipCooldownActive => "tip cooldown not expired",
            ContractError::InvalidCooldown => "invalid cooldown",
            ContractError::GraphEntryExpired => "graph entry expired - pay rent",
            ContractError::UnauthorizedRole => "role required",
            ContractError::PoolAdminNotFound => "pool admin not found",
            ContractError::PoolAdminExists => "pool admin already exists",
            ContractError::ProposalNotFound => "proposal not found",
            ContractError::ProposalExpired => "proposal has expired",
            ContractError::TimeLockNotExpired => "time-lock not expired",
            ContractError::QuorumNotMet => "quorum not met",
            ContractError::AlreadyVoted => "already voted",
            ContractError::ReportNotFound => "report not found",
            ContractError::InvalidVerdict => "verdict must be upheld or dismissed",
            ContractError::InvalidPostId => "post id must be positive",
            ContractError::ZeroAddress => "address must not be the zero address",
            ContractError::CannotRemoveLastAdmin => "cannot revoke last admin",
            ContractError::CannotRemoveLastUpgrader => "cannot revoke last upgrader",
            ContractError::MathOverflow => "arithmetic overflow",
            ContractError::RateLimited => "rate limited",
            ContractError::NotPostAuthor => "only the post author can do this",
            ContractError::InvalidRevealTime => "reveal time must be in the future",
            ContractError::PostNotCommitted => "post is not committed",
            ContractError::RevealTimeNotReached => "reveal time not reached",
            ContractError::ContentHashMismatch => "content hash mismatch",
            ContractError::NotDeleted => "entry is not deleted",
            ContractError::InvalidPageLimit => "limit must be between 1 and 50",
            ContractError::InvalidBatchSize => "invalid batch size",
            ContractError::InvalidReason => "invalid reason length",
            ContractError::TreasuryNotSet => "treasury not set",
            ContractError::GateBalanceTooLow => "insufficient balance for pool entry",
            ContractError::AlreadyMember => "already a member",
            ContractError::DeadlineExpired => "deadline expired",
            ContractError::DuplicateSigner => "signers must not contain duplicate addresses",
            ContractError::SlippageExceeded => "slippage exceeded",
            ContractError::InvalidBps => "basis points out of range",
            ContractError::GovernanceNotConfigured => "governance not configured",
            ContractError::InvalidProposalValue => "proposal value out of range",
            ContractError::MissingProposalAddress => "treasury proposals require new_address",
            ContractError::InvalidProposalMetadata => "invalid proposal metadata",
            ContractError::InvalidProposalId => "proposal id must be positive",
            ContractError::ProposalNotActive => "proposal not active",
            ContractError::NoVotesCast => "no votes cast",
            ContractError::VetoWindowClosed => "veto only during time-lock window",
            ContractError::OracleAlreadyRegistered => {
                "oracle already registered; use rotate_oracle"
            }
            ContractError::OracleNotRegistered => "oracle not registered",
            ContractError::InvalidAttestationWindow => "attestation outside time window",
            ContractError::AttestationReplayed => "attestation already submitted",
            ContractError::InvalidWasmHash => "wasm hash must not be empty",
            ContractError::UpgradeHashMismatch => "wasm hash does not match proposed hash",
            ContractError::UpgradeNotProposed => "no upgrade proposal found",
            ContractError::AlreadyReported => "already reported",
            ContractError::TooManyOpenReports => "open reports limit reached",
            ContractError::InvalidReportExpiry => "report expiry must be positive",
            ContractError::ReportAlreadyResolved => "report already resolved",
            ContractError::ReportNotExpired => "report has not expired",
            ContractError::NoModerationDecision => "no moderation decision to appeal",
            ContractError::AppealWindowClosed => "appeal window has closed",
            ContractError::AppealAlreadyFiled => "appeal already filed",
            ContractError::AppealNotFound => "appeal not found",
            ContractError::AppealAlreadyResolved => "appeal already resolved",
            ContractError::AppealsInProgress => "moderator has appeals in progress",
            ContractError::BondNotFound => "no moderator bond",
            ContractError::AmountExceedsBond => "amount exceeds bond",
            ContractError::VotingClosed => "voting period has ended",
            ContractError::VotingStillOpen => "voting period still open",
            ContractError::PartyCannotVote => "parties to the appeal cannot vote",
            ContractError::NoVotingPower => "only governance token holders can vote",
            ContractError::AppealNotResolved => "appeal not resolved yet",
            ContractError::VoteNotFound => "no vote to withdraw",
            ContractError::VoteAlreadyWithdrawn => "vote already withdrawn",
            ContractError::AppealsNotConfigured => "appeal voting not configured",
            ContractError::CredentialAuthorityNotSet => "credential authority not set",
            ContractError::InvalidPublicKey => "public key must not be all-zero",
            ContractError::InvalidCredentialRoot => "credential root must not be all-zero",
            ContractError::ProofTooDeep => "credential proof exceeds the maximum supported depth",
            ContractError::EpochStillActive => "credential epoch is still active",
            ContractError::InvalidSignature => "signature must not be all-zero",
            ContractError::InvalidUsernameFormat => {
                "username must start with a letter and contain only letters, digits and underscores"
            }
            ContractError::UsernameReserved => "username is reserved",
            ContractError::EmptyList => "list cannot be empty",
            ContractError::TooManyPoolAdmins => "too many pool admins",
            ContractError::InvalidQuorum => "quorum out of range",
            ContractError::InvalidQuorumFloor => "invalid quorum floor",
            ContractError::InvalidTimeLock => "time-lock out of range",
            ContractError::InvalidVoteWindow => "vote window must be positive",
            ContractError::IndexCorrupted => "storage index entry missing",
            ContractError::BatchTotalMismatch => "batch amounts must sum to the deposit",
            ContractError::PostNotEditable => "post cannot be edited",
        }
    }
}
