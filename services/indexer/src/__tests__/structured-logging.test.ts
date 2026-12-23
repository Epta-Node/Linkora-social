/**
 * Structured logging (issue #2041).
 *
 * - Every line is valid JSON with level, time, component and (while handling
 *   a request or ingest batch) requestId.
 * - A request id appears on every log line emitted while handling that
 *   request, including lines from async handlers and component loggers.
 * - Redacted fields never appear in output, at any nesting depth.
 */

import express from "express";
import request from "supertest";
import {
  componentLogger,
  createLogger,
  logger,
  newRequestId,
  redactDeep,
  requestLoggingMiddleware,
  resolveRedactKeys,
  runWithLogContext,
  setLogSinkForTests,
} from "../logger";

interface Captured {
  raw: string[];
  lines: Array<Record<string, unknown>>;
}

function memorySink(): { sink: { write: (chunk: string) => void }; captured: Captured } {
  const captured: Captured = { raw: [], lines: [] };
  return {
    captured,
    sink: {
      write(chunk: string) {
        for (const line of chunk.split("\n").filter(Boolean)) {
          captured.raw.push(line);
          captured.lines.push(JSON.parse(line)); // throws → test fails on invalid JSON
        }
      },
    },
  };
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe("createLogger — line shape", () => {
  it("emits JSON with a level label, ISO time, service and component", () => {
    const { sink, captured } = memorySink();
    const log = createLogger({ destination: sink, level: "debug" });

    log.info({ foo: 1 }, "hello");
    log.warn("plain message");

    expect(captured.lines).toHaveLength(2);
    for (const line of captured.lines) {
      expect(typeof line.level).toBe("string");
      expect(line.time).toMatch(ISO_TIME);
      expect(line.service).toBe("indexer");
      expect(line.component).toBe("indexer");
      expect(typeof line.msg).toBe("string");
    }
    expect(captured.lines[0]).toMatchObject({ level: "info", foo: 1, msg: "hello" });
    expect(captured.lines[1]).toMatchObject({ level: "warn", msg: "plain message" });
  });

  it("adds requestId and component from the active context, and nests contexts", async () => {
    const { sink, captured } = memorySink();
    const log = createLogger({ destination: sink });

    log.info("outside");
    await runWithLogContext({ requestId: "req-1", component: "api" }, async () => {
      log.info("sync");
      await new Promise((resolve) => setTimeout(resolve, 1));
      log.info("after await");
      runWithLogContext({ step: "inner" }, () => log.info("nested"));
    });

    const [outside, sync, afterAwait, nested] = captured.lines;
    expect(outside.requestId).toBeUndefined();
    expect(outside.component).toBe("indexer");
    expect(sync).toMatchObject({ requestId: "req-1", component: "api" });
    expect(afterAwait).toMatchObject({ requestId: "req-1", component: "api" });
    expect(nested).toMatchObject({ requestId: "req-1", component: "api", step: "inner" });
  });

  it("lets call-site fields win without emitting duplicate keys", () => {
    const { sink, captured } = memorySink();
    const log = createLogger({ destination: sink });

    runWithLogContext({ requestId: "ctx", component: "api" }, () =>
      log.info({ component: "override" }, "explicit")
    );

    const raw = captured.raw[0];
    expect(raw.match(/"component":/g)).toHaveLength(1);
    expect(captured.lines[0].component).toBe("override");
    expect(captured.lines[0].requestId).toBe("ctx");
  });

  it("componentLogger tags lines with its component and keeps the request id", () => {
    const { sink, captured } = memorySink();
    const base = createLogger({ destination: sink });
    const ingest = componentLogger("ingest", base);

    ingest.info("no context");
    runWithLogContext({ requestId: "ingest-abc" }, () => ingest.warn({ ledger: 9 }, "in batch"));

    expect(captured.lines[0]).toMatchObject({ component: "ingest", msg: "no context" });
    expect(captured.lines[0].requestId).toBeUndefined();
    expect(captured.lines[1]).toMatchObject({
      component: "ingest",
      requestId: "ingest-abc",
      ledger: 9,
      level: "warn",
    });
  });
});

describe("redaction", () => {
  const SECRETS = [
    "S-SECRET-SEED-VALUE",
    "hunter2-password",
    "Bearer abc.def.ghi",
    "deep-private-key",
    "array-token-value",
    "custom-field-value",
  ];

  it("never writes redacted fields, at any depth, including custom keys", () => {
    const { sink, captured } = memorySink();
    const log = createLogger({
      destination: sink,
      redactKeys: resolveRedactKeys({ LOG_REDACT_KEYS: "sessionNonce, internalNote" }),
    });

    log.info(
      {
        seed: SECRETS[0],
        user: { name: "alice", password: SECRETS[1] },
        req: { headers: { authorization: SECRETS[2], accept: "json" } },
        wallet: { keys: { nested: { privateKey: SECRETS[3] } } },
        items: [{ token: SECRETS[4] }, { ok: true }],
        sessionNonce: SECRETS[5],
        Password: "case-insensitive-too",
      },
      "sensitive payload"
    );

    const raw = captured.raw.join("\n");
    for (const secret of [...SECRETS, "case-insensitive-too"]) {
      expect(raw).not.toContain(secret);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const line = captured.lines[0] as Record<string, any>;
    expect(line.seed).toBe("[REDACTED]");
    expect(line.user).toEqual({ name: "alice", password: "[REDACTED]" });
    expect(line.req.headers.authorization).toBe("[REDACTED]");
    expect(line.req.headers.accept).toBe("json");
    expect(line.wallet.keys.nested.privateKey).toBe("[REDACTED]");
    expect(line.items[0].token).toBe("[REDACTED]");
    expect(line.items[1]).toEqual({ ok: true });
    expect(line.sessionNonce).toBe("[REDACTED]");
  });

  it("redactDeep leaves non-listed fields intact and survives cycles", () => {
    const node: Record<string, unknown> = { keep: 1, secret: "x" };
    node.self = node;
    const out = redactDeep(node, new Set(["secret"])) as Record<string, unknown>;
    expect(out.keep).toBe(1);
    expect(out.secret).toBe("[REDACTED]");
    expect(out.self).toBe("[Circular]");
    // Input is not mutated.
    expect(node.secret).toBe("x");
  });

  it("truncates beyond the depth limit instead of emitting unchecked values", () => {
    let deep: Record<string, unknown> = { password: "too-deep-secret" };
    for (let i = 0; i < 20; i++) deep = { next: deep };
    const serialized = JSON.stringify(redactDeep(deep, new Set(["password"])));
    expect(serialized).not.toContain("too-deep-secret");
    expect(serialized).toContain("[Truncated]");
  });
});

describe("requestLoggingMiddleware — request id on every line", () => {
  let restore: () => void;
  let captured: Captured;

  beforeEach(() => {
    const mem = memorySink();
    captured = mem.captured;
    restore = setLogSinkForTests(mem.sink);
  });

  afterEach(() => restore());

  function buildApp() {
    const app = express();
    app.use(requestLoggingMiddleware);
    const db = componentLogger("db");
    app.get("/work", async (_req, res) => {
      logger.info("handler start");
      await new Promise((resolve) => setTimeout(resolve, 2));
      db.debug("query ran");
      logger.info({ password: "hunter2" }, "handler done");
      res.json({ ok: true });
    });
    return app;
  }

  it("threads an upstream X-Request-ID through handler logs and echoes it", async () => {
    const res = await request(buildApp()).get("/work").set("X-Request-ID", "req-abc-123");

    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBe("req-abc-123");
    expect(res.headers["x-correlation-id"]).toBe("req-abc-123");

    const messages = captured.lines.map((l) => l.msg);
    expect(messages).toEqual(
      expect.arrayContaining(["Incoming request", "handler start", "handler done", "Request completed"])
    );
    for (const line of captured.lines) {
      expect(line.requestId).toBe("req-abc-123");
      expect(typeof line.level).toBe("string");
      expect(line.time).toMatch(ISO_TIME);
      expect(typeof line.component).toBe("string");
    }
    expect(captured.raw.join("\n")).not.toContain("hunter2");
  });

  it("mints a fresh id per request and never mixes ids between requests", async () => {
    const app = buildApp();
    const [a, b] = await Promise.all([request(app).get("/work"), request(app).get("/work")]);
    const idA = a.headers["x-request-id"];
    const idB = b.headers["x-request-id"];

    expect(idA).toMatch(/^[0-9a-f-]{36}$/);
    expect(idB).toMatch(/^[0-9a-f-]{36}$/);
    expect(idA).not.toBe(idB);

    const ids = new Set(captured.lines.map((l) => l.requestId));
    expect(ids).toEqual(new Set([idA, idB]));
    const perRequest = (id: string) => captured.lines.filter((l) => l.requestId === id).length;
    expect(perRequest(idA)).toBe(perRequest(idB));
  });

  it("rejects unsafe upstream ids instead of writing them to logs", async () => {
    const res = await request(buildApp())
      .get("/work")
      .set("X-Request-ID", "x".repeat(500));
    const id = res.headers["x-request-id"];

    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    for (const line of captured.lines) {
      expect(line.requestId).toBe(id);
    }
  });
});

describe("ingest batches", () => {
  it("carry one ingest request id and the ledger range on every line", async () => {
    const { sink, captured } = memorySink();
    const restore = setLogSinkForTests(sink);
    try {
      const requestId = newRequestId("ingest");
      const ingest = componentLogger("ingest");

      await runWithLogContext({ requestId, component: "ingest", ledgerFrom: 10, ledgerTo: 12 }, async () => {
        logger.info("pipeline start");
        await Promise.resolve();
        ingest.info({ events: 3 }, "batch committed");
      });

      expect(requestId).toMatch(/^ingest-[0-9a-f-]{36}$/);
      expect(captured.lines).toHaveLength(2);
      for (const line of captured.lines) {
        expect(line).toMatchObject({ requestId, component: "ingest", ledgerFrom: 10, ledgerTo: 12 });
      }
    } finally {
      restore();
    }
  });
});
