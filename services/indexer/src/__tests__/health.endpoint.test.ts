import request from "supertest";
import type { Pool } from "pg";
import { createApp } from "../api";
import { HealthMonitor } from "../services/health-monitor";
import type { Database } from "../db";

const stubDb = {} as Database;

function stubPool(): Pool {
  return {
    query: jest.fn().mockResolvedValue({ rows: [{ "?column?": 1 }] }),
    totalCount: 1,
    idleCount: 1,
    waitingCount: 0,
  } as unknown as Pool;
}

describe("GET /health", () => {
  const originalFetch = global.fetch;

  beforeAll(() => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it("responds with success status and expected health fields", async () => {
    const monitor = new HealthMonitor(stubPool(), "https://rpc.example", () => ({
      store: "redis",
      shared: true,
    }));
    const app = createApp(stubDb, stubPool(), monitor);

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body).toEqual(
      expect.objectContaining({
        status: "ok",
        uptime: expect.any(Number),
        version: expect.any(String),
        commit: expect.any(String),
        rateLimiter: { store: "redis", shared: true },
      })
    );
    expect(res.body.checks).toEqual(
      expect.objectContaining({
        db: expect.any(Object),
        stellarRpc: expect.any(Object),
        eventStream: expect.any(Object),
        rateLimiter: { store: "redis", shared: true },
      })
    );
    expect(res.body.backfill).toEqual(
      expect.objectContaining({ active: false })
    );
  });
});
