/**
 * Unit tests for missed cron run recovery in analytics-oracle (#2089).
 *
 * Covers:
 *  - Tracking last successful run time (in-memory & Postgres stores)
 *  - Simulated missed runs trigger bounded catch-up in chronological order
 *  - Catch-up aggregation results exactly match a continuous run sequence
 *  - Missed depth beyond the bound logs a warning and skips oldest runs
 *  - Failure mid-catch-up preserves watermark at last succeeded window
 */

import { jest } from "@jest/globals";
import type { Pool } from "pg";
import {
  CronRecoveryScheduler,
  CronWindow,
  InMemoryCronRunStateStore,
  PostgresCronRunStateStore,
  computeCatchUpPlan,
} from "../cron-recovery.js";
import { logger } from "../logger.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const BASE_TIME = Date.parse("2026-12-01T00:00:00Z");

describe("computeCatchUpPlan", () => {
  it("returns empty plan when no prior run exists or less than one interval elapsed", () => {
    expect(
      computeCatchUpPlan({
        lastSuccessfulRunMs: null,
        nowMs: BASE_TIME,
        intervalMs: DAY_MS,
        maxCatchUpDepth: 5,
      })
    ).toEqual({
      totalMissed: 0,
      skippedCount: 0,
      skippedFromMs: null,
      skippedThroughMs: null,
      windows: [],
    });

    expect(
      computeCatchUpPlan({
        lastSuccessfulRunMs: BASE_TIME,
        nowMs: BASE_TIME + DAY_MS - 1,
        intervalMs: DAY_MS,
        maxCatchUpDepth: 5,
      }).windows
    ).toEqual([]);
  });

  it("plans contiguous chronological catch-up windows for missed runs within bound", () => {
    const plan = computeCatchUpPlan({
      lastSuccessfulRunMs: BASE_TIME,
      nowMs: BASE_TIME + 3 * DAY_MS + 10_000,
      intervalMs: DAY_MS,
      maxCatchUpDepth: 5,
    });

    expect(plan.totalMissed).toBe(3);
    expect(plan.skippedCount).toBe(0);
    expect(plan.skippedFromMs).toBeNull();
    expect(plan.skippedThroughMs).toBeNull();
    expect(plan.windows).toEqual([
      { windowStartMs: BASE_TIME, windowEndMs: BASE_TIME + DAY_MS, isCatchUp: true },
      { windowStartMs: BASE_TIME + DAY_MS, windowEndMs: BASE_TIME + 2 * DAY_MS, isCatchUp: true },
      {
        windowStartMs: BASE_TIME + 2 * DAY_MS,
        windowEndMs: BASE_TIME + 3 * DAY_MS,
        isCatchUp: true,
      },
    ]);
  });

  it("caps catch-up windows at maxCatchUpDepth and reports skipped oldest range", () => {
    const plan = computeCatchUpPlan({
      lastSuccessfulRunMs: BASE_TIME,
      nowMs: BASE_TIME + 10 * DAY_MS,
      intervalMs: DAY_MS,
      maxCatchUpDepth: 3,
    });

    expect(plan.totalMissed).toBe(10);
    expect(plan.skippedCount).toBe(7);
    expect(plan.skippedFromMs).toBe(BASE_TIME);
    expect(plan.skippedThroughMs).toBe(BASE_TIME + 7 * DAY_MS);
    expect(plan.windows).toEqual([
      {
        windowStartMs: BASE_TIME + 7 * DAY_MS,
        windowEndMs: BASE_TIME + 8 * DAY_MS,
        isCatchUp: true,
      },
      {
        windowStartMs: BASE_TIME + 8 * DAY_MS,
        windowEndMs: BASE_TIME + 9 * DAY_MS,
        isCatchUp: true,
      },
      {
        windowStartMs: BASE_TIME + 9 * DAY_MS,
        windowEndMs: BASE_TIME + 10 * DAY_MS,
        isCatchUp: true,
      },
    ]);
  });

  it("validates intervalMs and maxCatchUpDepth", () => {
    expect(() =>
      computeCatchUpPlan({
        lastSuccessfulRunMs: BASE_TIME,
        nowMs: BASE_TIME + DAY_MS,
        intervalMs: 0,
        maxCatchUpDepth: 3,
      })
    ).toThrow(RangeError);

    expect(() =>
      computeCatchUpPlan({
        lastSuccessfulRunMs: BASE_TIME,
        nowMs: BASE_TIME + DAY_MS,
        intervalMs: DAY_MS,
        maxCatchUpDepth: -1,
      })
    ).toThrow(RangeError);
  });
});

describe("CronRecoveryScheduler (#2089)", () => {
  let warnSpy: jest.SpiedFunction<typeof logger.warn>;
  let infoSpy: jest.SpiedFunction<typeof logger.info>;

  beforeEach(() => {
    warnSpy = jest.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
    infoSpy = jest.spyOn(logger, "info").mockImplementation((() => undefined) as never);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    infoSpy.mockRestore();
  });

  it("triggers bounded catch-up runs on startup for simulated missed runs", async () => {
    const store = new InMemoryCronRunStateStore({
      "daily-creator-stats": BASE_TIME,
    });
    const executedWindows: CronWindow[] = [];

    const scheduler = new CronRecoveryScheduler({
      jobName: "daily-creator-stats",
      intervalMs: HOUR_MS,
      maxCatchUpDepth: 5,
      store,
      executeWindow: async (w) => {
        executedWindows.push(w);
        return w.windowEndMs;
      },
    });

    // Simulate 3 missed hourly runs before restart
    const outcome = await scheduler.recoverOnStartup(BASE_TIME + 3 * HOUR_MS + 5_000);

    expect(outcome.plan.totalMissed).toBe(3);
    expect(outcome.plan.skippedCount).toBe(0);
    expect(executedWindows).toHaveLength(3);
    expect(executedWindows[0]).toEqual({
      windowStartMs: BASE_TIME,
      windowEndMs: BASE_TIME + HOUR_MS,
      isCatchUp: true,
    });
    expect(executedWindows[2]).toEqual({
      windowStartMs: BASE_TIME + 2 * HOUR_MS,
      windowEndMs: BASE_TIME + 3 * HOUR_MS,
      isCatchUp: true,
    });
    expect(await store.getLastSuccessfulRun("daily-creator-stats")).toBe(BASE_TIME + 3 * HOUR_MS);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("produces catch-up aggregation results identical to a continuous run sequence", async () => {
    // Representative event stream spanning 5 hours across two creators, including
    // events sitting exactly on window boundaries.
    const tipEvents = [
      { creator: "alice", amount: 100n, timestampMs: BASE_TIME + 0 }, // window 1 start (inclusive)
      { creator: "alice", amount: 250n, timestampMs: BASE_TIME + 30 * 60_000 }, // window 1
      { creator: "bob", amount: 500n, timestampMs: BASE_TIME + HOUR_MS }, // window 2 start (inclusive)
      { creator: "alice", amount: 75n, timestampMs: BASE_TIME + HOUR_MS + 10_000 }, // window 2
      { creator: "bob", amount: 300n, timestampMs: BASE_TIME + 2 * HOUR_MS + 5_000 }, // window 3
      { creator: "alice", amount: 425n, timestampMs: BASE_TIME + 3 * HOUR_MS + 1_000 }, // window 4
      { creator: "bob", amount: 150n, timestampMs: BASE_TIME + 4 * HOUR_MS - 1 }, // window 4 (just before end)
      { creator: "alice", amount: 999n, timestampMs: BASE_TIME + 4 * HOUR_MS }, // window 5 (not yet closed at T+4h)
    ];

    interface WindowAggregate {
      windowStartMs: number;
      windowEndMs: number;
      totalsByCreator: Record<string, bigint>;
    }

    const aggregateWindow = async (w: CronWindow): Promise<WindowAggregate> => {
      const totals: Record<string, bigint> = {};
      for (const ev of tipEvents) {
        if (ev.timestampMs >= w.windowStartMs && ev.timestampMs < w.windowEndMs) {
          totals[ev.creator] = (totals[ev.creator] ?? 0n) + ev.amount;
        }
      }
      return {
        windowStartMs: w.windowStartMs,
        windowEndMs: w.windowEndMs,
        totalsByCreator: totals,
      };
    };

    // 1. Continuous run sequence: runs cleanly at T+1h, T+2h, T+3h, T+4h
    const continuousStore = new InMemoryCronRunStateStore({ stats: BASE_TIME });
    const continuousScheduler = new CronRecoveryScheduler({
      jobName: "stats",
      intervalMs: HOUR_MS,
      maxCatchUpDepth: 10,
      store: continuousStore,
      executeWindow: aggregateWindow,
    });

    const continuousResults: WindowAggregate[] = [];
    for (let hour = 1; hour <= 4; hour++) {
      const tick = await continuousScheduler.runScheduledTick(BASE_TIME + hour * HOUR_MS);
      continuousResults.push(...tick.results);
    }

    // 2. Missed-run recovery: ran at T+1h, then crashed and restarted at T+4h
    const recoveryStore = new InMemoryCronRunStateStore({ stats: BASE_TIME });
    const recoveryScheduler = new CronRecoveryScheduler({
      jobName: "stats",
      intervalMs: HOUR_MS,
      maxCatchUpDepth: 10,
      store: recoveryStore,
      executeWindow: aggregateWindow,
    });

    const recoveredResults: WindowAggregate[] = [];
    const firstTick = await recoveryScheduler.runScheduledTick(BASE_TIME + HOUR_MS);
    recoveredResults.push(...firstTick.results);

    // Outage across T+2h, T+3h, T+4h -> recover on startup at T+4h + 15s
    const catchUp = await recoveryScheduler.recoverOnStartup(BASE_TIME + 4 * HOUR_MS + 15_000);
    recoveredResults.push(...catchUp.results);

    // Exact window-by-window equivalence
    expect(recoveredResults).toEqual(continuousResults);
    expect(recoveredResults).toEqual([
      {
        windowStartMs: BASE_TIME,
        windowEndMs: BASE_TIME + HOUR_MS,
        totalsByCreator: { alice: 350n },
      },
      {
        windowStartMs: BASE_TIME + HOUR_MS,
        windowEndMs: BASE_TIME + 2 * HOUR_MS,
        totalsByCreator: { bob: 500n, alice: 75n },
      },
      {
        windowStartMs: BASE_TIME + 2 * HOUR_MS,
        windowEndMs: BASE_TIME + 3 * HOUR_MS,
        totalsByCreator: { bob: 300n },
      },
      {
        windowStartMs: BASE_TIME + 3 * HOUR_MS,
        windowEndMs: BASE_TIME + 4 * HOUR_MS,
        totalsByCreator: { alice: 425n, bob: 150n },
      },
    ]);
  });

  it("logs a warning and skips oldest runs when missed depth exceeds maxCatchUpDepth", async () => {
    const store = new InMemoryCronRunStateStore({
      "daily-creator-stats": BASE_TIME,
    });
    const executed: CronWindow[] = [];

    const scheduler = new CronRecoveryScheduler({
      jobName: "daily-creator-stats",
      intervalMs: DAY_MS,
      maxCatchUpDepth: 3,
      store,
      executeWindow: async (w) => {
        executed.push(w);
      },
    });

    // 10 days of downtime with catch-up bound of 3
    const outcome = await scheduler.recoverOnStartup(BASE_TIME + 10 * DAY_MS);

    expect(outcome.plan.totalMissed).toBe(10);
    expect(outcome.plan.skippedCount).toBe(7);
    expect(executed).toHaveLength(3);
    // Executed only days 8, 9, 10 (oldest 7 skipped)
    expect(executed.map((w) => w.windowStartMs)).toEqual([
      BASE_TIME + 7 * DAY_MS,
      BASE_TIME + 8 * DAY_MS,
      BASE_TIME + 9 * DAY_MS,
    ]);
    expect(await store.getLastSuccessfulRun("daily-creator-stats")).toBe(BASE_TIME + 10 * DAY_MS);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [fields, msg] = warnSpy.mock.calls[0] as [Record<string, unknown>, string];
    expect(msg).toMatch(/exceed catch-up depth bound/i);
    expect(fields.totalMissed).toBe(10);
    expect(fields.maxCatchUpDepth).toBe(3);
    expect(fields.skippedCount).toBe(7);
    expect(fields.catchUpCount).toBe(3);
  });

  it("logs a warning and skips all missed runs when maxCatchUpDepth is 0", async () => {
    const store = new InMemoryCronRunStateStore({ "daily-creator-stats": BASE_TIME });
    const executeWindow = jest.fn(async () => undefined);

    const scheduler = new CronRecoveryScheduler({
      jobName: "daily-creator-stats",
      intervalMs: DAY_MS,
      maxCatchUpDepth: 0,
      store,
      executeWindow,
    });

    const outcome = await scheduler.recoverOnStartup(BASE_TIME + 4 * DAY_MS);
    expect(outcome.plan.skippedCount).toBe(4);
    expect(executeWindow).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(await store.getLastSuccessfulRun("daily-creator-stats")).toBe(BASE_TIME + 4 * DAY_MS);
  });

  it("preserves lastSuccessfulRunAt at the last succeeded window if a catch-up run fails", async () => {
    const store = new InMemoryCronRunStateStore({ "daily-creator-stats": BASE_TIME });
    let callCount = 0;

    const scheduler = new CronRecoveryScheduler({
      jobName: "daily-creator-stats",
      intervalMs: HOUR_MS,
      maxCatchUpDepth: 5,
      store,
      executeWindow: async () => {
        callCount++;
        if (callCount === 2) {
          throw new Error("RPC timeout on catch-up #2");
        }
      },
    });

    await expect(scheduler.recoverOnStartup(BASE_TIME + 3 * HOUR_MS)).rejects.toThrow(
      "RPC timeout on catch-up #2"
    );

    // Window 1 succeeded so watermark advanced to BASE_TIME + HOUR_MS; windows 2 & 3 remain pending
    expect(await store.getLastSuccessfulRun("daily-creator-stats")).toBe(BASE_TIME + HOUR_MS);

    // Next recovery picks up cleanly from window 2
    const retry = await scheduler.recoverOnStartup(BASE_TIME + 3 * HOUR_MS);
    expect(retry.executed).toHaveLength(2);
    expect(retry.executed[0]?.windowStartMs).toBe(BASE_TIME + HOUR_MS);
    expect(await store.getLastSuccessfulRun("daily-creator-stats")).toBe(BASE_TIME + 3 * HOUR_MS);
  });
});

describe("PostgresCronRunStateStore", () => {
  it("creates oracle_cron_state table and persists/reads last successful run timestamp", async () => {
    const queries: Array<{ sql: string; params?: unknown[] }> = [];
    const stored = new Map<string, number>();

    const mockPool = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes("INSERT INTO oracle_cron_state")) {
          stored.set(String(params?.[0]), Number(params?.[1]));
          return { rows: [] };
        }
        if (sql.includes("SELECT")) {
          const val = stored.get(String(params?.[0]));
          return { rows: val !== undefined ? [{ last_run_ms: String(val) }] : [] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const store = new PostgresCronRunStateStore(mockPool);
    expect(await store.getLastSuccessfulRun("daily-creator-stats")).toBeNull();

    await store.recordSuccessfulRun("daily-creator-stats", BASE_TIME);
    expect(await store.getLastSuccessfulRun("daily-creator-stats")).toBe(BASE_TIME);

    expect(queries.some((q) => q.sql.includes("CREATE TABLE IF NOT EXISTS oracle_cron_state"))).toBe(
      true
    );
  });
});
