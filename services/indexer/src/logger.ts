import { Request, Response, NextFunction } from "express";
import {
  logger as coreLogger,
  newRequestId,
  runWithLogContext,
  sanitizeRequestId,
} from "./log";

export {
  componentLogger,
  createLogger,
  currentLogContext,
  DEFAULT_REDACT_KEYS,
  newRequestId,
  redactDeep,
  resolveRedactKeys,
  runWithLogContext,
  sanitizeRequestId,
  setLogSinkForTests,
} from "./log";
export type { ComponentLogger, LogContext } from "./log";

// ── Logger setup ──────────────────────────────────────────────────────────────

/**
 * Singleton Pino logger for the indexer service (Issues #1757, #2041).
 *
 * The logger itself lives in ./log (no Express dependency, so the ingest loop
 * can use it). Every line is JSON with `level` (label), `time` (ISO),
 * `service`, `component` and — while an API request or ingest batch is being
 * handled — `requestId`. Sensitive keys are redacted at any depth; see
 * `DEFAULT_REDACT_KEYS` and the `LOG_REDACT_KEYS` env var.
 */
export const logger = coreLogger;

// ── Request context with correlation ID ──────────────────────────────────────
//
// Every incoming request is tagged with a `correlationId` (UUID v4).
// The value is taken from the X-Correlation-ID request header when provided
// (so upstream services can propagate their own ID) or generated fresh.
// It is echoed back in the X-Correlation-ID response header and included in
// every log entry produced during the request so that all log lines for a
// single request can be correlated in a log aggregator.

interface RequestContext {
  requestId: string;
  /** Alias for requestId — preferred name per issue #1757. */
  correlationId: string;
  startTime: number;
  stellarAddress?: string;
  userId?: string;
  ipAddress?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      context?: RequestContext;
    }
  }
}

// ── Abuse tracking (simple in-memory store) ──────────────────────────────────

export interface AbuseEntry {
  count: number;
  windowStart: number;
}

export const MAX_ABUSE_ENTRIES = 1000;
export const ABUSE_THRESHOLD = 5; // 5 429s in 60s = abuse
export const ABUSE_WINDOW_MS = 60_000;

export const abuseTracker = new Map<string, AbuseEntry>();

export function clearAbuseTracker(): void {
  abuseTracker.clear();
}

export function recordAbuseAttempt(ipAddress: string): void {
  const now = Date.now();
  const entry = abuseTracker.get(ipAddress);

  if (!entry || now - entry.windowStart > ABUSE_WINDOW_MS) {
    if (!entry && abuseTracker.size >= MAX_ABUSE_ENTRIES) {
      // First pass: clean up expired entries
      for (const [key, val] of abuseTracker.entries()) {
        if (now - val.windowStart > ABUSE_WINDOW_MS) {
          abuseTracker.delete(key);
        }
      }
      // If still at or over capacity, evict the oldest entry (LRU)
      if (abuseTracker.size >= MAX_ABUSE_ENTRIES) {
        const oldestKey = abuseTracker.keys().next().value;
        if (oldestKey !== undefined) {
          abuseTracker.delete(oldestKey);
        }
      }
    }
    abuseTracker.set(ipAddress, { count: 1, windowStart: now });
  } else {
    entry.count++;
    // Re-insert to keep LRU order updated
    abuseTracker.delete(ipAddress);
    abuseTracker.set(ipAddress, entry);
    if (entry.count > ABUSE_THRESHOLD) {
      logger.error(
        {
          ipAddress,
          count: entry.count,
          windowSeconds: Math.floor(ABUSE_WINDOW_MS / 1000),
        },
        "Abuse pattern detected: excessive 429 responses"
      );
    }
  }
}

import { getClientIP } from "./middleware/rateLimit";
import { streamHealth } from "./metrics";

// ── Request logging middleware ────────────────────────────────────────────────
//
// Attaches a correlationId to every request (issue #1757):
//   - Reads X-Correlation-ID from the incoming request if present, otherwise
//     generates a fresh UUID v4.
//   - Stores it in req.context so it can be propagated through all service
//     calls and included in every log entry.
//   - Echoes it back in the X-Correlation-ID response header.
//   - Logs request start (method, path, correlationId) and completion
//     (method, path, status, latency, correlationId).

export function requestLoggingMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Honour an id sent by an upstream proxy/gateway (X-Request-ID or the older
  // X-Correlation-ID), but only if it is short and log-safe; otherwise mint one.
  const correlationId =
    sanitizeRequestId(req.headers["x-request-id"]) ??
    sanitizeRequestId(req.headers["x-correlation-id"]) ??
    newRequestId();

  const startTime = Date.now();
  const ipAddress = getClientIP(req);

  req.context = { requestId: correlationId, correlationId, startTime, ipAddress };

  // Echo the id so callers can match their own request.
  res.setHeader("X-Request-ID", correlationId);
  res.setHeader("X-Correlation-ID", correlationId);

  // Everything below — this middleware's own lines, every later middleware,
  // route handler, DB helper and awaited continuation — runs inside this
  // context, so each log line for the request carries `requestId` and
  // `component: "api"` without callers passing them explicitly (#2041).
  runWithLogContext({ requestId: correlationId, component: "api" }, () => {
    logger.info(
      { correlationId, method: req.method, path: req.path, ipAddress },
      "Incoming request"
    );

    // Capture the response end to log completion with latency.
    const originalSend = res.send;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    res.send = function (data: any) {
      const duration = Date.now() - startTime;
      const userId = req.context?.stellarAddress ?? req.context?.userId;
      const logData = {
        correlationId,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        duration,
        ipAddress,
        // The ledger the indexer had committed when this response was built,
        // so an API answer can be joined with the ingest batch that produced
        // its data (ingest lines carry ledgerFrom/ledgerTo).
        indexedLedger: streamHealth.lastIngestedLedger,
        ...(userId && { userId }),
      };

      // `send` can be invoked from a callback outside the request's async
      // chain; re-enter the context so the completion line still carries it.
      runWithLogContext({ requestId: correlationId, component: "api" }, () => {
        if (duration > 500) {
          logger.warn(logData, "Slow request");
        } else {
          logger.info(logData, "Request completed");
        }
      });

      if (res.statusCode === 429) {
        recordAbuseAttempt(ipAddress);
      }

      return originalSend.call(this, data);
    };

    next();
  });
}

// ── Query duration logging helper ─────────────────────────────────────────────
//
// Wrap a database query so the elapsed time is logged at DEBUG level with the
// correlationId of the request that triggered it (issue #1757).
//
// Usage:
//   const rows = await loggedQuery(db, 'SELECT …', params, correlationId);

export async function loggedQuery<T>(
  queryFn: () => Promise<T>,
  label: string,
  correlationId?: string
): Promise<T> {
  const start = Date.now();
  try {
    const result = await queryFn();
    const duration = Date.now() - start;
    logger.debug({ correlationId, query: label, duration }, "Database query completed");
    return result;
  } catch (err) {
    const duration = Date.now() - start;
    logger.error({ correlationId, query: label, duration, err }, "Database query failed");
    throw err;
  }
}

// ── Health check state ────────────────────────────────────────────────────────

interface HealthState {
  dbConnected: boolean;
  rpcConnected: boolean;
  startTime: number;
}

export const healthState: HealthState = {
  dbConnected: false,
  rpcConnected: false,
  startTime: Date.now(),
};

export function getHealth() {
  const uptime = Math.floor((Date.now() - healthState.startTime) / 1000);
  return {
    status: healthState.dbConnected && healthState.rpcConnected ? "ok" : "degraded",
    uptime,
    dbConnected: healthState.dbConnected,
    rpcConnected: healthState.rpcConnected,
  };
}

export default logger;
