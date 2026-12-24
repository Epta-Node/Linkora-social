import { createHash } from "crypto";
import type { Pool } from "pg";
import { logger } from "./logger.js";
import type { JobRunMetrics } from "./job-metrics.js";

export type IntegrityRunType = "window_processing" | "daily_creator_stats";

export interface IntegrityAggregateRow {
  creatorAddress: string;
  totalTips: bigint;
  postCount: bigint;
  followerDelta: bigint;
  uniqueTippers: number;
}

export interface ControlTotals {
  creatorCount: number;
  totalTips: bigint;
  totalPosts: bigint;
  totalFollowerDelta: bigint;
  totalUniqueTippers: bigint;
  checksum: string;
}

export type IntegrityMismatchField =
  | "creatorCount"
  | "totalTips"
  | "totalPosts"
  | "totalFollowerDelta"
  | "totalUniqueTippers"
  | "checksum";

export interface IntegrityFieldMismatch {
  field: IntegrityMismatchField;
  stored: string;
  recomputed: string;
}

export interface IntegrityCheckResult {
  matched: boolean;
  runType: IntegrityRunType;
  windowStart: string;
  windowEnd: string;
  stored: ControlTotals;
  recomputed: ControlTotals;
  mismatches: IntegrityFieldMismatch[];
  checkedAt: number;
}

export interface IntegrityStore {
  record(result: IntegrityCheckResult): Promise<void>;
}

/**
 * In-memory integrity log store used in unit tests and non-DB environments.
 */
export class InMemoryIntegrityStore implements IntegrityStore {
  readonly records: IntegrityCheckResult[] = [];

  async record(result: IntegrityCheckResult): Promise<void> {
    this.records.push(result);
  }
}

/**
 * PostgreSQL store recording integrity checksum outcomes and detected drift in
 * `oracle_integrity_checks`.
 */
export class PostgresIntegrityStore implements IntegrityStore {
  private tableReady = false;

  constructor(private readonly db: Pool) {}

  async ensureTable(): Promise<void> {
    if (this.tableReady) return;
    await this.db.query(`
      CREATE TABLE IF NOT EXISTS oracle_integrity_checks (
        id                  BIGSERIAL   PRIMARY KEY,
        run_type            TEXT        NOT NULL,
        window_start        TEXT        NOT NULL,
        window_end          TEXT        NOT NULL,
        matched             BOOLEAN     NOT NULL,
        mismatch_count      INTEGER     NOT NULL,
        stored_checksum     TEXT        NOT NULL,
        recomputed_checksum TEXT        NOT NULL,
        mismatches          JSONB       NOT NULL DEFAULT '[]'::jsonb,
        checked_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    this.tableReady = true;
  }

  async record(result: IntegrityCheckResult): Promise<void> {
    await this.ensureTable();
    await this.db.query(
      `INSERT INTO oracle_integrity_checks (
         run_type, window_start, window_end, matched, mismatch_count,
         stored_checksum, recomputed_checksum, mismatches, checked_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, to_timestamp($9 / 1000.0))`,
      [
        result.runType,
        result.windowStart,
        result.windowEnd,
        result.matched,
        result.mismatches.length,
        result.stored.checksum,
        result.recomputed.checksum,
        JSON.stringify(result.mismatches),
        result.checkedAt,
      ]
    );
  }
}

/**
 * Computes deterministic control totals and a canonical SHA-256 digest over
 * creator aggregate rows sorted by `creatorAddress`.
 */
export function computeAggregateControlTotals(
  rows: ReadonlyArray<IntegrityAggregateRow>
): ControlTotals {
  const sorted = [...rows].sort((a, b) => a.creatorAddress.localeCompare(b.creatorAddress));

  let totalTips = 0n;
  let totalPosts = 0n;
  let totalFollowerDelta = 0n;
  let totalUniqueTippers = 0n;

  const hash = createHash("sha256");

  for (const row of sorted) {
    totalTips += row.totalTips;
    totalPosts += row.postCount;
    totalFollowerDelta += row.followerDelta;
    totalUniqueTippers += BigInt(row.uniqueTippers);

    hash.update(
      `${row.creatorAddress}|${row.totalTips.toString()}|${row.postCount.toString()}|${row.followerDelta.toString()}|${row.uniqueTippers}\n`
    );
  }

  hash.update(
    `TOTALS|${sorted.length}|${totalTips.toString()}|${totalPosts.toString()}|${totalFollowerDelta.toString()}|${totalUniqueTippers.toString()}`
  );

  return {
    creatorCount: sorted.length,
    totalTips,
    totalPosts,
    totalFollowerDelta,
    totalUniqueTippers,
    checksum: hash.digest("hex"),
  };
}

/**
 * Compares stored aggregates from an aggregation run against recomputed
 * indexer control totals and enumerates any drifting fields.
 */
export function compareControlTotals(params: {
  runType: IntegrityRunType;
  windowStart: string;
  windowEnd: string;
  stored: ControlTotals;
  recomputed: ControlTotals;
  checkedAt?: number;
}): IntegrityCheckResult {
  const { runType, windowStart, windowEnd, stored, recomputed } = params;
  const mismatches: IntegrityFieldMismatch[] = [];

  if (stored.creatorCount !== recomputed.creatorCount) {
    mismatches.push({
      field: "creatorCount",
      stored: String(stored.creatorCount),
      recomputed: String(recomputed.creatorCount),
    });
  }
  if (stored.totalTips !== recomputed.totalTips) {
    mismatches.push({
      field: "totalTips",
      stored: stored.totalTips.toString(),
      recomputed: recomputed.totalTips.toString(),
    });
  }
  if (stored.totalPosts !== recomputed.totalPosts) {
    mismatches.push({
      field: "totalPosts",
      stored: stored.totalPosts.toString(),
      recomputed: recomputed.totalPosts.toString(),
    });
  }
  if (stored.totalFollowerDelta !== recomputed.totalFollowerDelta) {
    mismatches.push({
      field: "totalFollowerDelta",
      stored: stored.totalFollowerDelta.toString(),
      recomputed: recomputed.totalFollowerDelta.toString(),
    });
  }
  if (stored.totalUniqueTippers !== recomputed.totalUniqueTippers) {
    mismatches.push({
      field: "totalUniqueTippers",
      stored: stored.totalUniqueTippers.toString(),
      recomputed: recomputed.totalUniqueTippers.toString(),
    });
  }
  if (stored.checksum !== recomputed.checksum) {
    mismatches.push({
      field: "checksum",
      stored: stored.checksum,
      recomputed: recomputed.checksum,
    });
  }

  return {
    matched: mismatches.length === 0,
    runType,
    windowStart,
    windowEnd,
    stored,
    recomputed,
    mismatches,
    checkedAt: params.checkedAt ?? Date.now(),
  };
}

/**
 * Queries raw indexer tables (`posts`, `tips`, `follows`) independently to
 * recompute control totals for a ledger window `[windowStart, windowEnd]`.
 */
export async function recomputeWindowControlTotals(
  db: Pool,
  windowStart: bigint,
  windowEnd: bigint
): Promise<ControlTotals> {
  const result = await db.query<{
    creator: string;
    total_tips: string;
    post_count: string;
    follower_delta: string;
    unique_tippers: string;
  }>(
    `
    SELECT
      p.author                              AS creator,
      COALESCE(SUM(t.amount), 0)            AS total_tips,
      COUNT(DISTINCT p.id)                  AS post_count,
      COALESCE(
        (SELECT COUNT(*) FROM follows f WHERE f.followee = p.author
          AND f.created_at::bigint BETWEEN $1::bigint AND $2::bigint),
        0
      )                                     AS follower_delta,
      COUNT(DISTINCT t.tipper)              AS unique_tippers
    FROM posts p
    LEFT JOIN tips t
      ON t.post_id = p.id
    WHERE p.created_at >= to_timestamp(($1::bigint)::double precision)
      AND p.created_at <= to_timestamp(($2::bigint)::double precision)
    GROUP BY p.author
    ORDER BY p.author ASC
    `,
    [windowStart.toString(), windowEnd.toString()]
  );

  const rows: IntegrityAggregateRow[] = result.rows.map((row) => ({
    creatorAddress: row.creator,
    totalTips: BigInt(row.total_tips),
    postCount: BigInt(row.post_count),
    followerDelta: BigInt(row.follower_delta),
    uniqueTippers: Number(row.unique_tippers),
  }));

  return computeAggregateControlTotals(rows);
}

/**
 * Queries raw indexer tables (`posts`, `tips`) independently to recompute
 * control totals for a half-open daily tip window `[windowStart, windowEnd)`.
 */
export async function recomputeDailyTipControlTotals(
  db: Pool,
  windowStart: Date,
  windowEnd: Date
): Promise<ControlTotals> {
  const result = await db.query<{
    creator: string;
    total: string;
    count: string;
  }>(
    `
    SELECT
      p.author                   AS creator,
      COALESCE(SUM(t.amount), 0) AS total,
      COUNT(t.id)                AS count
    FROM posts p
    LEFT JOIN tips t
      ON t.post_id = p.id
      AND t.created_at >= ($1::timestamptz AT TIME ZONE 'UTC')
      AND t.created_at < ($2::timestamptz AT TIME ZONE 'UTC')
    WHERE p.deleted_at IS NULL
    GROUP BY p.author
    ORDER BY p.author ASC
    `,
    [windowStart, windowEnd]
  );

  const rows: IntegrityAggregateRow[] = result.rows.map((row) => ({
    creatorAddress: row.creator,
    totalTips: BigInt(row.total),
    postCount: 0n,
    followerDelta: 0n,
    uniqueTippers: Number(row.count),
  }));

  return computeAggregateControlTotals(rows);
}

async function finalizeIntegrityCheck(params: {
  runType: IntegrityRunType;
  windowStart: string;
  windowEnd: string;
  stored: ControlTotals;
  recomputed: ControlTotals;
  metrics?: JobRunMetrics;
  store?: IntegrityStore;
}): Promise<IntegrityCheckResult> {
  const result = compareControlTotals(params);

  params.metrics?.recordIntegrityCheck(params.runType, result.matched);

  if (result.matched) {
    logger.info(
      {
        runType: result.runType,
        windowStart: result.windowStart,
        windowEnd: result.windowEnd,
        checksum: result.recomputed.checksum,
        creatorCount: result.recomputed.creatorCount,
      },
      "Oracle aggregate integrity checksum verified with zero mismatches"
    );
  } else {
    logger.error(
      {
        alert: "integrity_checksum_mismatch",
        runType: result.runType,
        windowStart: result.windowStart,
        windowEnd: result.windowEnd,
        storedChecksum: result.stored.checksum,
        recomputedChecksum: result.recomputed.checksum,
        mismatches: result.mismatches,
      },
      "ALERT: Oracle aggregate integrity checksum mismatch detected against indexer rows"
    );
  }

  if (params.store) {
    try {
      await params.store.record(result);
    } catch (err) {
      logger.error(
        { err, runType: result.runType, windowStart: result.windowStart },
        "Failed to persist integrity check result"
      );
    }
  }

  return result;
}

export async function verifyWindowIntegrity(params: {
  db: Pool;
  windowStart: bigint;
  windowEnd: bigint;
  storedRows: ReadonlyArray<IntegrityAggregateRow>;
  metrics?: JobRunMetrics;
  store?: IntegrityStore;
}): Promise<IntegrityCheckResult> {
  const stored = computeAggregateControlTotals(params.storedRows);
  const recomputed = await recomputeWindowControlTotals(
    params.db,
    params.windowStart,
    params.windowEnd
  );

  return finalizeIntegrityCheck({
    runType: "window_processing",
    windowStart: params.windowStart.toString(),
    windowEnd: params.windowEnd.toString(),
    stored,
    recomputed,
    metrics: params.metrics,
    store: params.store,
  });
}

export async function verifyDailyStatsIntegrity(params: {
  db: Pool;
  windowStart: Date;
  windowEnd: Date;
  storedRows: ReadonlyArray<IntegrityAggregateRow>;
  metrics?: JobRunMetrics;
  store?: IntegrityStore;
}): Promise<IntegrityCheckResult> {
  const stored = computeAggregateControlTotals(params.storedRows);
  const recomputed = await recomputeDailyTipControlTotals(
    params.db,
    params.windowStart,
    params.windowEnd
  );

  return finalizeIntegrityCheck({
    runType: "daily_creator_stats",
    windowStart: params.windowStart.toISOString(),
    windowEnd: params.windowEnd.toISOString(),
    stored,
    recomputed,
    metrics: params.metrics,
    store: params.store,
  });
}
