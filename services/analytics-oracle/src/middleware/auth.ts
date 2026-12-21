/**
 * Bearer token authentication middleware for analytics-oracle read endpoints (#2088).
 *
 * Supports zero-downtime token rotation with overlap via configuration:
 *   - `ORACLE_API_TOKENS`        Comma-separated list of active bearer tokens
 *                                (e.g. `new-token,old-token` during rotation).
 *   - `ORACLE_API_TOKEN`         Single primary bearer token.
 *   - `ORACLE_API_PREVIOUS_TOKEN` Optional previous token accepted during the
 *                                rotation overlap window.
 *   - `ORACLE_API_TOKENS_FILE`   Path to a mounted secret file containing one
 *                                token per line (or comma-separated). The file
 *                                is reloaded automatically when its mtime
 *                                changes, enabling rotation without restart.
 *
 * Optional per-token expiry:
 *   Any token entry may optionally include an ISO-8601 expiry suffix separated
 *   by `@`, e.g. `tok_old_abc123@2026-12-31T00:00:00Z`. Once the timestamp has
 *   passed, the token is rejected as stale/expired even if still listed.
 *
 * Security properties:
 *   - Fail-closed: if no valid tokens are configured, every protected request
 *     is rejected with 401 Unauthorized.
 *   - Constant-time comparison using SHA-256 digests + `crypto.timingSafeEqual`
 *     across all configured active tokens so neither token length nor list
 *     position leaks through response timing.
 *   - Standard HTTP 401 responses with `WWW-Authenticate: Bearer` header and
 *     the Linkora `AppError` JSON payload (`code: "UNAUTHORIZED"`).
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import { unauthorizedError } from "@linkora/types/src/errors.js";
import { logger } from "../logger.js";

export interface ConfiguredToken {
  /** Raw secret token value. */
  value: string;
  /** Pre-hashed SHA-256 digest for constant-time comparison. */
  digest: Buffer;
  /** Optional expiration timestamp in epoch milliseconds. */
  expiresAtMs?: number;
}

export interface TokenStore {
  /** Return the currently configured tokens (may include expired entries to distinguish stale tokens). */
  getTokens(): ConfiguredToken[];
  /** Force a reload from the backing source (useful for file-backed rotation). */
  reload(): void;
}

export interface OracleAuthOptions {
  /** Optional custom token store (defaults to reading env / file configuration). */
  tokenStore?: TokenStore;
  /** Injectable clock for deterministic expiry tests. */
  now?: () => number;
  /** Authentication realm used in the WWW-Authenticate header. */
  realm?: string;
}

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}T/;

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Parse a single token entry of the form `<token>` or `<token>@<ISO-8601>`.
 * Only treats `@<suffix>` as an expiry when `<suffix>` starts with an ISO-8601
 * date prefix and parses to a valid timestamp.
 */
export function parseTokenEntry(raw: string): ConfiguredToken | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;

  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex > 0) {
    const candidateToken = trimmed.slice(0, atIndex).trim();
    const candidateExpiry = trimmed.slice(atIndex + 1).trim();
    if (candidateToken.length > 0 && ISO_DATE_PREFIX.test(candidateExpiry)) {
      const parsedMs = Date.parse(candidateExpiry);
      if (!Number.isNaN(parsedMs)) {
        return {
          value: candidateToken,
          digest: sha256Digest(candidateToken),
          expiresAtMs: parsedMs,
        };
      }
    }
  }

  return {
    value: trimmed,
    digest: sha256Digest(trimmed),
  };
}

/** Parse a comma- or newline-separated list of token entries. */
export function parseTokenList(raw: string | undefined): ConfiguredToken[] {
  if (!raw) return [];
  const entries: ConfiguredToken[] = [];
  for (const part of raw.split(/[\r\n,]+/)) {
    const parsed = parseTokenEntry(part);
    if (parsed) entries.push(parsed);
  }
  return entries;
}

/**
 * Resolve configured tokens from environment variables:
 *   - `ORACLE_API_TOKENS` (comma-separated, supports overlap)
 *   - `ORACLE_API_TOKEN` (primary active token)
 *   - `ORACLE_API_PREVIOUS_TOKEN` (previous token during rotation overlap)
 */
export function loadTokensFromEnv(env: NodeJS.ProcessEnv = process.env): ConfiguredToken[] {
  const tokens: ConfiguredToken[] = [];
  const seen = new Set<string>();

  const add = (entry: ConfiguredToken | null): void => {
    if (!entry) return;
    const key = `${entry.value}@${entry.expiresAtMs ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    tokens.push(entry);
  };

  for (const entry of parseTokenList(env["ORACLE_API_TOKENS"])) {
    add(entry);
  }
  if (env["ORACLE_API_TOKEN"]) {
    add(parseTokenEntry(env["ORACLE_API_TOKEN"]));
  }
  if (env["ORACLE_API_PREVIOUS_TOKEN"]) {
    add(parseTokenEntry(env["ORACLE_API_PREVIOUS_TOKEN"]));
  }

  return tokens;
}

/**
 * In-memory static token store (useful for tests or programmatic configuration).
 */
export class StaticTokenStore implements TokenStore {
  private tokens: ConfiguredToken[];

  constructor(entries: Array<string | ConfiguredToken>) {
    this.tokens = entries
      .map((entry) => (typeof entry === "string" ? parseTokenEntry(entry) : entry))
      .filter((entry): entry is ConfiguredToken => entry !== null);
  }

  getTokens(): ConfiguredToken[] {
    return this.tokens;
  }

  /** Replace the active token set (simulating a config reload / rotation). */
  setTokens(entries: Array<string | ConfiguredToken>): void {
    this.tokens = entries
      .map((entry) => (typeof entry === "string" ? parseTokenEntry(entry) : entry))
      .filter((entry): entry is ConfiguredToken => entry !== null);
  }

  reload(): void {
    // No-op for static store.
  }
}

/**
 * Configuration-backed token store that combines environment variables and an
 * optional `ORACLE_API_TOKENS_FILE` secret file. When a file is configured, its
 * mtime is checked so rotated tokens are picked up automatically without
 * restarting the process.
 */
export class ConfigTokenStore implements TokenStore {
  private readonly env: NodeJS.ProcessEnv;
  private readonly filePath: string | undefined;
  private cachedFileTokens: ConfiguredToken[] = [];
  private lastMtimeMs: number | null = null;

  constructor(options: { env?: NodeJS.ProcessEnv; filePath?: string } = {}) {
    this.env = options.env ?? process.env;
    const rawPath = options.filePath ?? this.env["ORACLE_API_TOKENS_FILE"];
    if (rawPath && rawPath.trim().length > 0) {
      const trimmed = rawPath.trim();
      this.filePath = trimmed.startsWith("file://") ? trimmed.slice("file://".length) : trimmed;
    }
    this.reload();
  }

  reload(): void {
    if (!this.filePath) {
      this.cachedFileTokens = [];
      this.lastMtimeMs = null;
      return;
    }

    try {
      const stats = statSync(this.filePath);
      const raw = readFileSync(this.filePath, "utf8");
      this.cachedFileTokens = parseTokenList(raw);
      this.lastMtimeMs = stats.mtimeMs;
    } catch (err) {
      logger.error(
        { filePath: this.filePath, err },
        "Failed to read ORACLE_API_TOKENS_FILE; keeping previous token set"
      );
    }
  }

  private refreshFileIfChanged(): void {
    if (!this.filePath) return;
    try {
      const stats = statSync(this.filePath);
      if (this.lastMtimeMs === null || stats.mtimeMs !== this.lastMtimeMs) {
        this.reload();
        logger.info(
          { filePath: this.filePath, tokenCount: this.cachedFileTokens.length },
          "Reloaded oracle API tokens from file"
        );
      }
    } catch (err) {
      logger.error({ filePath: this.filePath, err }, "Failed to stat ORACLE_API_TOKENS_FILE");
    }
  }

  getTokens(): ConfiguredToken[] {
    this.refreshFileIfChanged();
    const envTokens = loadTokensFromEnv(this.env);
    if (this.cachedFileTokens.length === 0) return envTokens;
    if (envTokens.length === 0) return this.cachedFileTokens;
    return [...this.cachedFileTokens, ...envTokens];
  }
}

export type TokenVerificationResult =
  | { valid: true }
  | { valid: false; reason: "missing" | "malformed" | "invalid" | "expired" | "unconfigured" };

/**
 * Extract the bearer token from an HTTP Authorization header.
 * Returns `{ token }` when present and well-formed, or `{ error }` otherwise.
 */
export function extractBearerToken(
  authHeader: string | string[] | undefined
): { token: string } | { error: "missing" | "malformed" } {
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!raw || raw.trim().length === 0) {
    return { error: "missing" };
  }

  const parts = raw.trim().split(/\s+/);
  if (parts.length !== 2) {
    return { error: "malformed" };
  }

  const [scheme, token] = parts;
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token || token.length === 0) {
    return { error: "malformed" };
  }

  return { token };
}

/**
 * Verify a presented token against the configured token list in constant time.
 * Always evaluates every entry so list position does not leak via timing.
 */
export function verifyBearerToken(
  presentedToken: string,
  tokens: ConfiguredToken[],
  nowMs: number = Date.now()
): TokenVerificationResult {
  if (tokens.length === 0) {
    return { valid: false, reason: "unconfigured" };
  }

  const presentedDigest = sha256Digest(presentedToken);
  let matchedActive = false;
  let matchedExpired = false;

  for (const candidate of tokens) {
    const matches = timingSafeEqual(presentedDigest, candidate.digest);
    if (matches) {
      const isExpired = candidate.expiresAtMs !== undefined && candidate.expiresAtMs <= nowMs;
      if (isExpired) {
        matchedExpired = true;
      } else {
        matchedActive = true;
      }
    }
  }

  if (matchedActive) {
    return { valid: true };
  }
  if (matchedExpired) {
    return { valid: false, reason: "expired" };
  }
  return { valid: false, reason: "invalid" };
}

/**
 * Create Express middleware that requires a valid Bearer token on oracle read
 * endpoints.
 */
export function createOracleAuthMiddleware(options: OracleAuthOptions = {}): RequestHandler {
  const tokenStore = options.tokenStore ?? new ConfigTokenStore();
  const now = options.now ?? Date.now;
  const realm = options.realm ?? "analytics-oracle";

  return (req: Request, res: Response, next: NextFunction): void => {
    const requestId = (req as Request & { requestId?: string }).requestId;
    const extracted = extractBearerToken(req.headers["authorization"]);

    if ("error" in extracted) {
      const message =
        extracted.error === "missing"
          ? "Missing Bearer token in Authorization header"
          : "Malformed Authorization header; expected 'Bearer <token>'";

      logger.warn(
        { path: req.path, requestId, reason: extracted.error },
        "Oracle read request rejected: unauthenticated"
      );

      const err = unauthorizedError(message);
      res
        .status(err.statusCode)
        .set("WWW-Authenticate", `Bearer realm="${realm}"`)
        .json(err.toJSON(requestId));
      return;
    }

    const configuredTokens = tokenStore.getTokens();
    const verification = verifyBearerToken(extracted.token, configuredTokens, now());

    if (!verification.valid) {
      if (verification.reason === "unconfigured") {
        logger.error(
          { path: req.path, requestId },
          "Oracle API authentication is not configured (set ORACLE_API_TOKENS or ORACLE_API_TOKEN)"
        );
      } else {
        logger.warn(
          { path: req.path, requestId, reason: verification.reason },
          "Oracle read request rejected: invalid or stale bearer token"
        );
      }

      const message =
        verification.reason === "expired"
          ? "Bearer token has expired"
          : "Invalid or stale Bearer token";

      const err = unauthorizedError(message);
      res
        .status(err.statusCode)
        .set(
          "WWW-Authenticate",
          `Bearer realm="${realm}", error="invalid_token", error_description="${message}"`
        )
        .json(err.toJSON(requestId));
      return;
    }

    next();
  };
}
