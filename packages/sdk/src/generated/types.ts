// Hand-maintained legacy wrapper: `packages/codegen/generate.ts` no longer emits this file.
// Bindings generated from the contract ABI live in ./contracts/ (`pnpm codegen`).
/* eslint-disable */

// ── Enums ───────────────────────────────────────────────────

/** Lifecycle status of a governance proposal. */
export enum GovStatus {
  Active = "Active",
  Passed = "Passed",
  Executed = "Executed",
  Vetoed = "Vetoed",
  Failed = "Failed",
}

/** Contract storage key variants used by the Linkora contract. */
export enum StorageKey {
  Post = "Post",
  Profile = "Profile",
  Following = "Following",
  Followers = "Followers",
  Pool = "Pool",
  Like = "Like",
  AuthorPosts = "AuthorPosts",
  Blocks = "Blocks",
  UsernameIndex = "UsernameIndex",
  TipCooldown = "TipCooldown",
  Edge = "Edge",
  FollowingCount = "FollowingCount",
  FollowersCount = "FollowersCount",
  FollowingIdx = "FollowingIdx",
  FollowersIdx = "FollowersIdx",
  FollowingPos = "FollowingPos",
  FollowersPos = "FollowersPos",
  GraphMigrated = "GraphMigrated",
  DmPublicKey = "DmPublicKey",
  GovProposal = "GovProposal",
  GovVote = "GovVote",
  GovConfig = "GovConfig",
  GovProposalCount = "GovProposalCount",
}

/** Protocol parameter that a governance proposal can change. */
export enum GovParameter {
  FeeBps = "FeeBps",
  Treasury = "Treasury",
  TipCooldownWindow = "TipCooldownWindow",
  GovQuorum = "GovQuorum",
  GovTimeLock = "GovTimeLock",
  GovVoteWindow = "GovVoteWindow",
  ModerationSlashBps = "ModerationSlashBps",
}

/** Status of a pool withdrawal proposal. */
export enum ProposalStatus {
  Pending = "Pending",
  Executed = "Executed",
}

/** Moderation outcome of a post report. */
export enum ReportStatus {
  Pending = "Pending",
  Dismissed = "Dismissed",
  Upheld = "Upheld",
}

// ── Structs / Contract Types ───────────────────────────────

/** Multisig token pool: balance held in `token`, spendable with `threshold` admin signatures. */
export interface Pool {
  admins: string[];
  balance: bigint;
  threshold: number;
  token: string;
}

/** A published post with its like count and accumulated tips. */
export interface Post {
  author: string;
  content: string;
  id: bigint;
  like_count: bigint;
  timestamp: bigint;
  tip_total: bigint;
}

/** A commit-reveal post whose content hash is committed until `reveal_time`. */
export interface CommittedPost {
  author: string;
  content_hash: Uint8Array;
  post_id: bigint;
  reveal_time: bigint;
  timestamp: bigint;
}

/** A user profile: address, username and associated creator token. */
export interface Profile {
  address: string;
  creator_token: string;
  username: string;
}

/** A pool withdrawal proposal awaiting admin signatures. */
export interface Proposal {
  amount: bigint;
  id: bigint;
  pool_id: string;
  proposer: string;
  recipient: string;
  signers: string[];
  status: ProposalStatus;
}

/** Governance settings: quorum (with decay), time lock and voting window in ledgers. */
export interface GovConfig {
  quorum: number;
  quorum_decay_rate_bps: number;
  quorum_floor: number;
  time_lock_ledgers: number;
  vote_window_ledgers: number;
}

/** A governance proposal to change a protocol {@link GovParameter}, with its vote tallies. */
export interface GovProposal {
  created_ledger: number;
  id: bigint;
  new_address: string | null;
  new_value: bigint;
  parameter: GovParameter;
  proposer: string;
  status: GovStatus;
  votes_against: number;
  votes_for: number;
}

/** A staked moderation report filed against a post. */
export interface Report {
  created_ledger: number;
  post_id: bigint;
  reason_hash: Uint8Array;
  reporter: string;
  stake_amount: bigint;
  status: ReportStatus;
  token: string;
}
