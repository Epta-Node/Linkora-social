import express from "express";
import request from "supertest";
import { createTipsRouter } from "../tips";
import { Database, Tip } from "../../../db";
import { encodeCursor } from "../cursor";

function makeTip(overrides: Partial<Tip> = {}): Tip {
  return {
    id: 1,
    tipper: "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW",
    post_id: 10n,
    amount: 100n,
    fee: 1n,
    ledger: 1000,
    tx_hash: "tx-1",
    ...overrides,
  };
}

function makeDb(overrides: Partial<Database> = {}): Database {
  return {
    listTipsCursor: jest.fn().mockResolvedValue({ tips: [], nextCursor: null }),
    ...overrides,
  } as unknown as Database;
}

function buildApp(db: Database) {
  const app = express();
  app.use(express.json());
  app.use("/tips", createTipsRouter(db));
  return app;
}

function body(res: { body: unknown }): Record<string, unknown> {
  return res.body as Record<string, unknown>;
}

describe("GET /tips — cursor pagination", () => {
  it("returns cursor pagination fields", async () => {
    const db = makeDb({
      listTipsCursor: jest.fn().mockResolvedValue({ tips: [makeTip()], nextCursor: null }),
    });
    const res = await request(buildApp(db)).get("/tips");
    expect(res.status).toBe(200);
    expect(body(res)).toHaveProperty("tips");
    expect(body(res)).toHaveProperty("next_cursor", null);
    expect(body(res)).toHaveProperty("has_more", false);
  });

  it("clamps oversized limit requests to max page size", async () => {
    const listTipsCursor = jest.fn().mockResolvedValue({ tips: [], nextCursor: null });
    const res = await request(buildApp(makeDb({ listTipsCursor }))).get("/tips?limit=999");
    expect(res.status).toBe(200);
    expect(listTipsCursor).toHaveBeenCalledWith(expect.objectContaining({ limit: 100 }));
  });

  it("pages through seeded data without duplicates", async () => {
    // seeded tips: newest first t3, t2, t1
    const t3 = makeTip({ id: 3, post_id: 10n, tx_hash: "tx-3" });
    const t2 = makeTip({ id: 2, post_id: 10n, tx_hash: "tx-2" });
    const t1 = makeTip({ id: 1, post_id: 10n, tx_hash: "tx-1" });
    const cursorAfterPage1 = encodeCursor("2026-01-03T00:00:00.000Z", "3");

    const listTipsCursor = jest
      .fn()
      .mockResolvedValueOnce({ tips: [t3], nextCursor: cursorAfterPage1 })
      .mockResolvedValueOnce({ tips: [t2, t1], nextCursor: null });

    const app = buildApp(makeDb({ listTipsCursor }));

    const page1 = await request(app).get("/tips?limit=1");
    expect(page1.status).toBe(200);
    expect(body(page1).has_more).toBe(true);
    expect(body(page1).next_cursor).toBe(cursorAfterPage1);

    const page2 = await request(app).get(`/tips?limit=2&cursor=${encodeURIComponent(cursorAfterPage1)}`);
    expect(page2.status).toBe(200);
    expect(listTipsCursor).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 2, cursor: cursorAfterPage1 })
    );
    const page2Tips = body(page2).tips as Array<Record<string, unknown>>;
    expect(page2Tips.map((t) => t.id)).toEqual(["2", "1"]);
    expect(body(page2).has_more).toBe(false);
  });

  it("forwards post_id and tipper filters", async () => {
    const listTipsCursor = jest.fn().mockResolvedValue({ tips: [], nextCursor: null });
    await request(buildApp(makeDb({ listTipsCursor }))).get("/tips?post_id=42&tipper=GABC");
    expect(listTipsCursor).toHaveBeenCalledWith(
      expect.objectContaining({ post_id: 42n, tipper: "GABC" })
    );
  });
});
