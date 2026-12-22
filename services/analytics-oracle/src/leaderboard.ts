/**
 * Weekly and monthly creator leaderboards (issue #2091).
 *
 * Creators are ranked by the tips their posts received inside a calendar
 * window. Windows are half-open `[start, end)` and aligned to UTC: weeks start
 * on Monday 00:00 (ISO 8601) and months on the 1st at 00:00, so consecutive
 * windows never overlap or leave a gap.
 */

import { Pool } from "pg";

export const LEADERBOARD_PERIODS = ["weekly", "monthly"] as const;
export type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];

export interface LeaderboardWindow {
  /** Inclusive start of the window. */
  start: Date;
  /** Exclusive end of the window. */
  end: Date;
}

export interface CreatorLeaderboardEntry {
  /** 1-based position across the whole window, not just the current page. */
  rank: number;
  address: string;
  handle: string | null;
  /** Sum of tip amounts in the token's smallest unit, as a decimal string. */
  total_tips: string;
  tip_count: number;
  unique_tippers: number;
}

export interface CreatorLeaderboardPage {
  creators: CreatorLeaderboardEntry[];
  /** Number of ranked creators in the window, across all pages. */
  total: number;
}

/** The UTC calendar week or month that contains `reference`. */
export function getLeaderboardWindow(
  period: LeaderboardPeriod,
  reference: Date
): LeaderboardWindow {
  const year = reference.getUTCFullYear();
  const month = reference.getUTCMonth();

  if (period === "monthly") {
    return {
      start: new Date(Date.UTC(year, month, 1)),
      end: new Date(Date.UTC(year, month + 1, 1)),
    };
  }

  // getUTCDay() is 0 for Sunday; shift so Monday is 0. Date.UTC normalises
  // out-of-range days, so weeks that span a month or year boundary work.
  const daysSinceMonday = (reference.getUTCDay() + 6) % 7;
  const monday = reference.getUTCDate() - daysSinceMonday;
  return {
    start: new Date(Date.UTC(year, month, monday)),
    end: new Date(Date.UTC(year, month, monday + 7)),
  };
}

/**
 * Rank creators by tips received in `window`. Tips on soft-deleted posts are
 * excluded, matching the earnings dashboard and the daily aggregates.
 *
 * The address is the final sort key, so creators with equal totals keep a
 * stable order and never repeat or go missing between pages.
 */
export async function queryCreatorLeaderboard(
  db: Pool,
  window: LeaderboardWindow,
  { limit, offset }: { limit: number; offset: number }
): Promise<CreatorLeaderboardPage> {
  const [page, count] = await Promise.all([
    db.query<{
      address: string;
      handle: string | null;
      total_tips: string;
      tip_count: string;
      unique_tippers: string;
    }>(
      `
      SELECT
        p.author                 AS address,
        MAX(pr.username)         AS handle,
        SUM(t.amount)::text      AS total_tips,
        COUNT(t.id)              AS tip_count,
        COUNT(DISTINCT t.tipper) AS unique_tippers
      FROM tips t
      JOIN posts p ON p.id = t.post_id
      LEFT JOIN profiles pr ON pr.address = p.author
      WHERE p.deleted_at IS NULL
        AND t.created_at >= ($1::timestamptz AT TIME ZONE 'UTC')
        AND t.created_at < ($2::timestamptz AT TIME ZONE 'UTC')
      GROUP BY p.author
      ORDER BY SUM(t.amount) DESC, COUNT(t.id) DESC, p.author ASC
      LIMIT $3 OFFSET $4
      `,
      [window.start, window.end, limit, offset]
    ),
    db.query<{ total: string }>(
      `
      SELECT COUNT(DISTINCT p.author) AS total
      FROM tips t
      JOIN posts p ON p.id = t.post_id
      WHERE p.deleted_at IS NULL
        AND t.created_at >= ($1::timestamptz AT TIME ZONE 'UTC')
        AND t.created_at < ($2::timestamptz AT TIME ZONE 'UTC')
      `,
      [window.start, window.end]
    ),
  ]);

  return {
    creators: page.rows.map((row, index) => ({
      rank: offset + index + 1,
      address: row.address,
      handle: row.handle,
      total_tips: row.total_tips,
      tip_count: Number(row.tip_count),
      unique_tippers: Number(row.unique_tippers),
    })),
    total: Number(count.rows[0]?.total ?? 0),
  };
}
