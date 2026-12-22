/**
 * Graceful recovery for missed cron runs in analytics-oracle (#2089).
 *
 * Tracks the last successful run timestamp per scheduled job in durable
 * storage (`oracle_cron_state` in PostgreSQL, or an injected store in tests).
 * On startup, detects missed schedule intervals since the last successful run
 * and executes bounded catch-up runs in strict chronological order using
 * contiguous `[windowStartMs, windowEndMs]` slices — ensuring catch-up
 * aggregations match a continuous run sequence without gaps or double-counting.
 *
 * When the number of missed runs exceeds `maxCatchUpDepth` (configured via
 * `ORACLE_MAX_CATCHUP_RUNS`), the oldest runs beyond the bound are skipped and
 * a warning is logged to prevent backlog stampedes.
 */

import type { Pool } from "pg";
import { logger } from "./logger.js";

export const DEFAULT_MAX_CATCHUP_DEPTH = 7;

export interface CronWindow {
  /** Inclusive start of the aggregation window (epoch ms). */
  windowStartMs: number;
  /** End of the aggregation window (epoch ms). */
  windowEndMs: number;
  /** True when this window is recovering a missed scheduled run. */
  isCatchUp: boolean;
}

export interface CatchUpPlan {
  /** Total number of scheduled intervals missed since lastSuccessfulRunMs. */
  totalMissed: number;
  /** Number of oldest missed runs skipped because they exceeded maxCatchUpDepth. */
  skippedCount: number;
  /** Start timestamp of the skipped range, or null if nothing was skipped. */
  skippedFromMs: number | null;
  /** End timestamp of the skipped range, or null if nothing was skipped. */
  skippedThroughMs: number | null;
  /** Bounded catch-up windows in chronological order. */
  windows: CronWindow[];
}

export interface CronRunStateStore {
  /** Return the epoch ms timestamp of the last successful run, or null if never run. */
  getLastSuccessfulRun(jobName: string): Promise<number | null>;
  /** Persist the epoch ms timestamp of a completed successful run. */
  recordSuccessfulRun(jobName: string, runAtMs: number): Promise<void>;
}

/**
 * In-memory state store for tests and ephemeral environments.
 */
export class InMemoryCronRunStateStore implements CronRunStateStore {
  private readonly state = new Map<string, number>();

  constructor(initial?: Record<string, number>) {
    if (initial) {
      for (const [job, ts] of Object.entries(initial)) {
        this.state.set(job, ts);
      }
    }
  }

  async getLastSuccessfulRun(jobName: string): Promise<number | null> {
    return this.state.get(jobName) ?? null;
  }

  async recordSuccessfulRun(jobName: string, runAtMs: number): Promise<void> {
    this.state.set(jobName, runAtMs);
  }
}

/**
 * PostgreSQL-backed state store persisting last successful run times in
 * `oracle_cron_state` so restarts recover missed windows accurately.
 */
export class PostgresCronRunStateStore implements CronRunStateStore {
  private tableReady = false;

  constructor(private readonly db: Pool) {}

  async ensureTable(): Promise<void> {
    if (this.tableReady) return;
    await this.db.query(`
      CREATE TABLE IF NOT EXISTS oracle_cron_state (
        job_name               TEXT        PRIMARY KEY,
        last_successful_run_at TIMESTAMPTZ NOT NULL,
        updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    this.tableReady = true;
  }

  async getLastSuccessfulRun(jobName: string): Promise<number | null> {
    await this.ensureTable();
    const result = await this.db.query<{ last_run_ms: string }>(
      `SELECT (EXTRACT(EPOCH FROM last_successful_run_at) * 1000)::bigint::text AS last_run_ms
       FROM oracle_cron_state
       WHERE job_name = $1`,
      [jobName]
    );
    const raw = result.rows[0]?.last_run_ms;
    if (raw === undefined || raw === null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  async recordSuccessfulRun(jobName: string, runAtMs: number): Promise<void> {
    await this.ensureTable();
    await this.db.query(
      `INSERT INTO oracle_cron_state (job_name, last_successful_run_at, updated_at)
       VALUES ($1, to_timestamp($2 / 1000.0), NOW())
       ON CONFLICT (job_name) DO UPDATE SET
         last_successful_run_at = EXCLUDED.last_successful_run_at,
         updated_at = NOW()`,
      [jobName, runAtMs]
    );
  }
}

export interface ComputeCatchUpOptions {
  lastSuccessfulRunMs: number | null;
  nowMs: number;
  intervalMs: number;
  maxCatchUpDepth: number;
}

/**
 * Pure planner that detects missed intervals between `lastSuccessfulRunMs` and
 * `nowMs`, capping the catch-up queue to `maxCatchUpDepth` most-recent windows.
 */
export function computeCatchUpPlan(options: ComputeCatchUpOptions): CatchUpPlan {
  const { lastSuccessfulRunMs, nowMs, intervalMs, maxCatchUpDepth } = options;

  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new RangeError(`intervalMs must be a positive finite number, got ${intervalMs}`);
  }
  if (!Number.isInteger(maxCatchUpDepth) || maxCatchUpDepth < 0) {
    throw new RangeError(
      `maxCatchUpDepth must be a non-negative integer, got ${maxCatchUpDepth}`
    );
  }

  if (lastSuccessfulRunMs === null || nowMs < lastSuccessfulRunMs + intervalMs) {
    return {
      totalMissed: 0,
      skippedCount: 0,
      skippedFromMs: null,
      skippedThroughMs: null,
      windows: [],
    };
  }

  const totalMissed = Math.floor((nowMs - lastSuccessfulRunMs) / intervalMs);
  const catchUpCount = Math.min(totalMissed, maxCatchUpDepth);
  const skippedCount = totalMissed - catchUpCount;

  const skippedFromMs = skippedCount > 0 ? lastSuccessfulRunMs : null;
  const skippedThroughMs =
    skippedCount > 0 ? lastSuccessfulRunMs + skippedCount * intervalMs : null;

  const windows: CronWindow[] = [];
  for (let i = skippedCount + 1; i <= totalMissed; i++) {
    windows.push({
      windowStartMs: lastSuccessfulRunMs + (i - 1) * intervalMs,
      windowEndMs: lastSuccessfulRunMs + i * intervalMs,
      isCatchUp: true,
    });
  }

  return {
    totalMissed,
    skippedCount,
    skippedFromMs,
    skippedThroughMs,
    windows,
  };
}

export interface CronRecoverySchedulerOptions<TResult = void> {
  jobName: string;
  intervalMs: number;
  maxCatchUpDepth: number;
  store: CronRunStateStore;
  executeWindow: (window: CronWindow) => Promise<TResult>;
  now?: () => number;
}

export interface RecoveryOutcome<TResult = void> {
  plan: CatchUpPlan;
  executed: CronWindow[];
  results: TResult[];
}

/**
 * Coordinates startup gap detection, bounded catch-up execution, and normal
 * scheduled ticks while advancing `lastSuccessfulRunAt` strictly on success.
 */
export class CronRecoveryScheduler<TResult = void> {
  private readonly jobName: string;
  private readonly intervalMs: number;
  private readonly maxCatchUpDepth: number;
  private readonly store: CronRunStateStore;
  private readonly executeWindow: (window: CronWindow) => Promise<TResult>;
  private readonly now: () => number;

  constructor(options: CronRecoverySchedulerOptions<TResult>) {
    if (!Number.isFinite(options.intervalMs) || options.intervalMs <= 0) {
      throw new RangeError(`intervalMs must be a positive finite number, got ${options.intervalMs}`);
    }
    if (!Number.isInteger(options.maxCatchUpDepth) || options.maxCatchUpDepth < 0) {
      throw new RangeError(
        `maxCatchUpDepth must be a non-negative integer, got ${options.maxCatchUpDepth}`
      );
    }
    this.jobName = options.jobName;
    this.intervalMs = options.intervalMs;
    this.maxCatchUpDepth = options.maxCatchUpDepth;
    this.store = options.store;
    this.executeWindow = options.executeWindow;
    this.now = options.now ?? Date.now;
  }

  /**
   * Detect missed runs since the last recorded successful run and enqueue
   * bounded catch-up runs in chronological order.
   *
   * If no prior run is recorded yet, records nothing and returns an empty plan
   * (call `runScheduledTick` to execute the initial window).
   */
  async recoverOnStartup(nowMs: number = this.now()): Promise<RecoveryOutcome<TResult>> {
    const lastSuccessfulRunMs = await this.store.getLastSuccessfulRun(this.jobName);
    const plan = computeCatchUpPlan({
      lastSuccessfulRunMs,
      nowMs,
      intervalMs: this.intervalMs,
      maxCatchUpDepth: this.maxCatchUpDepth,
    });

    if (plan.skippedCount > 0) {
      logger.warn(
        {
          jobName: this.jobName,
          totalMissed: plan.totalMissed,
          maxCatchUpDepth: this.maxCatchUpDepth,
          skippedCount: plan.skippedCount,
          skippedFrom:
            plan.skippedFromMs !== null ? new Date(plan.skippedFromMs).toISOString() : null,
          skippedThrough:
            plan.skippedThroughMs !== null ? new Date(plan.skippedThroughMs).toISOString() : null,
          catchUpCount: plan.windows.length,
        },
        "Missed cron runs exceed catch-up depth bound; skipping oldest runs"
      );

      // If maxCatchUpDepth is 0 (all missed runs skipped), advance the watermark
      // past the skipped range so the skipped runs aren't re-warned forever.
      if (plan.windows.length === 0 && plan.skippedThroughMs !== null) {
        await this.store.recordSuccessfulRun(this.jobName, plan.skippedThroughMs);
      }
    }

    if (plan.windows.length > 0) {
      logger.info(
        {
          jobName: this.jobName,
          catchUpCount: plan.windows.length,
          firstWindowStart: new Date(plan.windows[0]!.windowStartMs).toISOString(),
          lastWindowEnd: new Date(
            plan.windows[plan.windows.length - 1]!.windowEndMs
          ).toISOString(),
        },
        "Enqueuing bounded cron catch-up runs"
      );
    }

    const executed: CronWindow[] = [];
    const results: TResult[] = [];

    for (const window of plan.windows) {
      const result = await this.executeWindow(window);
      await this.store.recordSuccessfulRun(this.jobName, window.windowEndMs);
      executed.push(window);
      results.push(result);
    }

    return { plan, executed, results };
  }

  /**
   * Run a normal scheduled tick for the current wall-clock time.
   *
   * - If no prior run exists, executes `[nowMs - intervalMs, nowMs]` and
   *   records `nowMs`.
   * - If one or more intervals have elapsed since the last successful run,
   *   runs the bounded catch-up sequence (single window on normal ticks).
   * - If less than one interval has elapsed, does nothing and returns `[]`.
   */
  async runScheduledTick(nowMs: number = this.now()): Promise<RecoveryOutcome<TResult>> {
    const lastSuccessfulRunMs = await this.store.getLastSuccessfulRun(this.jobName);

    if (lastSuccessfulRunMs === null) {
      const window: CronWindow = {
        windowStartMs: nowMs - this.intervalMs,
        windowEndMs: nowMs,
        isCatchUp: false,
      };
      const result = await this.executeWindow(window);
      await this.store.recordSuccessfulRun(this.jobName, window.windowEndMs);
      return {
        plan: {
          totalMissed: 0,
          skippedCount: 0,
          skippedFromMs: null,
          skippedThroughMs: null,
          windows: [window],
        },
        executed: [window],
        results: [result],
      };
    }

    // When exactly 1 interval has elapsed, mark isCatchUp=false for clarity.
    const elapsed = nowMs - lastSuccessfulRunMs;
    if (elapsed >= this.intervalMs && elapsed < this.intervalMs * 2) {
      const window: CronWindow = {
        windowStartMs: lastSuccessfulRunMs,
        windowEndMs: lastSuccessfulRunMs + this.intervalMs,
        isCatchUp: false,
      };
      const result = await this.executeWindow(window);
      await this.store.recordSuccessfulRun(this.jobName, window.windowEndMs);
      return {
        plan: {
          totalMissed: 0,
          skippedCount: 0,
          skippedFromMs: null,
          skippedThroughMs: null,
          windows: [window],
        },
        executed: [window],
        results: [result],
      };
    }

    return this.recoverOnStartup(nowMs);
  }
}
