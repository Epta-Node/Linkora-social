/**
 * Tests for bearer token authentication on analytics-oracle read endpoints (#2088).
 *
 * Covers:
 *  - Missing / malformed / invalid / stale / expired tokens rejected with standard 401
 *  - Valid bearer token allows access to oracle read endpoints
 *  - Zero-downtime rotation with overlap (both env-based and file-backed)
 *  - Health probes remain unauthenticated
 */

import http from "node:http";
import { mkdtempSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jest } from "@jest/globals";
import type { Pool } from "pg";
import { Keypair } from "@stellar/stellar-sdk";
import { createOracleApp } from "../app.js";
import { AttestationCache } from "../attestation-cache.js";
import {
  ConfigTokenStore,
  StaticTokenStore,
  extractBearerToken,
  loadTokensFromEnv,
  parseTokenEntry,
  verifyBearerToken,
} from "../middleware/auth.js";
import { Signer } from "../signer.js";
import { encodeReport } from "../codec.js";
import type { AnalyticsReport, SignedAttestation } from "../types.js";
import type { Keystore } from "../secrets.js";

jest.mock("../logger.js", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
  default: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const CREATOR = "GBZAZSCCXRMPB4XZLT5K6VYA2PFUIAMH3HLJTXUHPOIFAXDEQECAVXZF";
const SEED = new Uint8Array(32).fill(9);

interface HttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}

function getRequest(
  server: http.Server,
  path: string,
  headers: Record<string, string> = {}
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const addr = server.address() as { port: number };
    const req = http.request(
      {
        host: "127.0.0.1",
        port: addr.port,
        path,
        method: "GET",
        headers,
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk: Buffer) => {
          raw += chunk.toString();
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
          });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function createTestServer(options: {
  tokenStore?: ConfigTokenStore | StaticTokenStore;
  authNow?: () => number;
}) {
  const signer = new Signer(SEED);
  const cache = new AttestationCache<SignedAttestation>({
    maxSize: 100,
    ttlMs: 3600_000,
    statsIntervalMs: 0,
  });

  const report: AnalyticsReport = {
    version: 1,
    creator: Keypair.fromPublicKey(CREATOR).rawPublicKey(),
    windowStart: 100n,
    windowEnd: 200n,
    totalTips: 5000n,
    postCount: 2n,
    followerDelta: 3n,
    uniqueTippers: 2,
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
    txHash: "tx-abc",
    report,
    submittedAt: Date.now(),
  });

  const mockDb = {
    query: jest.fn(async (sql: string) => {
      if (sql.includes("SELECT EXISTS")) {
        return { rows: [{ exists: true }] };
      }
      if (sql.includes("FROM tips t") && sql.includes("LEFT JOIN profiles")) {
        return { rows: [] };
      }
      return { rows: [{ total: "0" }] };
    }),
    connect: jest.fn(async () => ({
      query: jest.fn(async () => ({ rows: [] })),
      release: jest.fn(),
    })),
  } as unknown as Pool;

  const mockKeystore: Keystore = {
    loadSeed: () => SEED,
    reload: () => SEED,
    zeroise: () => undefined,
    pollIntervalMs: 0,
    source: "env:TEST",
    supportsRotation: false,
  };

  const app = createOracleApp({
    db: mockDb,
    rpcUrl: "http://localhost:9999/rpc",
    startTime: Date.now(),
    isStarted: () => true,
    startedAt: () => new Date().toISOString(),
    isShuttingDown: () => false,
    attestationCache: cache,
    signer,
    keystore: mockKeystore,
    tokenStore: options.tokenStore,
    authNow: options.authNow,
    rateLimitMiddleware: (_req, _res, next) => next(),
  });

  const server = app.listen(0);
  const close = (): Promise<void> =>
    new Promise((resolve, reject) => {
      server.close((err) => {
        signer.dispose();
        if (err) reject(err);
        else resolve();
      });
    });

  return { server, close };
}

describe("token parsing & verification helpers", () => {
  it("parses plain tokens and tokens with ISO-8601 expiry", () => {
    const plain = parseTokenEntry("tok_alpha_123");
    expect(plain?.value).toBe("tok_alpha_123");
    expect(plain?.expiresAtMs).toBeUndefined();

    const expiring = parseTokenEntry("tok_old_456@2026-12-31T00:00:00Z");
    expect(expiring?.value).toBe("tok_old_456");
    expect(expiring?.expiresAtMs).toBe(Date.parse("2026-12-31T00:00:00Z"));
  });

  it("extracts bearer token and rejects missing/malformed headers", () => {
    expect(extractBearerToken(undefined)).toEqual({ error: "missing" });
    expect(extractBearerToken("   ")).toEqual({ error: "missing" });
    expect(extractBearerToken("Basic abc")).toEqual({ error: "malformed" });
    expect(extractBearerToken("Bearer")).toEqual({ error: "malformed" });
    expect(extractBearerToken("Bearer a b")).toEqual({ error: "malformed" });
    expect(extractBearerToken("Bearer valid-token-123")).toEqual({ token: "valid-token-123" });
    expect(extractBearerToken("bearer valid-token-123")).toEqual({ token: "valid-token-123" });
  });

  it("loads tokens from ORACLE_API_TOKENS, ORACLE_API_TOKEN, and ORACLE_API_PREVIOUS_TOKEN", () => {
    const tokens = loadTokensFromEnv({
      ORACLE_API_TOKENS: "tok-1, tok-2",
      ORACLE_API_TOKEN: "tok-3",
      ORACLE_API_PREVIOUS_TOKEN: "tok-old",
    });
    expect(tokens.map((t) => t.value)).toEqual(["tok-1", "tok-2", "tok-3", "tok-old"]);
  });

  it("distinguishes active, expired, invalid, and unconfigured verification results", () => {
    const t0 = Date.parse("2026-12-01T00:00:00Z");
    const tAfter = Date.parse("2027-01-01T00:00:00Z");
    const tokens = [parseTokenEntry("tok_new")!, parseTokenEntry("tok_old@2026-12-15T00:00:00Z")!];

    expect(verifyBearerToken("tok_new", [], t0)).toEqual({ valid: false, reason: "unconfigured" });
    expect(verifyBearerToken("tok_new", tokens, t0)).toEqual({ valid: true });
    expect(verifyBearerToken("tok_old", tokens, t0)).toEqual({ valid: true });
    expect(verifyBearerToken("tok_old", tokens, tAfter)).toEqual({
      valid: false,
      reason: "expired",
    });
    expect(verifyBearerToken("tok_wrong", tokens, t0)).toEqual({
      valid: false,
      reason: "invalid",
    });
  });
});

describe("oracle read endpoint bearer authentication (#2088)", () => {
  it("rejects missing, malformed, and invalid tokens with standard 401 responses", async () => {
    const store = new StaticTokenStore(["oracle-token-v1"]);
    const { server, close } = createTestServer({ tokenStore: store });

    try {
      const readPaths = [
        `/attestations/${CREATOR}`,
        "/metrics/cache",
        `/analytics/creators/${CREATOR}/earnings`,
        "/analytics/leaderboard/weekly",
        "/analytics/leaderboard/creators/weekly",
        "/analytics/leaderboard/creators/monthly",
      ];

      for (const path of readPaths) {
        // Missing Authorization header
        const missing = await getRequest(server, path, { "x-request-id": "req-missing" });
        expect(missing.status).toBe(401);
        expect(missing.headers["www-authenticate"]).toContain("Bearer");
        expect(missing.body).toEqual({
          error: {
            code: "UNAUTHORIZED",
            message: expect.stringMatching(/missing bearer token/i),
            requestId: "req-missing",
          },
        });

        // Malformed Authorization scheme
        const malformed = await getRequest(server, path, {
          authorization: "Basic dXNlcjpwYXNz",
        });
        expect(malformed.status).toBe(401);
        expect((malformed.body.error as { code: string }).code).toBe("UNAUTHORIZED");

        // Invalid token
        const invalid = await getRequest(server, path, {
          authorization: "Bearer wrong-token",
        });
        expect(invalid.status).toBe(401);
        expect(invalid.headers["www-authenticate"]).toContain('error="invalid_token"');
        expect((invalid.body.error as { code: string }).code).toBe("UNAUTHORIZED");
      }

      // Health endpoints remain unauthenticated
      const health = await getRequest(server, "/health/live");
      expect(health.status).toBe(200);
    } finally {
      await close();
    }
  });

  it("fails closed when no oracle API tokens are configured", async () => {
    const store = new StaticTokenStore([]);
    const { server, close } = createTestServer({ tokenStore: store });

    try {
      const res = await getRequest(server, `/attestations/${CREATOR}`, {
        authorization: "Bearer any-token",
      });
      expect(res.status).toBe(401);
      expect((res.body.error as { code: string }).code).toBe("UNAUTHORIZED");
    } finally {
      await close();
    }
  });

  it("allows oracle reads with a valid token across all protected endpoints", async () => {
    const store = new StaticTokenStore(["oracle-token-v1"]);
    const { server, close } = createTestServer({ tokenStore: store });

    try {
      const headers = { authorization: "Bearer oracle-token-v1" };

      const att = await getRequest(server, `/attestations/${CREATOR}`, headers);
      expect(att.status).toBe(200);
      expect(att.body.oracleName).toBe("analytics");

      const cache = await getRequest(server, "/metrics/cache", headers);
      expect(cache.status).toBe(200);

      const earnings = await getRequest(server, `/analytics/creators/${CREATOR}/earnings`, headers);
      expect(earnings.status).toBe(200);

      const leaderboard = await getRequest(server, "/analytics/leaderboard/weekly", headers);
      expect(leaderboard.status).toBe(200);
    } finally {
      await close();
    }
  });

  it("accepts both old and new tokens during rotation overlap, then rejects stale token after cutover", async () => {
    const store = new StaticTokenStore(["token-v1"]);
    const { server, close } = createTestServer({ tokenStore: store });

    try {
      // Phase 1: only v1 is active
      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer token-v1" })).status
      ).toBe(200);
      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer token-v2" })).status
      ).toBe(401);

      // Phase 2: overlap window — both v1 and v2 are accepted
      store.setTokens(["token-v2", "token-v1"]);
      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer token-v1" })).status
      ).toBe(200);
      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer token-v2" })).status
      ).toBe(200);

      // Phase 3: cutover complete — v1 removed (stale), only v2 works
      store.setTokens(["token-v2"]);
      const stale = await getRequest(server, "/metrics/cache", {
        authorization: "Bearer token-v1",
      });
      expect(stale.status).toBe(401);
      expect((stale.body.error as { code: string }).code).toBe("UNAUTHORIZED");

      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer token-v2" })).status
      ).toBe(200);
    } finally {
      await close();
    }
  });

  it("automatically rejects an expired overlap token once its expiry passes", async () => {
    let nowMs = Date.parse("2026-12-20T00:00:00Z");
    const store = new StaticTokenStore(["token-v2", "token-v1@2026-12-21T00:00:00Z"]);
    const { server, close } = createTestServer({
      tokenStore: store,
      authNow: () => nowMs,
    });

    try {
      // Before expiry: both old and new work
      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer token-v1" })).status
      ).toBe(200);
      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer token-v2" })).status
      ).toBe(200);

      // After expiry: old token rejected as expired, new token still works
      nowMs = Date.parse("2026-12-21T00:00:01Z");
      const expired = await getRequest(server, "/metrics/cache", {
        authorization: "Bearer token-v1",
      });
      expect(expired.status).toBe(401);
      expect((expired.body.error as { message: string }).message).toMatch(/expired/i);

      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer token-v2" })).status
      ).toBe(200);
    } finally {
      await close();
    }
  });

  it("supports live file-backed rotation with overlap via ORACLE_API_TOKENS_FILE", async () => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-tokens-"));
    const tokenFile = join(dir, "tokens.txt");
    writeFileSync(tokenFile, "file-token-1\n", "utf8");

    const store = new ConfigTokenStore({ env: {}, filePath: tokenFile });
    const { server, close } = createTestServer({ tokenStore: store });

    try {
      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer file-token-1" }))
          .status
      ).toBe(200);

      // Add overlapping token to file and bump mtime
      writeFileSync(tokenFile, "file-token-2\nfile-token-1\n", "utf8");
      const future = new Date(Date.now() + 2000);
      utimesSync(tokenFile, future, future);

      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer file-token-1" }))
          .status
      ).toBe(200);
      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer file-token-2" }))
          .status
      ).toBe(200);

      // Remove old token from file and bump mtime
      writeFileSync(tokenFile, "file-token-2\n", "utf8");
      const later = new Date(Date.now() + 4000);
      utimesSync(tokenFile, later, later);

      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer file-token-1" }))
          .status
      ).toBe(401);
      expect(
        (await getRequest(server, "/metrics/cache", { authorization: "Bearer file-token-2" }))
          .status
      ).toBe(200);
    } finally {
      await close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
