/**
 * Weekly and monthly creator leaderboards (#2091): UTC window alignment, SQL
 * aggregation against real PostgreSQL, and the paginated HTTP endpoints.
 */

import http from "node:http";
import { AddressInfo } from "node:net";
import express from "express";
import type { Pool } from "pg";
import { getLeaderboardWindow, queryCreatorLeaderboard } from "../leaderboard.js";
import { createLeaderboardRouter, type CreatorLeaderboardResponse } from "../routes/leaderboard.js";
import { createTestDatabase, type TestDbFixture } from "./helpers/test-db.js";

const ALICE = "GA_ALICE";
const BOB = "GB_BOB";
const CAROL = "GC_CAROL";

type LeaderboardBody = CreatorLeaderboardResponse & { week_start?: string };

function windowIso(period: "weekly" | "monthly", reference: string): [string, string] {
  const { start, end } = getLeaderboardWindow(period, new Date(reference));
  return [start.toISOString(), end.toISOString()];
}

describe("getLeaderboardWindow", () => {
  it("aligns weeks to Monday 00:00 UTC", () => {
    const week = ["2026-12-14T00:00:00.000Z", "2026-12-21T00:00:00.000Z"];
    expect(windowIso("weekly", "2026-12-14T00:00:00.000Z")).toEqual(week);
    expect(windowIso("weekly", "2026-12-16T12:00:00.000Z")).toEqual(week);
    // Sunday belongs to the week that started the previous Monday.
    expect(windowIso("weekly", "2026-12-20T23:59:59.999Z")).toEqual(week);
    expect(windowIso("weekly", "2026-12-21T00:00:00.000Z")[0]).toBe(week[1]);
  });

  it("handles weeks that span a year boundary", () => {
    expect(windowIso("weekly", "2027-01-01T08:00:00.000Z")).toEqual([
      "2026-12-28T00:00:00.000Z",
      "2027-01-04T00:00:00.000Z",
    ]);
  });

  it("aligns months to the 1st at 00:00 UTC, including December and leap years", () => {
    expect(windowIso("monthly", "2026-12-31T23:59:59.999Z")).toEqual([
      "2026-12-01T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
    ]);
    expect(windowIso("monthly", "2028-02-29T12:00:00.000Z")).toEqual([
      "2028-02-01T00:00:00.000Z",
      "2028-03-01T00:00:00.000Z",
    ]);
  });

  it("uses the UTC day even when the reference carries another offset", () => {
    // 23:30 on Sunday in New York is already Monday in UTC.
    expect(windowIso("weekly", "2026-12-20T23:30:00.000-05:00")[0]).toBe(
      "2026-12-21T00:00:00.000Z"
    );
  });
});

describe("creator leaderboards", () => {
  let fixture: TestDbFixture;

  beforeAll(async () => {
    fixture = await createTestDatabase();
  }, 30_000);

  afterAll(async () => {
    if (fixture) await fixture.close();
  }, 15_000);

  beforeEach(async () => {
    await fixture.reset();
    await fixture.pool.query(`INSERT INTO profiles (address, username) VALUES ($1, 'alice')`, [
      ALICE,
    ]);
    await fixture.pool.query(
      `INSERT INTO posts (id, author, content, created_at, deleted_at) VALUES
        (1, $1, 'a', '2026-10-01', NULL),
        (2, $2, 'b', '2026-10-01', NULL),
        (3, $3, 'c', '2026-10-01', NULL),
        (4, $3, 'deleted', '2026-10-01', '2026-11-01')`,
      [ALICE, BOB, CAROL]
    );
    await fixture.pool.query(
      `INSERT INTO tips (post_id, tipper, amount, fee, created_at, tx_hash) VALUES
        (1, 'T1', 500,  5, '2026-12-01T00:00:00Z', 'month-start'),
        (1, 'T1', 100,  1, '2026-12-13T23:59:59Z', 'before-week'),
        (2, 'T1', 300,  3, '2026-12-14T00:00:00Z', 'week-start'),
        (1, 'T1', 200,  2, '2026-12-15T00:00:00Z', 'mid-week-1'),
        (1, 'T2', 100,  1, '2026-12-20T23:59:59Z', 'week-last-second'),
        (3, 'T1', 50,   1, '2026-12-16T00:00:00Z', 'mid-week-2'),
        (4, 'T1', 9999, 9, '2026-12-16T00:00:00Z', 'deleted-post'),
        (2, 'T2', 700,  7, '2026-12-21T00:00:00Z', 'next-week'),
        (3, 'T2', 8000, 8, '2027-01-01T00:00:00Z', 'next-month')`
    );
  });

  it("ranks creators inside the half-open weekly window", async () => {
    const window = getLeaderboardWindow("weekly", new Date("2026-12-16T12:00:00Z"));
    const page = await queryCreatorLeaderboard(fixture.pool, window, { limit: 10, offset: 0 });

    expect(page.total).toBe(3);
    // Alice and Bob tie on 300; Alice wins on tip count.
    expect(page.creators).toEqual([
      {
        rank: 1,
        address: ALICE,
        handle: "alice",
        total_tips: "300",
        tip_count: 2,
        unique_tippers: 2,
      },
      { rank: 2, address: BOB, handle: null, total_tips: "300", tip_count: 1, unique_tippers: 1 },
      { rank: 3, address: CAROL, handle: null, total_tips: "50", tip_count: 1, unique_tippers: 1 },
    ]);
  });

  it("ranks creators inside the monthly window", async () => {
    const window = getLeaderboardWindow("monthly", new Date("2026-12-16T12:00:00Z"));
    const page = await queryCreatorLeaderboard(fixture.pool, window, { limit: 10, offset: 0 });

    expect(page.creators.map((c) => [c.address, c.total_tips])).toEqual([
      [BOB, "1000"],
      [ALICE, "900"],
      [CAROL, "50"],
    ]);
  });

  describe("HTTP endpoints", () => {
    async function withServer(
      db: Pool,
      run: (
        get: (path: string) => Promise<{ status: number; body: LeaderboardBody }>
      ) => Promise<void>
    ): Promise<void> {
      const app = express();
      app.use(
        "/analytics",
        createLeaderboardRouter(db, { now: () => new Date("2026-12-16T12:00:00Z") })
      );
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      try {
        await run(async (path) => {
          const res = await fetch(`http://127.0.0.1:${port}/analytics/leaderboard/${path}`);
          return { status: res.status, body: (await res.json()) as LeaderboardBody };
        });
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    }

    it("pages through every creator exactly once", async () => {
      await withServer(fixture.pool, async (get) => {
        const first = await get("creators/weekly?limit=2");
        expect(first.status).toBe(200);
        expect(first.body).toMatchObject({
          period: "weekly",
          window_start: "2026-12-14T00:00:00.000Z",
          window_end: "2026-12-21T00:00:00.000Z",
          total: 3,
          limit: 2,
          offset: 0,
          has_more: true,
        });

        const second = await get("creators/weekly?limit=2&offset=2");
        expect(second.body).toMatchObject({ total: 3, offset: 2, has_more: false });

        const seen = [...first.body.creators, ...second.body.creators];
        expect(seen.map((c) => c.address)).toEqual([ALICE, BOB, CAROL]);
        expect(seen.map((c) => c.rank)).toEqual([1, 2, 3]);
      });
    });

    it("keeps equal creators in a stable order across pages", async () => {
      await fixture.pool.query("TRUNCATE tips");
      await fixture.pool.query(
        `INSERT INTO tips (post_id, tipper, amount, fee, created_at, tx_hash) VALUES
          (3, 'T1', 10, 1, '2026-12-15', 'x'),
          (1, 'T1', 10, 1, '2026-12-15', 'y'),
          (2, 'T1', 10, 1, '2026-12-15', 'z')`
      );
      await withServer(fixture.pool, async (get) => {
        const addresses: string[] = [];
        for (const offset of [0, 1, 2]) {
          const { body } = await get(`creators/weekly?limit=1&offset=${offset}`);
          addresses.push(body.creators[0]!.address);
        }
        expect(addresses).toEqual([ALICE, BOB, CAROL]);
      });
    });

    it("returns an empty list for periods without tips and offsets past the end", async () => {
      await withServer(fixture.pool, async (get) => {
        for (const path of [
          "creators/weekly?date=2020-01-01",
          "creators/monthly?date=2020-01-01",
        ]) {
          const { status, body } = await get(path);
          expect(status).toBe(200);
          expect(body).toMatchObject({ creators: [], total: 0, has_more: false });
        }

        const pastEnd = await get("creators/monthly?offset=50");
        expect(pastEnd.status).toBe(200);
        expect(pastEnd.body).toMatchObject({ creators: [], total: 3, has_more: false });
      });
    });

    it("rejects invalid query parameters", async () => {
      await withServer(fixture.pool, async (get) => {
        for (const query of [
          "limit=0",
          "limit=101",
          "offset=-1",
          "date=yesterday",
          "date=2026-02-30",
        ]) {
          expect((await get(`creators/weekly?${query}`)).status).toBe(400);
        }
      });
    });

    it("caches a page and keeps periods, windows and pages apart", async () => {
      let queries = 0;
      const counting = {
        query: (...args: Parameters<Pool["query"]>) => {
          queries++;
          return fixture.pool.query(...args);
        },
      } as unknown as Pool;

      await withServer(counting, async (get) => {
        const miss = await get("creators/weekly");
        const afterMiss = queries;
        expect(await get("creators/weekly")).toEqual(miss);
        // Same window, addressed by date.
        expect(await get("creators/weekly?date=2026-12-14")).toEqual(miss);
        expect(queries).toBe(afterMiss);

        await get("creators/monthly");
        await get("creators/weekly?offset=1");
        await get("creators/weekly?date=2026-12-07");
        expect(queries).toBe(afterMiss * 4);
      });
    });

    it("reports the UTC week start on the existing tipper leaderboard", async () => {
      await withServer(fixture.pool, async (get) => {
        const { status, body } = await get("weekly");
        expect(status).toBe(200);
        expect(body.week_start).toBe("2026-12-14T00:00:00.000Z");
      });
    });

    it("returns 500 without leaking details when the database fails", async () => {
      const broken = {
        query: () => Promise.reject(new Error("secret connection string")),
      } as unknown as Pool;
      await withServer(broken, async (get) => {
        const { status, body } = await get("creators/weekly");
        expect(status).toBe(500);
        expect(JSON.stringify(body)).not.toContain("secret");
      });
    });
  });
});
