/**
 * Creator Earnings Dashboard API endpoint (Issue #1756).
 *
 * GET /analytics/creators/:accountId/earnings
 *
 * Returns aggregate earnings for a creator broken down by the configured
 * aggregation windows (issue #2086), plus:
 *   - topTippers       — top 5 tippers by total amount
 *   - earningsByDay    — daily tip breakdown over the configured series window
 *
 * Data is sourced from indexed contract events stored in the shared
 * indexer PostgreSQL database.
 */

import { Router, Request, Response } from "express";
import { Pool } from "pg";
import { z } from "zod";
import { logger } from "../logger.js";
import { notFoundError, internalError, isAppError } from "@linkora/types/src/errors.js";
import { validateParams } from "../middleware/validate.js";
import {
  resolveAggregationConfig,
  windowStartDate,
  type OracleAggregationConfig,
} from "../aggregation-windows.js";

// ── Param schema ──────────────────────────────────────────────────────────────

const accountParamsSchema = z.object({
  accountId: z.string().regex(/^G[A-Z2-7]{55}$/, "Invalid Stellar address format"),
});

// ── Types ─────────────────────────────────────────────────────────────────────

export interface TopTipper {
  address: string;
  totalAmount: string;
  tipCount: number;
}

export interface DailyEarning {
  /** ISO date string YYYY-MM-DD */
  date: string;
  amount: string;
}

export interface EarningsDashboard {
  accountId: string;
  /** Active window labels in ascending order. */
  windows: string[];
  /** Label of the series window (earningsByDay horizon). */
  seriesWindow: string;
  /** Tips received, keyed by window label plus `allTime`. */
  totalTips: Record<string, string>;
  /** Pool fees earned, keyed by window label plus `allTime`. */
  poolFees: Record<string, string>;
  /** Governance rewards, keyed by window label plus `allTime`. */
  governanceRewards: Record<string, string>;
  topTippers: TopTipper[];
  /** Daily tip totals over the series window, suitable for charting. */
  earningsByDay: DailyEarning[];
  computedAt: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const EPOCH = new Date(0);

// ── Queries ───────────────────────────────────────────────────────────────────

export async function queryTipsSince(
  db: Pool,
  creatorAddress: string,
  since: Date
): Promise<string> {
  const result = await db.query<{ total: string }>(
    `SELECT COALESCE(SUM(t.amount), 0) AS total
     FROM tips t
     JOIN posts p ON p.id = t.post_id
     WHERE p.author = $1
       AND p.deleted_at IS NULL
       AND t.created_at >= ($2::timestamptz AT TIME ZONE 'UTC')`,
    [creatorAddress, since]
  );
  return (result.rows[0]?.total ?? "0").toString();
}

async function queryPoolFeesSince(db: Pool, creatorAddress: string, since: Date): Promise<string> {
  try {
    const result = await db.query<{ total: string }>(
      `SELECT COALESCE(SUM(fee_amount), 0) AS total
       FROM pool_fee_events
       WHERE creator_address = $1
         AND created_at >= $2`,
      [creatorAddress, since]
    );
    return (result.rows[0]?.total ?? "0").toString();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("does not exist") || msg.includes("relation")) return "0";
    throw err;
  }
}

async function queryGovernanceRewardsSince(
  db: Pool,
  creatorAddress: string,
  since: Date
): Promise<string> {
  try {
    const result = await db.query<{ total: string }>(
      `SELECT COALESCE(SUM(reward_amount), 0) AS total
       FROM governance_rewards
       WHERE voter_address = $1
         AND created_at >= $2`,
      [creatorAddress, since]
    );
    return (result.rows[0]?.total ?? "0").toString();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("does not exist") || msg.includes("relation")) return "0";
    throw err;
  }
}

export async function queryTopTippers(db: Pool, creatorAddress: string): Promise<TopTipper[]> {
  const result = await db.query<{ tipper: string; total_amount: string; tip_count: string }>(
    `SELECT
       t.tipper,
       SUM(t.amount) AS total_amount,
       COUNT(t.id)   AS tip_count
     FROM tips t
     JOIN posts p ON p.id = t.post_id
     WHERE p.author = $1
       AND p.deleted_at IS NULL
     GROUP BY t.tipper
     ORDER BY total_amount DESC
     LIMIT 5`,
    [creatorAddress]
  );
  return result.rows.map((r) => ({
    address: r.tipper,
    totalAmount: r.total_amount,
    tipCount: Number(r.tip_count),
  }));
}

export async function queryEarningsByDay(
  db: Pool,
  creatorAddress: string,
  seriesSince: Date
): Promise<DailyEarning[]> {
  const result = await db.query<{ day: string; amount: string }>(
    `SELECT
       DATE_TRUNC('day', t.created_at)::date::text AS day,
       COALESCE(SUM(t.amount), 0)                  AS amount
     FROM tips t
     JOIN posts p ON p.id = t.post_id
     WHERE p.author = $1
       AND p.deleted_at IS NULL
       AND t.created_at >= ($2::timestamptz AT TIME ZONE 'UTC')
     GROUP BY day
     ORDER BY day ASC`,
    [creatorAddress, seriesSince]
  );
  return result.rows.map((r) => ({ date: r.day, amount: r.amount }));
}

async function creatorExists(db: Pool, creatorAddress: string): Promise<boolean> {
  const result = await db.query<{ exists: boolean }>(
    `SELECT EXISTS(
       SELECT 1 FROM posts   WHERE author   = $1
       UNION ALL
       SELECT 1 FROM follows WHERE followee = $1
       LIMIT 1
     ) AS exists`,
    [creatorAddress]
  );
  return result.rows[0]?.exists ?? false;
}

// ── Router ────────────────────────────────────────────────────────────────────

export interface EarningsRouterOptions {
  /** Aggregation window configuration (issue #2086). Defaults to env config. */
  aggregation?: OracleAggregationConfig;
}

export function createEarningsRouter(db: Pool, options: EarningsRouterOptions = {}): Router {
  const router = Router();
  const aggregation = options.aggregation ?? resolveAggregationConfig();

  /**
   * GET /analytics/creators/:accountId/earnings
   *
   * Returns a full earnings dashboard for the given Stellar creator account.
   * All time-period breakdowns are keyed by the configured window labels plus
   * `allTime`.  All sub-queries run in parallel.
   */
  router.get(
    "/creators/:accountId/earnings",
    validateParams(accountParamsSchema),
    async (req: Request, res: Response): Promise<void> => {
      const rawAccountId = req.params["accountId"];
      const accountId = Array.isArray(rawAccountId)
        ? (rawAccountId[0] ?? "")
        : (rawAccountId ?? "");
      const requestId = (req as Request & { requestId?: string }).requestId;

      try {
        const exists = await creatorExists(db, accountId);
        if (!exists) {
          const err = notFoundError("Creator not found");
          res.status(err.statusCode).json(err.toJSON(requestId));
          return;
        }

        const now = new Date();
        const seriesSince = windowStartDate(aggregation.seriesWindow, now);
        const windowSinces = aggregation.windows.map((w) => windowStartDate(w, now));
        const windowLabels = aggregation.windows.map((w) => w.label);

        // All queries run concurrently.
        const [tipResults, feeResults, govResults, topTippers, earningsByDay] = await Promise.all([
          Promise.all([
            ...windowSinces.map((since) => queryTipsSince(db, accountId, since)),
            queryTipsSince(db, accountId, EPOCH),
          ]),
          Promise.all([
            ...windowSinces.map((since) => queryPoolFeesSince(db, accountId, since)),
            queryPoolFeesSince(db, accountId, EPOCH),
          ]),
          Promise.all([
            ...windowSinces.map((since) => queryGovernanceRewardsSince(db, accountId, since)),
            queryGovernanceRewardsSince(db, accountId, EPOCH),
          ]),
          queryTopTippers(db, accountId),
          queryEarningsByDay(db, accountId, seriesSince),
        ]);

        // Build keyed breakdowns.
        const totalTips: Record<string, string> = {};
        const poolFees: Record<string, string> = {};
        const governanceRewards: Record<string, string> = {};
        for (let i = 0; i < windowLabels.length; i++) {
          const label = windowLabels[i] as string;
          totalTips[label] = tipResults[i] as string;
          poolFees[label] = feeResults[i] as string;
          governanceRewards[label] = govResults[i] as string;
        }
        totalTips["allTime"] = tipResults[windowLabels.length] as string;
        poolFees["allTime"] = feeResults[windowLabels.length] as string;
        governanceRewards["allTime"] = govResults[windowLabels.length] as string;

        const dashboard: EarningsDashboard = {
          accountId,
          windows: windowLabels,
          seriesWindow: aggregation.seriesWindow.label,
          totalTips,
          poolFees,
          governanceRewards,
          topTippers,
          earningsByDay,
          computedAt: now.toISOString(),
        };

        logger.info({ accountId, requestId }, "Creator earnings dashboard computed");
        res.json(dashboard);
      } catch (err) {
        logger.error({ accountId, requestId, err }, "Failed to compute creator earnings");
        if (isAppError(err as Error)) {
          const appErr = err as { statusCode: number; toJSON: (id?: string) => object };
          res.status(appErr.statusCode).json(appErr.toJSON(requestId));
          return;
        }
        const fallback = internalError("Failed to compute creator earnings");
        res.status(fallback.statusCode).json(fallback.toJSON(requestId));
      }
    }
  );

  return router;
}
