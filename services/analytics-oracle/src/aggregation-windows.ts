/**
 * Configurable aggregation windows (issue #2086).
 *
 * Aggregation windows used to be hardcoded across the service: the earnings
 * dashboard always broke tips down into 7d/30d buckets with a fixed 30-day
 * daily series, leaderboard routes always served weekly/monthly periods, and
 * the on-chain aggregate payload labelled its fields after a fixed 24h
 * window. All of those definitions now live in configuration and are
 * validated eagerly when the config module is imported — which happens
 * before the process binds its port — so an invalid setting fails startup
 * instead of producing an oracle that aggregates over nonsense windows.
 *
 * Window specs are `<count><unit>` with unit `m` (minutes), `h` (hours), or
 * `d` (days), e.g. `24h`, `7d`, `30m`. The configured environment:
 *
 *   AGGREGATION_WINDOWS          — Comma-separated breakdown windows for the
 *                                  earnings dashboard, ascending (default
 *                                  `24h,7d,30d`). Each becomes one
 *                                  label-keyed breakdown entry.
 *   AGGREGATION_SERIES_WINDOW    — Horizon of the by-day earnings series
 *                                  (default `30d`). Must cover the largest
 *                                  breakdown window.
 *   AGGREGATION_CONTRACT_WINDOW  — Window whose totals are posted to the
 *                                  on-chain aggregate slot (default `24h`).
 *                                  Must be one of AGGREGATION_WINDOWS, so the
 *                                  `_24h` contract field names stay truthful.
 *   LEADERBOARD_PERIODS          — Calendar leaderboard periods served
 *                                  (default `weekly,monthly`). Only
 *                                  `weekly` and `monthly` exist because the
 *                                  windows are calendar-aligned (Monday UTC
 *                                  weeks, first-of-month UTC months).
 *
 * Validation performed by {@link resolveAggregationConfig}:
 *  - every window spec parses, is nonzero, and lies within
 *    [1 minute, 10 years]
 *  - breakdown windows are unique, strictly ascending, and non-empty
 *  - the series window parses and is at least as long as the largest
 *    breakdown window
 *  - the contract window parses and appears in the breakdown windows
 *  - leaderboard periods are unique, non-empty, and each is a supported
 *    calendar period
 */

/** One configured aggregation window: a stable label and its duration. */
export interface AggregationWindow {
  /** Configured spec, e.g. `24h`. Used verbatim as an output key. */
  label: string;
  /** Window length in milliseconds. */
  durationMs: number;
}

/** Calendar-aligned leaderboard periods the oracle can compute (#2091). */
export type LeaderboardPeriod = "weekly" | "monthly";

/** The only periods with a calendar-aligned window definition. */
export const SUPPORTED_LEADERBOARD_PERIODS: readonly LeaderboardPeriod[] = ["weekly", "monthly"];

export const DEFAULT_AGGREGATION_WINDOWS = "24h,7d,30d";
export const DEFAULT_AGGREGATION_SERIES_WINDOW = "30d";
export const DEFAULT_AGGREGATION_CONTRACT_WINDOW = "24h";
export const DEFAULT_LEADERBOARD_PERIODS = "weekly,monthly";

/** Smallest window the aggregation queries can meaningfully serve. */
export const MIN_AGGREGATION_WINDOW_MS = 60_000;
/** Largest window, so a typo cannot silently aggregate a decade of data. */
export const MAX_AGGREGATION_WINDOW_MS = 10 * 365 * 24 * 60 * 60 * 1000;

const WINDOW_SPEC_PATTERN = /^(\d+)([mhd])$/;

const UNIT_MS: Record<"m" | "h" | "d", number> = {
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/**
 * Parse one window spec (`<count><m|h|d>`). Throws with the offending spec in
 * the message so a bad deployment setting fails startup validation loudly.
 */
export function parseAggregationWindow(spec: string): AggregationWindow {
  const match = WINDOW_SPEC_PATTERN.exec(spec.trim());
  if (!match) {
    throw new Error(`Invalid aggregation window spec: "${spec}" (expected <count><m|h|d>)`);
  }
  const count = Number(match[1]);
  const durationMs = count * UNIT_MS[match[2] as "m" | "h" | "d"];
  if (durationMs < MIN_AGGREGATION_WINDOW_MS || durationMs > MAX_AGGREGATION_WINDOW_MS) {
    throw new Error(
      `Aggregation window "${spec}" must be between 1 minute and 10 years (${MIN_AGGREGATION_WINDOW_MS}..${MAX_AGGREGATION_WINDOW_MS} ms)`
    );
  }
  return { label: spec.trim(), durationMs };
}

function parseWindowList(raw: string, envName: string): AggregationWindow[] {
  const specs = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (specs.length === 0) {
    throw new Error(`${envName} must define at least one aggregation window`);
  }

  const windows: AggregationWindow[] = [];
  for (const spec of specs) {
    const window = parseAggregationWindow(spec);
    const previous = windows[windows.length - 1];
    if (previous && previous.label === window.label) {
      throw new Error(`${envName} lists aggregation window "${window.label}" more than once`);
    }
    if (previous && previous.durationMs >= window.durationMs) {
      throw new Error(
        `${envName} must list aggregation windows in ascending duration order (got "${previous.label}" before "${window.label}")`
      );
    }
    windows.push(window);
  }
  return windows;
}

function parseLeaderboardPeriods(raw: string): LeaderboardPeriod[] {
  const entries = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) {
    throw new Error("LEADERBOARD_PERIODS must define at least one period");
  }

  const periods: LeaderboardPeriod[] = [];
  for (const entry of entries) {
    if (!SUPPORTED_LEADERBOARD_PERIODS.includes(entry as LeaderboardPeriod)) {
      throw new Error(
        `LEADERBOARD_PERIODS entry "${entry}" is unsupported; supported periods: ${SUPPORTED_LEADERBOARD_PERIODS.join(", ")}`
      );
    }
    if (periods.includes(entry as LeaderboardPeriod)) {
      throw new Error(`LEADERBOARD_PERIODS lists "${entry}" more than once`);
    }
    periods.push(entry as LeaderboardPeriod);
  }
  return periods;
}

/** Fully resolved aggregation window configuration (#2086). */
export interface OracleAggregationConfig {
  /** Breakdown windows for earnings outputs, ascending by duration. */
  windows: AggregationWindow[];
  /** Horizon of the by-day earnings series. */
  seriesWindow: AggregationWindow;
  /** Window whose totals feed the on-chain aggregate payload. */
  contractWindow: AggregationWindow;
  /** Calendar leaderboard periods the routes serve. */
  leaderboardPeriods: LeaderboardPeriod[];
}

/**
 * Resolve and validate the aggregation window configuration. Pure over `env`
 * so tests can exercise every rejection path; the config module calls it at
 * import time with the real environment, which is what fails startup.
 */
export function resolveAggregationConfig(
  env: NodeJS.ProcessEnv = process.env
): OracleAggregationConfig {
  const windows = parseWindowList(
    env["AGGREGATION_WINDOWS"] ?? DEFAULT_AGGREGATION_WINDOWS,
    "AGGREGATION_WINDOWS"
  );

  const seriesWindow = parseAggregationWindow(
    env["AGGREGATION_SERIES_WINDOW"] ?? DEFAULT_AGGREGATION_SERIES_WINDOW
  );
  const largest = windows[windows.length - 1] as AggregationWindow;
  if (seriesWindow.durationMs < largest.durationMs) {
    throw new Error(
      `AGGREGATION_SERIES_WINDOW (${seriesWindow.label}) must cover the largest breakdown window (${largest.label})`
    );
  }

  const contractWindow = parseAggregationWindow(
    env["AGGREGATION_CONTRACT_WINDOW"] ?? DEFAULT_AGGREGATION_CONTRACT_WINDOW
  );
  if (!windows.some((window) => window.label === contractWindow.label)) {
    throw new Error(
      `AGGREGATION_CONTRACT_WINDOW (${contractWindow.label}) must also be listed in AGGREGATION_WINDOWS so contract aggregate labels stay truthful`
    );
  }

  return {
    windows,
    seriesWindow,
    contractWindow,
    leaderboardPeriods: parseLeaderboardPeriods(
      env["LEADERBOARD_PERIODS"] ?? DEFAULT_LEADERBOARD_PERIODS
    ),
  };
}

/** Start of `window` relative to `now`, truncated to the UTC day. */
export function windowStartDate(window: AggregationWindow, now: Date = new Date()): Date {
  const since = new Date(now.getTime() - window.durationMs);
  since.setUTCHours(0, 0, 0, 0);
  return since;
}
