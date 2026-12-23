/**
 * Configurable aggregation windows (issue #2086).
 *
 * Covers:
 *  - resolveAggregationConfig defaults and environment overrides — changing
 *    the env changes the computed windows without any code edit
 *  - every invalid window setting rejects, so the eager config import (which
 *    runs before the server binds its port) fails startup: malformed specs,
 *    out-of-range durations, empty/duplicate/unordered window lists, a series
 *    window shorter than the largest breakdown window, a contract window not
 *    listed among the breakdown windows, and unsupported/duplicate/empty
 *    leaderboard period lists
 *  - windowStartDate truncates to the UTC day
 *  - aggregate-stats derives its label and posting interval from the
 *    configured contract window, and its contract payload names the active
 *    window
 *  - the HTTP surface reflects the active definitions: /analytics/windows
 *    reports them, the earnings dashboard is keyed by the configured window
 *    labels plus allTime, and leaderboard routes exist only for the
 *    configured periods
 *
 * The HTTP cases run against createOracleApp with an injected aggregation
 * config and an in-memory pool stub, mirroring the auth tests' harness.
 */

import http from "node:http";
import type { Pool } from "pg";
import { Keypair } from "@stellar/stellar-sdk";
import { createOracleApp } from "../app.js";
import { AttestationCache } from "../attestation-cache.js";
import { StaticTokenStore } from "../middleware/auth.js";
import { Signer } from "../signer.js";
import { encodeReport } from "../codec.js";
import type { AnalyticsReport, SignedAttestation } from "../types.js";
import type { Keystore } from "../secrets.js";
import {
  MIN_AGGREGATION_WINDOW_MS,
  parseAggregationWindow,
  resolveAggregationConfig,
  windowStartDate,
  type OracleAggregationConfig,
} from "../aggregation-windows.js";
import {
  AGGREGATE_POST_INTERVAL_MS,
  aggregateContractWindowLabel,
  toContractAggregate,
} from "../aggregate-stats.js";

const HOUR = 3_600_000;
const DAY = 86_400_000;

const CREATOR = "GBZAZSCCXRMPB4XZLT5K6VYA2PFUIAMH3HLJTXUHPOIFAXDEQECAVXZF";
const SEED = new Uint8Array(32).fill(7);
const TOKEN = "oracle-token-v1";

function env(overrides: Record<string, string>): NodeJS.ProcessEnv {
  return { ...overrides } as NodeJS.ProcessEnv;
}

describe("resolveAggregationConfig (#2086)", () => {
  it("applies the documented defaults", () => {
    const config = resolveAggregationConfig(env({}));
    expect(config.windows).toEqual([
      { label: "24h", durationMs: DAY },
      { label: "7d", durationMs: 7 * DAY },
      { label: "30d", durationMs: 30 * DAY },
    ]);
    expect(config.seriesWindow).toEqual({ label: "30d", durationMs: 30 * DAY });
    expect(config.contractWindow).toEqual({ label: "24h", durationMs: DAY });
    expect(config.leaderboardPeriods).toEqual(["weekly", "monthly"]);
  });

  it("recomputes the windows from the environment without code edits", () => {
    const config = resolveAggregationConfig(
      env({
        AGGREGATION_WINDOWS: "1h,6h,24h",
        AGGREGATION_SERIES_WINDOW: "7d",
        AGGREGATION_CONTRACT_WINDOW: "6h",
        LEADERBOARD_PERIODS: "monthly",
      })
    );
    expect(config.windows.map((w) => w.label)).toEqual(["1h", "6h", "24h"]);
    expect(config.windows[0]).toEqual({ label: "1h", durationMs: HOUR });
    expect(config.seriesWindow.label).toBe("7d");
    expect(config.contractWindow.label).toBe("6h");
    expect(config.leaderboardPeriods).toEqual(["monthly"]);
  });

  it.each([
    ["malformed spec", { AGGREGATION_WINDOWS: "7d,bogus" }],
    ["zero-length window", { AGGREGATION_WINDOWS: "0d,7d" }],
    ["out-of-range window", { AGGREGATION_WINDOWS: "36500d" }],
    ["empty window list", { AGGREGATION_WINDOWS: "" }],
    ["only blank entries", { AGGREGATION_WINDOWS: " , " }],
    ["duplicate window label", { AGGREGATION_WINDOWS: "24h,24h,7d" }],
    ["non-ascending windows", { AGGREGATION_WINDOWS: "30d,7d" }],
    ["series window below the largest breakdown", { AGGREGATION_SERIES_WINDOW: "1d" }],
    ["malformed series window", { AGGREGATION_SERIES_WINDOW: "one week" }],
    ["contract window missing from the breakdown list", { AGGREGATION_CONTRACT_WINDOW: "48h" }],
    ["unsupported leaderboard period", { LEADERBOARD_PERIODS: "weekly,daily" }],
    ["duplicate leaderboard period", { LEADERBOARD_PERIODS: "weekly,weekly" }],
    ["empty leaderboard period list", { LEADERBOARD_PERIODS: "" }],
  ])("rejects %s so startup validation fails", (_name, overrides) => {
    expect(() => resolveAggregationConfig(env(overrides))).toThrow();
  });
});

describe("parseAggregationWindow (#2086)", () => {
  it("parses minute, hour, and day specs", () => {
    expect(parseAggregationWindow("15m")).toEqual({ label: "15m", durationMs: 900_000 });
    expect(parseAggregationWindow("6h")).toEqual({ label: "6h", durationMs: 6 * HOUR });
    expect(parseAggregationWindow("7d")).toEqual({ label: "7d", durationMs: 7 * DAY });
  });

  it("enforces the duration bounds", () => {
    expect(() => parseAggregationWindow("30s")).toThrow(/Invalid aggregation window spec/);
    expect(() => parseAggregationWindow("0h")).toThrow(/between 1 minute and 10 years/);
    expect(parseAggregationWindow(String(MIN_AGGREGATION_WINDOW_MS / 60_000) + "m")).toMatchObject({
      durationMs: MIN_AGGREGATION_WINDOW_MS,
    });
  });
});

describe("windowStartDate (#2086)", () => {
  it("subtracts the window duration and truncates to the UTC day", () => {
    const now = new Date("2026-12-16T12:34:56.789Z");
    expect(windowStartDate({ label: "7d", durationMs: 7 * DAY }, now)).toEqual(
      new Date("2026-12-09T00:00:00.000Z")
    );
  });
});

describe("aggregate-stats uses the configured contract window (#2086)", () => {
  it("derives the label and posting interval from the active window", () => {
    expect(aggregateContractWindowLabel).toBe("24h");
    expect(AGGREGATE_POST_INTERVAL_MS).toBe(DAY / 4);
  });

  it("maps to contract field names and names the active window", () => {
    const payload = toContractAggregate({
      totalPosts: 3,
      totalTips: "42",
      topCreator: CREATOR,
      windowEndedAt: "2026-12-16T00:00:00.000Z",
    });
    expect(payload).toEqual({
      total_posts_24h: 3,
      total_tips_24h: "42",
      top_creator_24h: CREATOR,
      window_ended_at: "2026-12-16T00:00:00.000Z",
      window_label: "24h",
    });
  });

  it("still rejects invalid aggregate payloads", () => {
    expect(() =>
      toContractAggregate({
        totalPosts: -1,
        totalTips: "1",
        topCreator: CREATOR,
        windowEndedAt: "2026-12-16T00:00:00.000Z",
      })
    ).toThrow();
  });
});

// ── HTTP surface over the active window definitions ──────────────────────────

interface HttpResponse {
  status: number;
  body: Record<string, unknown>;
}

function get(
  server: http.Server,
  path: string,
  headers: Record<string, string> = {}
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const addr = server.address() as { port: number };
    const req = http.request(
      { host: "127.0.0.1", port: addr.port, path, method: "GET", headers },
      (res) => {
        let raw = "";
        res.on("data", (chunk: Buffer) => (raw += chunk.toString()));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: raw ? JSON.parse(raw) : {} })
        );
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function startApp(aggregation: OracleAggregationConfig): Promise<{
  server: http.Server;
  close: () => Promise<void>;
}> {
  const signer = new Signer(SEED);
  const cache = new AttestationCache<SignedAttestation>({
    maxSize: 10,
    ttlMs: 3_600_000,
    statsIntervalMs: 0,
  });
  const report: AnalyticsReport = {
    version: 1,
    creator: Keypair.fromPublicKey(CREATOR).rawPublicKey(),
    windowStart: 1n,
    windowEnd: 2n,
    totalTips: 1n,
    postCount: 1n,
    followerDelta: 0n,
    uniqueTippers: 1,
  };
  const reportCbor = encodeReport(report);
  const { signature, reportHash } = signer.signReport(reportCbor);
  cache.set(CREATOR, {
    oracleName: "analytics",
    signerKey: signer.fingerprint(),
    keyVersion: signer.keyVersion,
    rotationEpoch: signer.rotationEpoch,
    reportCbor,
    reportHash: reportHash.toString("hex"),
    signature,
    txHash: "tx-1",
    report,
    submittedAt: Date.now(),
  });

  // Pool stub: enough rows for the earnings and leaderboard queries to run.
  const db = {
    query: async (sql: string) => {
      if (sql.includes("SELECT EXISTS")) return { rows: [{ exists: true }] };
      if (sql.includes("DATE_TRUNC")) return { rows: [] };
      if (sql.includes("AS total")) return { rows: [{ total: "0" }] };
      return { rows: [] };
    },
  } as unknown as Pool;

  const app = createOracleApp({
    db,
    rpcUrl: "http://127.0.0.1:1",
    startTime: Date.now(),
    isStarted: () => true,
    startedAt: () => new Date().toISOString(),
    isShuttingDown: () => false,
    attestationCache: cache,
    signer,
    keystore: { source: "test" } as unknown as Keystore,
    tokenStore: new StaticTokenStore([TOKEN]),
    rateLimitMiddleware: (_req, _res, next) => next(),
    aggregation,
  });

  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, close: () => new Promise((done) => server.close(() => done())) })
    );
  });
}

const INJECTED: OracleAggregationConfig = {
  windows: [
    { label: "1h", durationMs: HOUR },
    { label: "2h", durationMs: 2 * HOUR },
  ],
  seriesWindow: { label: "2h", durationMs: 2 * HOUR },
  contractWindow: { label: "1h", durationMs: HOUR },
  leaderboardPeriods: ["monthly"],
};

describe("HTTP outputs reference the active window definitions (#2086)", () => {
  let server: http.Server;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ server, close } = await startApp(INJECTED));
  });

  afterAll(async () => {
    await close();
  });

  it("requires a bearer token on /analytics/windows", async () => {
    const res = await get(server, "/analytics/windows");
    expect(res.status).toBe(401);
  });

  it("reports the active window definitions on /analytics/windows", async () => {
    const res = await get(server, "/analytics/windows", {
      authorization: `Bearer ${TOKEN}`,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      windows: [
        { label: "1h", duration_ms: HOUR },
        { label: "2h", duration_ms: 2 * HOUR },
      ],
      series_window: "2h",
      contract_window: "1h",
      leaderboard_periods: ["monthly"],
    });
  });

  it("keys the earnings dashboard by the configured window labels", async () => {
    const res = await get(server, `/analytics/creators/${CREATOR}/earnings`, {
      authorization: `Bearer ${TOKEN}`,
    });
    expect(res.status).toBe(200);
    expect(res.body.windows).toEqual(["1h", "2h"]);
    expect(res.body.seriesWindow).toBe("2h");
    for (const key of ["totalTips", "poolFees", "governanceRewards"]) {
      expect(Object.keys(res.body[key] as object).sort()).toEqual(["1h", "2h", "allTime"]);
    }
  });

  it("serves leaderboard routes only for the configured periods", async () => {
    const headers = { authorization: `Bearer ${TOKEN}` };

    const monthly = await get(server, "/analytics/leaderboard/creators/monthly", headers);
    expect(monthly.status).toBe(200);
    expect(monthly.body.period).toBe("monthly");

    const weekly = await get(server, "/analytics/leaderboard/creators/weekly", headers);
    expect(weekly.status).toBe(404);
  });
});
