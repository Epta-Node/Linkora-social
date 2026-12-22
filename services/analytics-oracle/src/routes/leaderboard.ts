import { Router, Request, Response } from "express";
import { Pool } from "pg";
import { z } from "zod";
import { AttestationCache } from "../attestation-cache.js";
import {
  CreatorLeaderboardEntry,
  getLeaderboardWindow,
  LEADERBOARD_PERIODS,
  queryCreatorLeaderboard,
} from "../leaderboard.js";
import { logger } from "../logger.js";
import { validateQuery } from "../middleware/validate.js";
import { internalError, isAppError } from "@linkora/types/src/errors.js";
import { offsetPaginationSchema } from "@linkora/types/src/schemas/common.js";

export interface WeeklyTipper {
  address: string;
  handle: string | null;
  total_xlm: string;
  tip_count: number;
}

export async function queryWeeklyLeaderboard(
  db: Pool,
  referenceTime?: Date
): Promise<WeeklyTipper[]> {
  const result = referenceTime
    ? await db.query<{
        address: string;
        handle: string | null;
        total_xlm: string;
        tip_count: string;
      }>(
        `
        SELECT
          t.tipper AS address,
          MAX(p.username) AS handle,
          COALESCE(SUM(t.amount), 0)::text AS total_xlm,
          COUNT(*)::text AS tip_count
        FROM tips t
        LEFT JOIN profiles p ON p.address = t.tipper
        WHERE t.created_at >= date_trunc('week', $1::timestamptz AT TIME ZONE 'UTC')
          AND t.created_at <= ($1::timestamptz AT TIME ZONE 'UTC')
        GROUP BY t.tipper
        ORDER BY COALESCE(SUM(t.amount), 0) DESC, COUNT(*) DESC
        LIMIT 20
        `,
        [referenceTime]
      )
    : await db.query<{
        address: string;
        handle: string | null;
        total_xlm: string;
        tip_count: string;
      }>(
        `
        SELECT
          t.tipper AS address,
          MAX(p.username) AS handle,
          COALESCE(SUM(t.amount), 0)::text AS total_xlm,
          COUNT(*)::text AS tip_count
        FROM tips t
        LEFT JOIN profiles p ON p.address = t.tipper
        WHERE t.created_at >= date_trunc('week', NOW() AT TIME ZONE 'UTC')
        GROUP BY t.tipper
        ORDER BY COALESCE(SUM(t.amount), 0) DESC, COUNT(*) DESC
        LIMIT 20
        `
      );

  return result.rows.map((row) => ({
    address: row.address,
    handle: row.handle,
    total_xlm: row.total_xlm,
    tip_count: Number(row.tip_count),
  }));
}

/** How long a computed leaderboard page is served from memory. */
const LEADERBOARD_CACHE_TTL_MS = 60_000;
const LEADERBOARD_CACHE_MAX_PAGES = 500;

const creatorLeaderboardQuerySchema = offsetPaginationSchema.extend({
  /** Any UTC day inside the wanted week or month. Defaults to today. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be formatted as YYYY-MM-DD")
    .refine((value) => {
      // Round-trip so that overflowing days such as 2026-02-30 are rejected.
      const parsed = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
    }, "date must be a valid calendar date")
    .optional(),
});

export interface CreatorLeaderboardResponse {
  period: string;
  /** Inclusive UTC start of the window. */
  window_start: string;
  /** Exclusive UTC end of the window. */
  window_end: string;
  creators: CreatorLeaderboardEntry[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export interface LeaderboardRouterOptions {
  cache?: AttestationCache<CreatorLeaderboardResponse>;
  now?: () => Date;
}

function sendFailure(res: Response, err: unknown, message: string, requestId?: string): void {
  logger.error({ requestId, err }, message);
  const appErr = isAppError(err as Error)
    ? (err as { statusCode: number; toJSON: (id?: string) => object })
    : internalError(message);
  res.status(appErr.statusCode).json(appErr.toJSON(requestId));
}

export function createLeaderboardRouter(db: Pool, options: LeaderboardRouterOptions = {}): Router {
  const router = Router();
  const now = options.now ?? (() => new Date());
  const cache =
    options.cache ??
    new AttestationCache<CreatorLeaderboardResponse>({
      maxSize: LEADERBOARD_CACHE_MAX_PAGES,
      ttlMs: LEADERBOARD_CACHE_TTL_MS,
      statsIntervalMs: 0,
    });

  router.get("/leaderboard/weekly", async (req: Request, res: Response): Promise<void> => {
    const requestId = (req as Request & { requestId?: string }).requestId;
    try {
      const reference = now();
      const tippers = await queryWeeklyLeaderboard(db, reference);

      res.json({
        week_start: getLeaderboardWindow("weekly", reference).start.toISOString(),
        tippers,
      });
    } catch (err) {
      sendFailure(res, err, "Failed to compute weekly leaderboard", requestId);
    }
  });

  // GET /leaderboard/creators/weekly and GET /leaderboard/creators/monthly
  for (const period of LEADERBOARD_PERIODS) {
    router.get(
      `/leaderboard/creators/${period}`,
      validateQuery(creatorLeaderboardQuerySchema),
      async (req: Request, res: Response): Promise<void> => {
        const requestId = (req as Request & { requestId?: string }).requestId;
        const { limit, offset, date } = req.query as unknown as z.infer<
          typeof creatorLeaderboardQuerySchema
        >;

        try {
          const window = getLeaderboardWindow(
            period,
            date ? new Date(`${date}T00:00:00.000Z`) : now()
          );
          const windowStart = window.start.toISOString();

          // The window start is part of the key, so a new week or month never
          // serves the previous period's page.
          const cacheKey = `${period}:${windowStart}:${limit}:${offset}`;
          const cached = cache.get(cacheKey);
          if (cached) {
            res.json(cached);
            return;
          }

          const { creators, total } = await queryCreatorLeaderboard(db, window, { limit, offset });
          const body: CreatorLeaderboardResponse = {
            period,
            window_start: windowStart,
            window_end: window.end.toISOString(),
            creators,
            total,
            limit,
            offset,
            has_more: offset + limit < total,
          };

          cache.set(cacheKey, body);
          res.json(body);
        } catch (err) {
          sendFailure(res, err, `Failed to compute ${period} creator leaderboard`, requestId);
        }
      }
    );
  }

  return router;
}
