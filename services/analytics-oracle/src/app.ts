import express, { Express, Request, Response, NextFunction, RequestHandler } from "express";
import helmet from "helmet";
import { Pool } from "pg";
import { randomUUID } from "crypto";
import { z } from "zod";
import { notFoundError, isAppError } from "@linkora/types/src/errors.js";
import { AttestationCache } from "./attestation-cache.js";
import { SignedAttestation } from "./types.js";
import { logger } from "./logger.js";
import { rateLimiter } from "./middleware/rate-limiter.js";
import { createOracleAuthMiddleware, TokenStore } from "./middleware/auth.js";
import { validateParams } from "./middleware/validate.js";
import { createHealthRouter } from "./routes/health.js";
import { createAdminRouter } from "./routes/admin.js";
import { createEarningsRouter } from "./routes/earnings.js";
import { createLeaderboardRouter } from "./routes/leaderboard.js";
import { Keystore } from "./secrets.js";
import { Signer } from "./signer.js";
import { resolveAggregationConfig, type OracleAggregationConfig } from "./aggregation-windows.js";
import { jobRunMetrics } from "./job-metrics.js";

export interface OracleAppDeps {
  db: Pool;
  rpcUrl: string;
  startTime: number;
  isStarted: () => boolean;
  startedAt: () => string | null;
  isShuttingDown: () => boolean;
  attestationCache: AttestationCache<SignedAttestation>;
  signer: Signer;
  keystore: Keystore;
  submitManualAttestation?: (
    creator: string,
    windowStart: bigint,
    windowEnd: bigint
  ) => Promise<string>;
  /** Optional token store override for oracle read authentication (for tests). */
  tokenStore?: TokenStore;
  /** Optional clock override for oracle read token expiry checks (for tests). */
  authNow?: () => number;
  /** Optional custom rate-limit middleware override (for tests). */
  rateLimitMiddleware?: RequestHandler;
  /**
   * Aggregation window configuration (#2086).  Defaults to the startup-
   * validated config from the process environment when omitted.
   */
  aggregation?: OracleAggregationConfig;
}

const creatorParamsSchema = z.object({
  creator: z.string().regex(/^G[A-Z2-7]{55}$/, "Invalid Stellar address format"),
});

function requestIdMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const existing = req.headers["x-request-id"];
  const raw = Array.isArray(existing) ? existing[0] : existing;
  const id = (typeof raw === "string" ? raw : null) ?? randomUUID();
  (req as Request & { requestId: string }).requestId = id;
  next();
}

/**
 * Construct the analytics-oracle Express application.
 *
 * Route authentication boundaries:
 *   - `/health`, `/health/*` — unauthenticated, not rate-limited (k8s probes)
 *   - `/attestations/:creator`, `/metrics/cache`, `/analytics/*` — rate-limited
 *     and protected by bearer token auth (`ORACLE_API_TOKENS` / `ORACLE_API_TOKEN`)
 *   - `/admin/*` (and legacy top-level `/rotate-key`, `/attest`) — rate-limited
 *     and protected by `ADMIN_SECRET`
 */
export function createOracleApp(deps: OracleAppDeps): Express {
  const aggregation = deps.aggregation ?? resolveAggregationConfig();

  const app = express();
  app.use(helmet());
  app.use(express.json());
  app.set("trust proxy", 1);

  app.use(requestIdMiddleware);

  // ── Health endpoints (unauthenticated, exempt from rate limiting) ──────────
  app.use(
    createHealthRouter({
      db: deps.db,
      rpcUrl: deps.rpcUrl,
      startTime: deps.startTime,
      isStarted: deps.isStarted,
      startedAt: deps.startedAt,
      isShuttingDown: deps.isShuttingDown,
    })
  );

  // ── Global rate limiter for all non-health endpoints ───────────────────────
  app.use(deps.rateLimitMiddleware ?? rateLimiter);

  // ── Oracle read endpoints (bearer token authenticated) ─────────────────────
  const oracleAuth = createOracleAuthMiddleware({
    tokenStore: deps.tokenStore,
    now: deps.authNow,
  });

  app.get("/attestations/:creator", oracleAuth, validateParams(creatorParamsSchema), (req, res) => {
    const { creator } = req.params;
    const att = deps.attestationCache.get(creator as string);
    if (!att) {
      const err = notFoundError("no attestation found for this creator");
      res
        .status(err.statusCode)
        .json(err.toJSON((req as Request & { requestId?: string }).requestId));
      return;
    }

    res.json({
      oracleName: att.oracleName,
      signerKey: att.signerKey,
      keyVersion: att.keyVersion,
      rotationEpoch: att.rotationEpoch,
      reportHash: att.reportHash,
      reportCbor: att.reportCbor.toString("hex"),
      signature: att.signature.toString("hex"),
      txHash: att.txHash,
      submittedAt: att.submittedAt,
      report: {
        version: att.report.version,
        creator: Buffer.from(att.report.creator).toString("hex"),
        windowStart: att.report.windowStart.toString(),
        windowEnd: att.report.windowEnd.toString(),
        totalTips: att.report.totalTips.toString(),
        postCount: att.report.postCount.toString(),
        followerDelta: att.report.followerDelta.toString(),
        uniqueTippers: att.report.uniqueTippers,
      },
    });
  });

  app.get("/metrics/cache", oracleAuth, (_req, res) => {
    res.json(deps.attestationCache.getStats());
  });

  app.get("/metrics", oracleAuth, (_req, res) => {
    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    res.send(jobRunMetrics.toPrometheus());
  });

  // ── Active window definitions endpoint (#2086) ─────────────────────────────
  app.get("/analytics/windows", oracleAuth, (_req, res) => {
    res.json({
      windows: aggregation.windows.map((w) => ({
        label: w.label,
        duration_ms: w.durationMs,
      })),
      series_window: aggregation.seriesWindow.label,
      contract_window: aggregation.contractWindow.label,
      leaderboard_periods: aggregation.leaderboardPeriods,
    });
  });

  app.use("/analytics", oracleAuth, createEarningsRouter(deps.db, { aggregation }));
  app.use("/analytics", oracleAuth, createLeaderboardRouter(deps.db, { aggregation }));

  // ── Admin endpoints (authenticated with ADMIN_SECRET) ──────────────────────
  const adminRouter = createAdminRouter({
    signer: deps.signer,
    keystore: deps.keystore,
    invalidateCache: (fingerprint) => deps.attestationCache.setSignerId(fingerprint),
    isReady: deps.isStarted,
    submitManualAttestation: deps.submitManualAttestation,
  });
  app.use("/admin", adminRouter);
  app.use(adminRouter);

  // ── Error handler ──────────────────────────────────────────────────────────
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars
  app.use((err: Error, req: any, res: Response, _next: NextFunction): void => {
    logger.error({ requestId: req.requestId, err }, "Unhandled error");

    const statusCode = isAppError(err) ? err.statusCode : 500;
    const code = isAppError(err) ? err.code : "INTERNAL_ERROR";
    const message = process.env.NODE_ENV === "development" ? err.message : "Internal server error";

    res.status(statusCode).json({
      error: {
        code,
        message,
        requestId: req.requestId,
      },
    });
  });

  return app;
}
