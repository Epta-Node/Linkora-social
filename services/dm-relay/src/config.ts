/**
 * DM relay configuration.
 *
 * Rate limiting
 * ─────────────
 * REDIS_URL                   — Shared Redis endpoint backing the HTTP and
 *                               WebSocket rate limiters. REQUIRED when
 *                               NODE_ENV=production; without it every replica
 *                               keeps its own counters and the effective limit
 *                               becomes RATE_LIMIT × replicaCount.
 * ALLOW_IN_MEMORY_RATE_LIMIT  — Explicit opt-out allowing the in-memory store
 *                               in production. Only safe for single-replica
 *                               deployments.
 *
 * WebSocket (#2077, #2078, #2079)
 * ───────────────────────────────
 * WS_AUTH_TIMEOUT_MS          — How long a client has to answer the signed
 *                               challenge before it is disconnected.
 * WS_MESSAGE_RATE_PER_SEC     — Sustained frames per second per connection.
 * WS_MESSAGE_BURST            — Frames one connection may send at once.
 * WS_MESSAGE_LIMITS_FILE      — Optional JSON file overriding the two limits
 *                               above; changes apply without a restart.
 * OFFLINE_QUEUE_MAX_PER_CONVERSATION — Messages buffered per conversation for
 *                               an offline recipient.
 *
 * Delivery retry (#2083)
 * ─────────────────────
 * DELIVERY_RETRY_MAX_ATTEMPTS — Push attempts per message, including the
 *                               first (default 5).
 * DELIVERY_RETRY_BASE_BACKOFF_MS — Delay before the first retry (default
 *                               250 ms); doubles on every later retry.
 * DELIVERY_RETRY_MAX_BACKOFF_MS — Cap on one backoff delay (default 8000 ms).
 *                               Validated against the base at startup.
 *
 * Connection pool settings (issue #888)
 * ──────────────────────────────────────
 * DB_POOL_MAX                 — Maximum PostgreSQL pool connections (default 20).
 * DB_POOL_IDLE_TIMEOUT_MS     — Milliseconds an idle connection is kept before
 *                               being closed (default 30000).
 * DB_POOL_CONNECTION_TIMEOUT_MS — Milliseconds to wait for a connection before
 *                               failing (default 2000).
 * DB_POOL_STATS_INTERVAL_MS   — How often to log pool utilisation (active,
 *                               idle, waiting). 0 (default) disables it.
 */

import { resolveRateLimitEnv } from "@linkora/types/src/rate-limit-env";
import { resolveDeliveryRetryOptions } from "./delivery-retry";

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

export function optionalInt(name: string, defaultValue: number): number {
  const raw = process.env[name];
  if (!raw) return defaultValue;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed)) throw new Error(`Invalid integer for ${name}: ${raw}`);
  return parsed;
}

function positiveInt(name: string, defaultValue: number): number {
  const value = optionalInt(name, defaultValue);
  if (value < 1) throw new Error(`${name} must be at least 1, got ${value}`);
  return value;
}

export function loadConfig() {
  // Throws when NODE_ENV=production and no shared rate-limit store is
  // configured, so a deployment can never silently run with per-replica limits.
  const rateLimitEnv = resolveRateLimitEnv("dm-relay");

  return {
    port: optionalInt("PORT", 3001),
    redisUrl: rateLimitEnv.redisUrl,
    nodeEnv: process.env.NODE_ENV || "development",
    databaseUrl: requireEnv("DATABASE_URL"),
    corsOrigin: process.env.CORS_ORIGIN?.split(",") || ["http://localhost:3000"],
    messageTtlDays: optionalInt("MESSAGE_TTL_DAYS", 7),
    maxTimestampSkew: optionalInt("MAX_TIMESTAMP_SKEW", 300),
    maxMessageBytes: optionalInt("MAX_MESSAGE_BYTES", 64 * 1024),
    stellarNetwork: process.env.STELLAR_NETWORK || "Testnet",
    idempotencyTtlHours: optionalInt("IDEMPOTENCY_TTL_HOURS", 24),
    wsAuthTimeoutMs: positiveInt("WS_AUTH_TIMEOUT_MS", 10_000),
    wsMessageLimits: {
      ratePerSec: positiveInt("WS_MESSAGE_RATE_PER_SEC", 20),
      // Above the offline queue cap, so receipts for a full flush fit at once.
      burst: positiveInt("WS_MESSAGE_BURST", 120),
    },
    wsMessageLimitsFile: process.env.WS_MESSAGE_LIMITS_FILE || undefined,
    offlineQueueMaxPerConversation: positiveInt("OFFLINE_QUEUE_MAX_PER_CONVERSATION", 100),
    // Validated here so an invalid retry setting fails the boot (#2083).
    deliveryRetry: resolveDeliveryRetryOptions(),
  };
}
