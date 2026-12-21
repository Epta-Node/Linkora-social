/**
 * Shared configuration for the analytics oracle service.
 *
 * Rate limiting
 * ─────────────
 * REDIS_URL                   — Shared Redis endpoint backing the rate limiter.
 *                               REQUIRED when NODE_ENV=production; without it
 *                               every replica keeps its own counters and the
 *                               effective limit becomes
 *                               ORACLE_RATE_LIMIT_MAX_REQUESTS × replicaCount.
 * ALLOW_IN_MEMORY_RATE_LIMIT  — Explicit opt-out allowing the in-memory store
 *                               in production. Only safe for single-replica
 *                               deployments.
 *
 * Connection pool settings (issue #888)
 * ──────────────────────────────────────
 * DB_POOL_MAX                  — Maximum PostgreSQL pool connections (default 20).
 * DB_POOL_IDLE_TIMEOUT_MS      — Milliseconds an idle connection is kept before
 *                                being closed (default 10000).
 * DB_POOL_CONNECTION_TIMEOUT_MS — Milliseconds to wait for a connection before
 *                                failing (default 5000).
 * DB_POOL_STATS_INTERVAL_MS    — How often to log pool utilisation (active,
 *                                idle, waiting). 0 (default) disables it.
 *
 * Read API authentication (issue #2088)
 * ─────────────────────────────────────
 * ORACLE_API_TOKENS            — Comma-separated bearer tokens accepted on
 *                                oracle read endpoints (supports overlap during
 *                                rotation, with optional `@<ISO-8601>` expiry).
 * ORACLE_API_TOKEN             — Primary bearer token (convenience single-token var).
 * ORACLE_API_PREVIOUS_TOKEN    — Previous bearer token accepted during rotation overlap.
 * ORACLE_API_TOKENS_FILE       — Path to a mounted secret file holding bearer
 *                                tokens (reloaded automatically on change).
 */

import { resolveRateLimitEnv } from "@linkora/types/src/rate-limit-env.js";

export interface OracleRateLimitConfig {
  windowMs: number;
  maxRequests: number;
  bypassIps: string[];
  /** Max unique keys tracked by the in-memory store before LRU eviction. */
  maxEntries: number;
  /** How often the in-memory store sweeps expired entries (ms). */
  cleanupIntervalMs: number;
}

export interface DbPoolConfig {
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  /** 0 disables periodic pool-stats logging. */
  statsIntervalMs: number;
}

export interface OracleCacheConfig {
  /** Maximum number of attestation entries before LRU eviction. */
  maxSize: number;
  /** Milliseconds before a cached attestation is considered stale (TTL). */
  ttlMs: number;
}

function parseBypassIps(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((ip) => ip.trim())
    .filter(Boolean);
}

export const oracleRateLimitConfig: OracleRateLimitConfig = {
  windowMs: parseInt(process.env["ORACLE_RATE_LIMIT_WINDOW_MS"] ?? "60000", 10),
  maxRequests: parseInt(process.env["ORACLE_RATE_LIMIT_MAX_REQUESTS"] ?? "10", 10),
  bypassIps: parseBypassIps(process.env["ORACLE_RATE_LIMIT_BYPASS_IPS"]),
  maxEntries: parseInt(process.env["ORACLE_RATE_LIMIT_MAX_ENTRIES"] ?? "100000", 10),
  cleanupIntervalMs: parseInt(
    process.env["ORACLE_RATE_LIMIT_CLEANUP_INTERVAL_MS"] ?? String(5 * 60 * 1000),
    10
  ),
};

export const oracleCacheConfig: OracleCacheConfig = {
  maxSize: parseInt(process.env["ATTESTATION_CACHE_MAX_SIZE"] ?? "10000", 10),
  ttlMs: parseInt(process.env["ATTESTATION_CACHE_TTL_MS"] ?? "3600000", 10),
};

export const dbPoolConfig: DbPoolConfig = {
  max: parseInt(process.env["DB_POOL_MAX"] ?? "20", 10),
  idleTimeoutMillis: parseInt(process.env["DB_POOL_IDLE_TIMEOUT_MS"] ?? "10000", 10),
  connectionTimeoutMillis: parseInt(process.env["DB_POOL_CONNECTION_TIMEOUT_MS"] ?? "5000", 10),
  statsIntervalMs: parseInt(process.env["DB_POOL_STATS_INTERVAL_MS"] ?? "0", 10),
};

/**
 * Validate the rate-limiting environment and return the resolved Redis URL.
 *
 * Throws when NODE_ENV=production and no shared store is configured, so a
 * deployment can never silently run with per-replica limits.
 */
export function loadRateLimitConfig() {
  return resolveRateLimitEnv("analytics-oracle");
}
