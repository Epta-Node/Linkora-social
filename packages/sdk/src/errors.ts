/**
 * Base class for all Linkora SDK errors.
 */
export class LinkoraError extends Error {
  constructor(
    message: string,
    public readonly code: string = "LINKORA_ERROR",
    public readonly details?: Record<string, unknown>,
    public readonly originalError?: unknown
  ) {
    super(message);
    this.name = this.constructor.name;
    // Set prototype explicitly to support instanceof checks in compiled environments.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Thrown when a requested resource (e.g. post, pool, or profile) does not exist on-chain.
 */
export class NotFoundError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "NOT_FOUND", details, originalError);
  }
}

/**
 * Thrown when the caller is unauthorized (e.g., trying to modify another user's post,
 * pool withdraw without being a pool admin, or trying to interact with a blocker).
 */
export class UnauthorizedError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "UNAUTHORIZED", details, originalError);
  }
}

/**
 * Thrown when the caller has insufficient funds or insufficient token allowance for operations.
 */
export class InsufficientBalanceError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "INSUFFICIENT_BALANCE", details, originalError);
  }
}

/**
 * Thrown when the tipping cooldown window is active.
 */
export class CooldownError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "COOLDOWN_ACTIVE", details, originalError);
  }
}

/**
 * Thrown when a mini-app manifest fails JSON schema validation.
 */
export class InvalidManifestError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "INVALID_MANIFEST", details, originalError);
  }
}

/**
 * Thrown when transaction simulation fails. Contains the full diagnostic event log.
 */
export class SimulationError extends LinkoraError {
  public error?: string;
  public hostError?: string;

  constructor(
    message: string,
    public readonly eventLog?: unknown,
    originalError?: unknown,
    error?: string,
    hostError?: string
  ) {
    super(message, "SIMULATION_FAILED", undefined, originalError);
    this.error = error;
    this.hostError = hostError;
  }
}

// ── New typed error classes (issue #785) ──────────────────────────────────────

/**
 * Thrown when input validation fails before any on-chain interaction.
 * Carries a machine-readable `code` and an optional `details` map
 * (e.g. `{ field: "username", constraint: "max_length" }`).
 */
export class ValidationError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "VALIDATION_ERROR", details, originalError);
  }
}

/**
 * @deprecated Use ValidationError instead. Kept as an alias for backward compatibility.
 */
export class InvalidInputError extends ValidationError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, details, originalError);
    // Override the hardcoded VALIDATION_ERROR code while preserving the prototype chain
    (this as unknown as { code: string }).code = "INVALID_INPUT";
  }
}

/**
 * Thrown on RPC / network-level failures (connection refused, timeout, non-200
 * HTTP responses from Soroban RPC, Horizon, or the relay).
 */
export class NetworkError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "NETWORK_ERROR", details, originalError);
  }
}

/**
 * Thrown when a wallet or hardware signer fails to produce a valid signature
 * (extension not found, user rejected, device disconnected, etc.).
 */
export class SigningError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "SIGNING_ERROR", details, originalError);
  }
}

/**
 * Thrown when an HTTP request exceeds the configured timeout.
 */
export class TimeoutError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "TIMEOUT", details, originalError);
  }
}

/**
 * Raised when every bounded retry attempt for an idempotent request has
 * failed (issue #1363). Carries the number of attempts made and the final
 * transport error as `originalError`.
 */
export class RetryExhaustedError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "RETRY_EXHAUSTED", details, originalError);
  }
}

/**
 * Thrown when an on-chain contract invocation fails (simulation error, contract
 * FAILED status, or a diagnostic trap returned by Soroban).
 */
export class ContractError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "CONTRACT_ERROR", details, originalError);
  }
}

/**
 * Thrown when the retry circuit breaker opens after too many consecutive
 * retryable failures. Signals that the transaction queue has been paused and
 * the RPC endpoint should be treated as unhealthy until it recovers.
 */
export class CircuitBreakerError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "CIRCUIT_OPEN", details, originalError);
  }
}

/**
 * Thrown when the deployed contract version or capability marker does not match SDK expectation.
 */
export class VersionMismatchError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "VERSION_MISMATCH", details, originalError);
  }
}

/**
 * Discriminated result type for on-chain read operations.
 * Callers can explicitly distinguish valid data, genuinely empty/absent data, and errors.
 */
export type ReadResult<T> =
  | { ok: true; value: T; absent?: false }
  | { ok: true; value: null; absent: true }
  | { ok: false; error: LinkoraError };

// ── Contract error codes ──────────────────────────────────────────────────────
//
// These numeric codes are the `#[repr(u32)]` discriminants of the on-chain
// `ContractError` enum in
// `packages/contracts/contracts/linkora-contracts/src/errors.rs`. Any new
// variant added there **must** be reflected here so that typed SDK errors
// surface to callers instead of the generic `ContractError` fallback. The
// `contract-error-codes` test fails when this enum drifts from the generated
// contract bindings.
//
// Codes 100–211 match the Rust enum exactly (issues #1679, #2021).

/**
 * Stable numeric codes of the on-chain `ContractError` enum. A failed
 * invocation surfaces as `Error(Contract, #<code>)`; {@link mapError} turns
 * it into the matching typed SDK error.
 */
export enum ContractErrorCode {
  AlreadyInitialized = 100,
  NotInitialized = 101,
  UsernameTaken = 102,
  UsernameTooShort = 103,
  UsernameTooLong = 104,
  ContentTooLong = 105,
  ContentEmpty = 106,
  Blocked = 107,
  NotBlocked = 108,
  Unauthorized = 109,
  PostNotFound = 110,
  ProfileNotFound = 111,
  PoolNotFound = 112,
  PoolExists = 113,
  InvalidThreshold = 114,
  /** Fewer valid signers than the pool's M-of-N threshold requires. */
  InsufficientSigners = 115,
  /** A signer address is not a member of the pool's admin set. */
  UnauthorizedSigner = 116,
  LowBalance = 117,
  WrongToken = 118,
  AlreadyPaused = 119,
  NotPaused = 120,
  ContractPaused = 121,
  AlreadyFollowing = 122,
  NotFollowing = 123,
  SelfInteractionNotAllowed = 124,
  InvalidAmount = 125,
  /** The per-tipper tip cooldown window is still active. */
  TipCooldownActive = 126,
  InvalidCooldown = 127,
  GraphEntryExpired = 128,
  /** Caller does not hold the role required for this entry-point. */
  UnauthorizedRole = 129,
  PoolAdminNotFound = 130,
  PoolAdminExists = 131,
  ProposalNotFound = 132,
  /** The proposal's vote window has closed; it can no longer be acted on. */
  ProposalExpired = 133,
  TimeLockNotExpired = 134,
  QuorumNotMet = 135,
  AlreadyVoted = 136,
  ReportNotFound = 137,
  InvalidVerdict = 138,
  InvalidPostId = 139,
  ZeroAddress = 140,
  CannotRemoveLastAdmin = 141,
  CannotRemoveLastUpgrader = 142,
  MathOverflow = 143,
  RateLimited = 144,
  NotPostAuthor = 145,
  InvalidRevealTime = 146,
  PostNotCommitted = 147,
  RevealTimeNotReached = 148,
  ContentHashMismatch = 149,
  NotDeleted = 150,
  InvalidPageLimit = 151,
  InvalidBatchSize = 152,
  InvalidReason = 153,
  TreasuryNotSet = 154,
  GateBalanceTooLow = 155,
  AlreadyMember = 156,
  DeadlineExpired = 157,
  DuplicateSigner = 158,
  SlippageExceeded = 159,
  InvalidBps = 160,
  GovernanceNotConfigured = 161,
  InvalidProposalValue = 162,
  MissingProposalAddress = 163,
  InvalidProposalMetadata = 164,
  InvalidProposalId = 165,
  ProposalNotActive = 166,
  NoVotesCast = 167,
  VetoWindowClosed = 168,
  OracleAlreadyRegistered = 169,
  OracleNotRegistered = 170,
  InvalidAttestationWindow = 171,
  AttestationReplayed = 172,
  InvalidWasmHash = 173,
  UpgradeHashMismatch = 174,
  UpgradeNotProposed = 175,
  AlreadyReported = 176,
  TooManyOpenReports = 177,
  InvalidReportExpiry = 178,
  ReportAlreadyResolved = 179,
  ReportNotExpired = 180,
  NoModerationDecision = 181,
  AppealWindowClosed = 182,
  AppealAlreadyFiled = 183,
  AppealNotFound = 184,
  AppealAlreadyResolved = 185,
  AppealsInProgress = 186,
  BondNotFound = 187,
  AmountExceedsBond = 188,
  VotingClosed = 189,
  VotingStillOpen = 190,
  PartyCannotVote = 191,
  NoVotingPower = 192,
  AppealNotResolved = 193,
  VoteNotFound = 194,
  VoteAlreadyWithdrawn = 195,
  AppealsNotConfigured = 196,
  CredentialAuthorityNotSet = 197,
  InvalidPublicKey = 198,
  InvalidCredentialRoot = 199,
  ProofTooDeep = 200,
  EpochStillActive = 201,
  InvalidSignature = 202,
  InvalidUsernameFormat = 203,
  UsernameReserved = 204,
  EmptyList = 205,
  TooManyPoolAdmins = 206,
  InvalidQuorum = 207,
  InvalidQuorumFloor = 208,
  InvalidTimeLock = 209,
  InvalidVoteWindow = 210,
  IndexCorrupted = 211,
}

/**
 * Human-readable message for every {@link ContractErrorCode}, mirroring
 * `ContractError::message()` in the contract and the error table in
 * `docs/CONTRACT_API.md`.
 */
export const CONTRACT_ERROR_MESSAGES: Readonly<Record<ContractErrorCode, string>> = {
  [ContractErrorCode.AlreadyInitialized]: "contract already initialized",
  [ContractErrorCode.NotInitialized]: "contract not initialized",
  [ContractErrorCode.UsernameTaken]: "username taken",
  [ContractErrorCode.UsernameTooShort]: "username must be at least 3 characters",
  [ContractErrorCode.UsernameTooLong]: "username must be at most 32 characters",
  [ContractErrorCode.ContentTooLong]: "content must be at most 280 characters",
  [ContractErrorCode.ContentEmpty]: "content cannot be empty",
  [ContractErrorCode.Blocked]: "blocked",
  [ContractErrorCode.NotBlocked]: "user is not blocked",
  [ContractErrorCode.Unauthorized]: "unauthorized",
  [ContractErrorCode.PostNotFound]: "post not found",
  [ContractErrorCode.ProfileNotFound]: "profile not found",
  [ContractErrorCode.PoolNotFound]: "pool not found",
  [ContractErrorCode.PoolExists]: "pool exists",
  [ContractErrorCode.InvalidThreshold]: "invalid threshold",
  [ContractErrorCode.InsufficientSigners]: "insufficient signers",
  [ContractErrorCode.UnauthorizedSigner]: "unauthorized signer",
  [ContractErrorCode.LowBalance]: "low balance",
  [ContractErrorCode.WrongToken]: "wrong token",
  [ContractErrorCode.AlreadyPaused]: "already paused",
  [ContractErrorCode.NotPaused]: "not paused",
  [ContractErrorCode.ContractPaused]: "contract is paused",
  [ContractErrorCode.AlreadyFollowing]: "already following",
  [ContractErrorCode.NotFollowing]: "not following",
  [ContractErrorCode.SelfInteractionNotAllowed]: "self interaction not allowed",
  [ContractErrorCode.InvalidAmount]: "invalid amount",
  [ContractErrorCode.TipCooldownActive]: "tip cooldown not expired",
  [ContractErrorCode.InvalidCooldown]: "invalid cooldown",
  [ContractErrorCode.GraphEntryExpired]: "graph entry expired - pay rent",
  [ContractErrorCode.UnauthorizedRole]: "role required",
  [ContractErrorCode.PoolAdminNotFound]: "pool admin not found",
  [ContractErrorCode.PoolAdminExists]: "pool admin already exists",
  [ContractErrorCode.ProposalNotFound]: "proposal not found",
  [ContractErrorCode.ProposalExpired]: "proposal has expired",
  [ContractErrorCode.TimeLockNotExpired]: "time-lock not expired",
  [ContractErrorCode.QuorumNotMet]: "quorum not met",
  [ContractErrorCode.AlreadyVoted]: "already voted",
  [ContractErrorCode.ReportNotFound]: "report not found",
  [ContractErrorCode.InvalidVerdict]: "verdict must be upheld or dismissed",
  [ContractErrorCode.InvalidPostId]: "post id must be positive",
  [ContractErrorCode.ZeroAddress]: "address must not be the zero address",
  [ContractErrorCode.CannotRemoveLastAdmin]: "cannot revoke last admin",
  [ContractErrorCode.CannotRemoveLastUpgrader]: "cannot revoke last upgrader",
  [ContractErrorCode.MathOverflow]: "arithmetic overflow",
  [ContractErrorCode.RateLimited]: "rate limited",
  [ContractErrorCode.NotPostAuthor]: "only the post author can do this",
  [ContractErrorCode.InvalidRevealTime]: "reveal time must be in the future",
  [ContractErrorCode.PostNotCommitted]: "post is not committed",
  [ContractErrorCode.RevealTimeNotReached]: "reveal time not reached",
  [ContractErrorCode.ContentHashMismatch]: "content hash mismatch",
  [ContractErrorCode.NotDeleted]: "entry is not deleted",
  [ContractErrorCode.InvalidPageLimit]: "limit must be between 1 and 50",
  [ContractErrorCode.InvalidBatchSize]: "invalid batch size",
  [ContractErrorCode.InvalidReason]: "invalid reason length",
  [ContractErrorCode.TreasuryNotSet]: "treasury not set",
  [ContractErrorCode.GateBalanceTooLow]: "insufficient balance for pool entry",
  [ContractErrorCode.AlreadyMember]: "already a member",
  [ContractErrorCode.DeadlineExpired]: "deadline expired",
  [ContractErrorCode.DuplicateSigner]: "signers must not contain duplicate addresses",
  [ContractErrorCode.SlippageExceeded]: "slippage exceeded",
  [ContractErrorCode.InvalidBps]: "basis points out of range",
  [ContractErrorCode.GovernanceNotConfigured]: "governance not configured",
  [ContractErrorCode.InvalidProposalValue]: "proposal value out of range",
  [ContractErrorCode.MissingProposalAddress]: "treasury proposals require new_address",
  [ContractErrorCode.InvalidProposalMetadata]: "invalid proposal metadata",
  [ContractErrorCode.InvalidProposalId]: "proposal id must be positive",
  [ContractErrorCode.ProposalNotActive]: "proposal not active",
  [ContractErrorCode.NoVotesCast]: "no votes cast",
  [ContractErrorCode.VetoWindowClosed]: "veto only during time-lock window",
  [ContractErrorCode.OracleAlreadyRegistered]: "oracle already registered; use rotate_oracle",
  [ContractErrorCode.OracleNotRegistered]: "oracle not registered",
  [ContractErrorCode.InvalidAttestationWindow]: "attestation outside time window",
  [ContractErrorCode.AttestationReplayed]: "attestation already submitted",
  [ContractErrorCode.InvalidWasmHash]: "wasm hash must not be empty",
  [ContractErrorCode.UpgradeHashMismatch]: "wasm hash does not match proposed hash",
  [ContractErrorCode.UpgradeNotProposed]: "no upgrade proposal found",
  [ContractErrorCode.AlreadyReported]: "already reported",
  [ContractErrorCode.TooManyOpenReports]: "open reports limit reached",
  [ContractErrorCode.InvalidReportExpiry]: "report expiry must be positive",
  [ContractErrorCode.ReportAlreadyResolved]: "report already resolved",
  [ContractErrorCode.ReportNotExpired]: "report has not expired",
  [ContractErrorCode.NoModerationDecision]: "no moderation decision to appeal",
  [ContractErrorCode.AppealWindowClosed]: "appeal window has closed",
  [ContractErrorCode.AppealAlreadyFiled]: "appeal already filed",
  [ContractErrorCode.AppealNotFound]: "appeal not found",
  [ContractErrorCode.AppealAlreadyResolved]: "appeal already resolved",
  [ContractErrorCode.AppealsInProgress]: "moderator has appeals in progress",
  [ContractErrorCode.BondNotFound]: "no moderator bond",
  [ContractErrorCode.AmountExceedsBond]: "amount exceeds bond",
  [ContractErrorCode.VotingClosed]: "voting period has ended",
  [ContractErrorCode.VotingStillOpen]: "voting period still open",
  [ContractErrorCode.PartyCannotVote]: "parties to the appeal cannot vote",
  [ContractErrorCode.NoVotingPower]: "only governance token holders can vote",
  [ContractErrorCode.AppealNotResolved]: "appeal not resolved yet",
  [ContractErrorCode.VoteNotFound]: "no vote to withdraw",
  [ContractErrorCode.VoteAlreadyWithdrawn]: "vote already withdrawn",
  [ContractErrorCode.AppealsNotConfigured]: "appeal voting not configured",
  [ContractErrorCode.CredentialAuthorityNotSet]: "credential authority not set",
  [ContractErrorCode.InvalidPublicKey]: "public key must not be all-zero",
  [ContractErrorCode.InvalidCredentialRoot]: "credential root must not be all-zero",
  [ContractErrorCode.ProofTooDeep]: "credential proof exceeds the maximum supported depth",
  [ContractErrorCode.EpochStillActive]: "credential epoch is still active",
  [ContractErrorCode.InvalidSignature]: "signature must not be all-zero",
  [ContractErrorCode.InvalidUsernameFormat]:
    "username must start with a letter and contain only letters, digits and underscores",
  [ContractErrorCode.UsernameReserved]: "username is reserved",
  [ContractErrorCode.EmptyList]: "list cannot be empty",
  [ContractErrorCode.TooManyPoolAdmins]: "too many pool admins",
  [ContractErrorCode.InvalidQuorum]: "quorum out of range",
  [ContractErrorCode.InvalidQuorumFloor]: "invalid quorum floor",
  [ContractErrorCode.InvalidTimeLock]: "time-lock out of range",
  [ContractErrorCode.InvalidVoteWindow]: "vote window must be positive",
  [ContractErrorCode.IndexCorrupted]: "storage index entry missing",
};

type ErrorConstructor = new (
  message: string,
  details?: Record<string, unknown>,
  originalError?: unknown
) => LinkoraError;

const errorCodeRegistry: Map<ContractErrorCode, ErrorConstructor> = new Map([
  [ContractErrorCode.AlreadyInitialized, ContractError],
  [ContractErrorCode.NotInitialized, ContractError],
  [ContractErrorCode.UsernameTaken, ValidationError],
  [ContractErrorCode.UsernameTooShort, ValidationError],
  [ContractErrorCode.UsernameTooLong, ValidationError],
  [ContractErrorCode.ContentTooLong, ValidationError],
  [ContractErrorCode.ContentEmpty, ValidationError],
  [ContractErrorCode.Blocked, UnauthorizedError],
  [ContractErrorCode.NotBlocked, ValidationError],
  [ContractErrorCode.Unauthorized, UnauthorizedError],
  [ContractErrorCode.PostNotFound, NotFoundError],
  [ContractErrorCode.ProfileNotFound, NotFoundError],
  [ContractErrorCode.PoolNotFound, NotFoundError],
  [ContractErrorCode.PoolExists, ContractError],
  [ContractErrorCode.InvalidThreshold, ValidationError],
  [ContractErrorCode.InsufficientSigners, UnauthorizedError],
  [ContractErrorCode.UnauthorizedSigner, UnauthorizedError],
  [ContractErrorCode.LowBalance, InsufficientBalanceError],
  [ContractErrorCode.WrongToken, ValidationError],
  [ContractErrorCode.AlreadyPaused, ContractError],
  [ContractErrorCode.NotPaused, ContractError],
  [ContractErrorCode.ContractPaused, ContractError],
  [ContractErrorCode.AlreadyFollowing, ValidationError],
  [ContractErrorCode.NotFollowing, ValidationError],
  [ContractErrorCode.SelfInteractionNotAllowed, ValidationError],
  [ContractErrorCode.InvalidAmount, ValidationError],
  [ContractErrorCode.TipCooldownActive, CooldownError],
  [ContractErrorCode.InvalidCooldown, ValidationError],
  [ContractErrorCode.GraphEntryExpired, ContractError],
  [ContractErrorCode.UnauthorizedRole, UnauthorizedError],
  [ContractErrorCode.PoolAdminNotFound, NotFoundError],
  [ContractErrorCode.PoolAdminExists, ContractError],
  [ContractErrorCode.ProposalNotFound, NotFoundError],
  [ContractErrorCode.ProposalExpired, ContractError],
  [ContractErrorCode.TimeLockNotExpired, ContractError],
  [ContractErrorCode.QuorumNotMet, ContractError],
  [ContractErrorCode.AlreadyVoted, ContractError],
  [ContractErrorCode.ReportNotFound, NotFoundError],
  [ContractErrorCode.InvalidVerdict, ValidationError],
  [ContractErrorCode.InvalidPostId, ValidationError],
  [ContractErrorCode.ZeroAddress, ValidationError],
  [ContractErrorCode.CannotRemoveLastAdmin, UnauthorizedError],
  [ContractErrorCode.CannotRemoveLastUpgrader, UnauthorizedError],
  [ContractErrorCode.MathOverflow, ValidationError],
  [ContractErrorCode.RateLimited, CooldownError],
  [ContractErrorCode.NotPostAuthor, UnauthorizedError],
  [ContractErrorCode.InvalidRevealTime, ValidationError],
  [ContractErrorCode.PostNotCommitted, NotFoundError],
  [ContractErrorCode.RevealTimeNotReached, CooldownError],
  [ContractErrorCode.ContentHashMismatch, ValidationError],
  [ContractErrorCode.NotDeleted, ContractError],
  [ContractErrorCode.InvalidPageLimit, ValidationError],
  [ContractErrorCode.InvalidBatchSize, ValidationError],
  [ContractErrorCode.InvalidReason, ValidationError],
  [ContractErrorCode.TreasuryNotSet, ContractError],
  [ContractErrorCode.GateBalanceTooLow, InsufficientBalanceError],
  [ContractErrorCode.AlreadyMember, ContractError],
  [ContractErrorCode.DeadlineExpired, ValidationError],
  [ContractErrorCode.DuplicateSigner, ValidationError],
  [ContractErrorCode.SlippageExceeded, ContractError],
  [ContractErrorCode.InvalidBps, ValidationError],
  [ContractErrorCode.GovernanceNotConfigured, ContractError],
  [ContractErrorCode.InvalidProposalValue, ValidationError],
  [ContractErrorCode.MissingProposalAddress, ValidationError],
  [ContractErrorCode.InvalidProposalMetadata, ValidationError],
  [ContractErrorCode.InvalidProposalId, ValidationError],
  [ContractErrorCode.ProposalNotActive, ContractError],
  [ContractErrorCode.NoVotesCast, ContractError],
  [ContractErrorCode.VetoWindowClosed, ContractError],
  [ContractErrorCode.OracleAlreadyRegistered, ContractError],
  [ContractErrorCode.OracleNotRegistered, NotFoundError],
  [ContractErrorCode.InvalidAttestationWindow, ValidationError],
  [ContractErrorCode.AttestationReplayed, ContractError],
  [ContractErrorCode.InvalidWasmHash, ValidationError],
  [ContractErrorCode.UpgradeHashMismatch, ValidationError],
  [ContractErrorCode.UpgradeNotProposed, NotFoundError],
  [ContractErrorCode.AlreadyReported, ContractError],
  [ContractErrorCode.TooManyOpenReports, ContractError],
  [ContractErrorCode.InvalidReportExpiry, ValidationError],
  [ContractErrorCode.ReportAlreadyResolved, ContractError],
  [ContractErrorCode.ReportNotExpired, CooldownError],
  [ContractErrorCode.NoModerationDecision, NotFoundError],
  [ContractErrorCode.AppealWindowClosed, ContractError],
  [ContractErrorCode.AppealAlreadyFiled, ContractError],
  [ContractErrorCode.AppealNotFound, NotFoundError],
  [ContractErrorCode.AppealAlreadyResolved, ContractError],
  [ContractErrorCode.AppealsInProgress, ContractError],
  [ContractErrorCode.BondNotFound, NotFoundError],
  [ContractErrorCode.AmountExceedsBond, InsufficientBalanceError],
  [ContractErrorCode.VotingClosed, ContractError],
  [ContractErrorCode.VotingStillOpen, CooldownError],
  [ContractErrorCode.PartyCannotVote, UnauthorizedError],
  [ContractErrorCode.NoVotingPower, UnauthorizedError],
  [ContractErrorCode.AppealNotResolved, ContractError],
  [ContractErrorCode.VoteNotFound, NotFoundError],
  [ContractErrorCode.VoteAlreadyWithdrawn, ContractError],
  [ContractErrorCode.AppealsNotConfigured, ContractError],
  [ContractErrorCode.CredentialAuthorityNotSet, ContractError],
  [ContractErrorCode.InvalidPublicKey, ValidationError],
  [ContractErrorCode.InvalidCredentialRoot, ValidationError],
  [ContractErrorCode.ProofTooDeep, ValidationError],
  [ContractErrorCode.EpochStillActive, ContractError],
  [ContractErrorCode.InvalidSignature, ValidationError],
  [ContractErrorCode.InvalidUsernameFormat, ValidationError],
  [ContractErrorCode.UsernameReserved, ValidationError],
  [ContractErrorCode.EmptyList, ValidationError],
  [ContractErrorCode.TooManyPoolAdmins, ValidationError],
  [ContractErrorCode.InvalidQuorum, ValidationError],
  [ContractErrorCode.InvalidQuorumFloor, ValidationError],
  [ContractErrorCode.InvalidTimeLock, ValidationError],
  [ContractErrorCode.InvalidVoteWindow, ValidationError],
  [ContractErrorCode.IndexCorrupted, ContractError],
]);

const CONTRACT_ERROR_PATTERN = /Error\(Contract, #(\d+)\)/;

/**
 * Extract the contract error code from a host error such as
 * `HostError: Error(Contract, #143)` (the shape simulation and submission
 * failures report), or from a numeric `code` property.
 *
 * @returns the numeric code, or `null` when `err` carries no contract error.
 */
export function contractErrorCodeOf(err: unknown): number | null {
  if (typeof err === "object" && err !== null) {
    const code = (err as Record<string, unknown>).code;
    if (typeof code === "number") return code;
  }
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const match = CONTRACT_ERROR_PATTERN.exec(msg);
  return match ? Number(match[1]) : null;
}

/**
 * Structured info extracted from a contract revert/error payload.
 */
export interface ContractErrorInfo {
  /** Numeric contract error code when present. */
  code: number | null;
  /** Known enum name for the code, when mapped. */
  name?: string;
  /** Human-readable message for the code, when mapped. */
  message?: string;
  /** Original raw message/payload when available. */
  raw?: string;
}

/**
 * Inspect an unknown error and extract contract error code information.
 * Returns code info even for unmapped/unknown contract codes.
 */
export function inspectContractError(err: unknown): ContractErrorInfo {
  const code = contractErrorCodeOf(err);
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : undefined;
  if (code === null) return { code: null, raw };
  const name = ContractErrorCode[code as ContractErrorCode];
  const message = CONTRACT_ERROR_MESSAGES[code as ContractErrorCode];
  return { code, name, message, raw };
}

/**
 * Typed error surfaced when a Soroban contract invocation reverts with a
 * stable `Error(Contract, #<code>)` code.
 */
export class ContractRevertError extends ContractError {
  public readonly contractCode: number;
  public readonly contractErrorName?: string;

  constructor(
    message: string,
    contractCode: number,
    details?: Record<string, unknown>,
    originalError?: unknown
  ) {
    super(message, { contractErrorCode: contractCode, ...details }, originalError);
    this.contractCode = contractCode;
    const name = ContractErrorCode[contractCode as ContractErrorCode];
    if (name) this.contractErrorName = name;
  }
}

function tryMapByErrorCode(err: unknown): LinkoraError | null {
  const code = contractErrorCodeOf(err);
  if (code === null) return null;

  const Ctor = errorCodeRegistry.get(code as ContractErrorCode);
  const readable = CONTRACT_ERROR_MESSAGES[code as ContractErrorCode];
  const name = ContractErrorCode[code as ContractErrorCode];
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : undefined;

  if (!Ctor) {
    return new ContractRevertError(
      readable ?? `Contract reverted with unknown error code #${code}`,
      code,
      {
        contractError: name,
        raw,
        unmapped: true,
      },
      err
    );
  }

  // Preserve specific typed class but ensure code/message/details are present.
  const mapped = new Ctor(
    readable ?? `Contract error #${code}`,
    { contractErrorCode: code, contractError: name, raw },
    err
  );
  // Attach numeric code for programmatic inspection on all mapped errors.
  (mapped as unknown as { contractCode?: number }).contractCode = code;
  if (name) (mapped as unknown as { contractErrorName?: string }).contractErrorName = name;
  return mapped;
}

// ── Transport / network error detection ───────────────────────────────────

/**
 * Error codes that indicate a transport / connectivity failure. Matches Node's
 * `errno` socket codes (thrown by undici/axios when an RPC or Horizon endpoint
 * is unreachable or times out) and the browser `fetch` error codes. These are
 * surfaced as the `code` property on `AxiosError` / `TypeError` instances that
 * `@stellar/stellar-sdk` propagates verbatim when the network is unavailable.
 */
const NETWORK_ERROR_CODE =
  /^(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ENETDOWN|ENETUNREACH|EHOSTUNREACH|EADDRINUSE|EADDRNOTAVAIL|EPIPE|EPROTO|ECANCELED|ERR_NETWORK|ERR_HTTP_REQUEST_TIMEOUT|ERR_ABORTED)(?:\s|$)/i;

/**
 * Transport-specific markers used to recognize a connectivity failure from the
 * error message (and its `cause` chain) without hijacking unrelated contract,
 * validation or signing messages.
 */
const NETWORK_MESSAGE_PATTERN =
  /ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|ENETDOWN|fetch failed|load failed|network error|net::ERR_|unreachable/i;

/**
 * Walk the `cause` chain (Node 16.9+/undici wrap the real socket error as
 * `TypeError: fetch failed → cause: Error: connect ECONNREFUSED …`) so the
 * underlying transport signal is not lost when only the wrapper is inspected.
 */
function collectCauseMessages(err: unknown): string[] {
  const messages: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current && typeof current === "object" && depth < 10; depth += 1) {
    if (current instanceof Error && current.message) {
      messages.push(current.message);
    }
    const next = (current as { cause?: unknown }).cause;
    if (!next || next === current) break;
    current = next;
  }
  return messages;
}

/**
 * Map transport-level failures thrown by `rpc.Server` / http calls when the
 * RPC is unreachable (ECONNREFUSED, timeouts, DNS failures) into a typed
 * {@link NetworkError} so callers of simulate/prepareTransaction can classify
 * them instead of receiving the raw socket error.
 */
function tryMapTransportError(err: unknown): NetworkError | null {
  if (typeof err !== "object" || err === null) return null;

  // String `code` fields (axios `errno` codes, undici/Node socket codes).
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && NETWORK_ERROR_CODE.test(code)) {
    return new NetworkError(
      err instanceof Error ? err.message : code,
      { code, cause: collectCauseMessages(err) } as Record<string, unknown>,
      err
    );
  }

  // Message-only transport signals, searched across the whole `cause` chain.
  const chainMessages = collectCauseMessages(err);
  const text = chainMessages.join("\n");
  if (NETWORK_MESSAGE_PATTERN.test(text)) {
    return new NetworkError(
      err instanceof Error ? err.message : (chainMessages[chainMessages.length - 1] ?? text),
      undefined,
      err
    );
  }

  return null;
}

function mapByRegex(msg: string, err: unknown): LinkoraError {
  if (/allowance|insufficient allowance/i.test(msg)) {
    return new InsufficientBalanceError(
      "Insufficient allowance to complete transaction.",
      undefined,
      err
    );
  }
  if (/balance|low balance|insufficient balance/i.test(msg)) {
    return new InsufficientBalanceError(
      "Insufficient account balance for this transaction.",
      undefined,
      err
    );
  }
  if (/unauthorized|not admin|only admin|only author/i.test(msg)) {
    return new UnauthorizedError(
      "Unauthorized operation. You do not have permission.",
      undefined,
      err
    );
  }
  if (/blocked/i.test(msg)) {
    return new UnauthorizedError("Operation rejected: user has blocked you.", undefined, err);
  }
  if (/overflow|underflow|division by zero|out of bounds/i.test(msg)) {
    return new ValidationError(
      `Contract math or bounds assertion failed: ${msg}`,
      { rawMessage: msg },
      err
    );
  }
  if (/assert!|assertion failed/i.test(msg)) {
    return new ValidationError(`Contract assertion failed: ${msg}`, { rawMessage: msg }, err);
  }
  if (/panic!\((?:.*)\)|contract panic|panic/i.test(msg)) {
    return new ContractError(`Contract panic: ${msg}`, { rawMessage: msg, unmapped: false }, err);
  }
  if (/sign|freighter|ledger|wallet/i.test(msg)) {
    return new SigningError(msg, undefined, err);
  }
  if (/not found|does not exist|MissingValue/i.test(msg)) {
    return new NotFoundError("The requested resource was not found.", undefined, err);
  }
  if (/cooldown/i.test(msg)) {
    return new CooldownError("Tipping cooldown has not expired yet.", undefined, err);
  }
  if (/invalid|too long|must be positive|cannot exceed/i.test(msg)) {
    return new ValidationError(`Invalid input parameters: ${msg}`, undefined, err);
  }
  if (/simulation failed|trap|contract error|host function|HostError/i.test(msg)) {
    return new ContractError(msg, { rawMessage: msg }, err);
  }
  if (
    /connection|network|timeout|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|ENETDOWN|fetch (?:failed|to connect)|load failed|net::ERR_|unreachable/i.test(
      msg
    )
  ) {
    return new NetworkError(msg, undefined, err);
  }

  // Preserve raw context for unmapped panics/errors for triage
  return new ContractError(msg, { rawMessage: msg, unmapped: true }, err);
}

/**
 * Normalise any error thrown while simulating, signing or submitting a
 * Linkora transaction into a typed {@link LinkoraError}.
 *
 * Resolution order: an existing {@link SimulationError} is returned as-is;
 * a stable contract code (`Error(Contract, #<code>)` or a numeric `code`
 * property) maps through {@link ContractErrorCode}; transport failures become
 * {@link NetworkError}; anything else falls back to message heuristics.
 *
 * @param err - The raw error (an `Error`, a host error string, or any value).
 * @returns The matching typed SDK error.
 */
export function mapError(err: unknown): LinkoraError {
  if (err instanceof SimulationError) {
    return err;
  }
  const codeMapped = tryMapByErrorCode(err);
  if (codeMapped) return codeMapped;

  const networkMapped = tryMapTransportError(err);
  if (networkMapped) return networkMapped;

  const msg = err instanceof Error ? err.message : String(err);
  return mapByRegex(msg, err);
}

/**
 * Thrown when importing a portable signed transaction fails: malformed
 * payload, tampered XDR (digest mismatch), wrong network, unsigned
 * envelope, or unparseable XDR (issue #1357).
 */
export class InvalidSignedTransactionError extends LinkoraError {
  constructor(message: string, details?: Record<string, unknown>, originalError?: unknown) {
    super(message, "INVALID_SIGNED_TRANSACTION", details, originalError);
  }
}
