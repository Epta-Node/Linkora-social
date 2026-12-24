import { jest } from "@jest/globals";
import type { Pool } from "pg";
import {
  InMemoryIntegrityStore,
  computeAggregateControlTotals,
  verifyWindowIntegrity,
  type IntegrityAggregateRow,
} from "../integrity-checksum.js";
import { JobRunMetrics } from "../job-metrics.js";
import { logger } from "../logger.js";

const CREATOR_A = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const CREATOR_B = "GBZAZSCCXRMPB4XZLT5K6VYA2PFUIAMH3HLJTXUHPOIFAXDEQECAVXZF";

function mockIndexerDb(
  rows: Array<{
    creator: string;
    total_tips: string;
    post_count: string;
    follower_delta: string;
    unique_tippers: string;
  }>
): Pool {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    query: (jest.fn() as any).mockResolvedValue({ rows }),
  } as unknown as Pool;
}

describe("Analytics Oracle Integrity Checksums (#2085)", () => {
  let errorSpy: jest.SpiedFunction<typeof logger.error>;
  let infoSpy: jest.SpiedFunction<typeof logger.info>;

  beforeEach(() => {
    errorSpy = jest.spyOn(logger, "error").mockImplementation((() => undefined) as never);
    infoSpy = jest.spyOn(logger, "info").mockImplementation((() => undefined) as never);
  });

  afterEach(() => {
    errorSpy.mockRestore();
    infoSpy.mockRestore();
  });

  it("records zero mismatches when stored aggregates match indexer rows", async () => {
    const db = mockIndexerDb([
      {
        creator: CREATOR_A,
        total_tips: "5000",
        post_count: "3",
        follower_delta: "4",
        unique_tippers: "2",
      },
      {
        creator: CREATOR_B,
        total_tips: "1200",
        post_count: "1",
        follower_delta: "1",
        unique_tippers: "1",
      },
    ]);

    const storedRows: IntegrityAggregateRow[] = [
      {
        creatorAddress: CREATOR_B,
        totalTips: 1200n,
        postCount: 1n,
        followerDelta: 1n,
        uniqueTippers: 1,
      },
      {
        creatorAddress: CREATOR_A,
        totalTips: 5000n,
        postCount: 3n,
        followerDelta: 4n,
        uniqueTippers: 2,
      },
    ];

    const metrics = new JobRunMetrics();
    const store = new InMemoryIntegrityStore();

    const result = await verifyWindowIntegrity({
      db,
      windowStart: 100n,
      windowEnd: 200n,
      storedRows,
      metrics,
      store,
    });

    expect(result.matched).toBe(true);
    expect(result.mismatches).toEqual([]);
    expect(store.records).toHaveLength(1);
    expect(store.records[0]?.matched).toBe(true);
    expect(metrics.getIntegrityMismatchCount("window_processing")).toBe(0);
    expect(errorSpy).not.toHaveBeenCalled();

    const prom = metrics.toPrometheus();
    expect(prom).toContain('analytics_oracle_integrity_checks_total{job="window_processing",status="match"} 1');
    expect(prom).toContain('analytics_oracle_integrity_mismatches_total{job="window_processing"} 0');
  });

  it("detects seeded drift, logs an alert, records the mismatch, and exports mismatch metric", async () => {
    const db = mockIndexerDb([
      {
        creator: CREATOR_A,
        total_tips: "5000",
        post_count: "3",
        follower_delta: "4",
        unique_tippers: "2",
      },
    ]);

    // Seed drift: partial failure lost 1500 tips and 1 post in stored aggregate.
    const driftedStoredRows: IntegrityAggregateRow[] = [
      {
        creatorAddress: CREATOR_A,
        totalTips: 3500n,
        postCount: 2n,
        followerDelta: 4n,
        uniqueTippers: 2,
      },
    ];

    const metrics = new JobRunMetrics();
    const store = new InMemoryIntegrityStore();

    const result = await verifyWindowIntegrity({
      db,
      windowStart: 201n,
      windowEnd: 300n,
      storedRows: driftedStoredRows,
      metrics,
      store,
    });

    expect(result.matched).toBe(false);
    expect(result.mismatches.map((m) => m.field)).toEqual(
      expect.arrayContaining(["totalTips", "totalPosts", "checksum"])
    );
    expect(store.records).toHaveLength(1);
    expect(store.records[0]?.matched).toBe(false);
    expect(metrics.getIntegrityMismatchCount("window_processing")).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        alert: "integrity_checksum_mismatch",
        runType: "window_processing",
      }),
      expect.stringContaining("integrity checksum mismatch")
    );

    const prom = metrics.toPrometheus();
    expect(prom).toContain('analytics_oracle_integrity_checks_total{job="window_processing",status="mismatch"} 1');
    expect(prom).toContain('analytics_oracle_integrity_mismatches_total{job="window_processing"} 1');
  });

  it("computes order-independent deterministic checksums across creators", () => {
    const rowA: IntegrityAggregateRow = {
      creatorAddress: CREATOR_A,
      totalTips: 100n,
      postCount: 1n,
      followerDelta: 0n,
      uniqueTippers: 1,
    };
    const rowB: IntegrityAggregateRow = {
      creatorAddress: CREATOR_B,
      totalTips: 200n,
      postCount: 2n,
      followerDelta: 1n,
      uniqueTippers: 2,
    };

    expect(computeAggregateControlTotals([rowA, rowB]).checksum).toBe(
      computeAggregateControlTotals([rowB, rowA]).checksum
    );
  });
});
