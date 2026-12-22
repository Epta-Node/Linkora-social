/**
 * Structured logging core for the indexer (issue #2041).
 *
 * Every log line is a single JSON object with a consistent shape:
 *
 *   {"level":"info","time":"2026-…Z","service":"indexer","component":"api",
 *    "requestId":"…","msg":"…", …}
 *
 * - `level` is the label (`info`, `warn`, …), not pino's numeric level.
 * - `time` is ISO-8601.
 * - `component` names the subsystem (`api`, `ingest`, `ws`, …) and defaults to
 *   `indexer` for process-level lines (boot, shutdown).
 * - `requestId` is present on every line emitted while handling an API request
 *   or an ingest batch. It is carried by an AsyncLocalStorage context, so code
 *   deep inside handlers, DB helpers and the ingest pipeline gets it without
 *   threading a parameter through every call.
 *
 * Sensitive fields are removed twice: pino `redact` paths for well-known
 * locations, plus a key-name pass that walks nested objects so a listed key is
 * redacted wherever it appears. The list is `DEFAULT_REDACT_KEYS` plus any
 * comma-separated names in `LOG_REDACT_KEYS`.
 *
 * This module has no Express dependency so the ingest loop (stream.ts) can
 * import it without pulling in HTTP middleware.
 */

import { AsyncLocalStorage } from "async_hooks";
import { randomUUID } from "crypto";
import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";

// ── Log context ───────────────────────────────────────────────────────────────

/** Fields attached to every log line emitted inside a context. */
export interface LogContext {
  /** Correlates every line of one API request or one ingest batch. */
  requestId?: string;
  /** Subsystem emitting the line (api, ingest, ws, gossip, …). */
  component?: string;
  /** Extra correlation fields (e.g. ledgerFrom/ledgerTo for ingest). */
  [key: string]: unknown;
}

const storage = new AsyncLocalStorage<LogContext>();

/** The context active for the current async execution, if any. */
export function currentLogContext(): LogContext | undefined {
  return storage.getStore();
}

/**
 * Run `fn` with `context` merged over the currently active context. Every log
 * line emitted synchronously or asynchronously from `fn` carries the merged
 * fields.
 */
export function runWithLogContext<T>(context: LogContext, fn: () => T): T {
  const parent = storage.getStore();
  return storage.run({ ...(parent ?? {}), ...context }, fn);
}

/** A fresh request id. Ingest ids are prefixed so they are easy to grep. */
export function newRequestId(prefix?: string): string {
  const id = randomUUID();
  return prefix ? `${prefix}-${id}` : id;
}

const REQUEST_ID_MAX_LENGTH = 128;
const REQUEST_ID_SAFE = /^[A-Za-z0-9._:\-]+$/;

/**
 * Accept an upstream request id only if it is short and made of safe
 * characters, so a client cannot inject newlines or huge strings into logs.
 */
export function sanitizeRequestId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > REQUEST_ID_MAX_LENGTH) return undefined;
  return REQUEST_ID_SAFE.test(trimmed) ? trimmed : undefined;
}

// ── Redaction ────────────────────────────────────────────────────────────────

/** Key names whose values never appear in log output (case-insensitive). */
export const DEFAULT_REDACT_KEYS: readonly string[] = Object.freeze([
  "authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "apiKey",
  "api_key",
  "password",
  "passphrase",
  "secret",
  "clientSecret",
  "client_secret",
  "token",
  "accessToken",
  "access_token",
  "refreshToken",
  "refresh_token",
  "privateKey",
  "private_key",
  "secretKey",
  "secret_key",
  "seed",
  "mnemonic",
  "walletKey",
  "wallet_key",
  "signature",
  "x-stellar-signature",
  "vapidPrivateKey",
  "p256dh",
  "auth",
]);

export const REDACTED = "[REDACTED]";

/** Redact keys: defaults plus `LOG_REDACT_KEYS` (comma-separated). */
export function resolveRedactKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  const extra = (env.LOG_REDACT_KEYS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_REDACT_KEYS, ...extra]));
}

const MAX_REDACT_DEPTH = 10;

/**
 * Return a copy of `value` with every listed key replaced by `[REDACTED]`.
 * Plain objects and arrays are copied; Errors and other class instances are
 * left to pino's serializers. Cycles are cut, and anything nested deeper than
 * MAX_REDACT_DEPTH is replaced by `[Truncated]` rather than emitted
 * unchecked, so depth can never be used to smuggle a secret into the output.
 */
export function redactDeep(value: unknown, keys: ReadonlySet<string>): unknown {
  const seen = new WeakSet<object>();

  const walk = (node: unknown, depth: number): unknown => {
    if (node === null || typeof node !== "object") return node;
    if (seen.has(node as object)) return "[Circular]";
    if (depth >= MAX_REDACT_DEPTH) return "[Truncated]";

    if (Array.isArray(node)) {
      seen.add(node);
      return node.map((item) => walk(item, depth + 1));
    }

    const proto = Object.getPrototypeOf(node);
    if (proto !== Object.prototype && proto !== null) return node;

    seen.add(node as object);
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      out[key] = keys.has(key.toLowerCase()) ? REDACTED : walk(child, depth + 1);
    }
    return out;
  };

  return walk(value, 0);
}

/**
 * pino `redact` paths for well-known locations. Only identifier keys get a
 * wildcard path; every listed key (identifier or not) is also removed at any
 * depth by `redactDeep` in the `log` formatter.
 */
function redactPaths(keys: readonly string[]): string[] {
  const paths = new Set<string>([
    "req.headers.authorization",
    "req.headers.cookie",
    'req.headers["x-api-key"]',
    'req.headers["x-stellar-signature"]',
  ]);
  for (const key of keys) {
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
      paths.add(`*.${key}`);
    }
  }
  return Array.from(paths);
}

// ── Logger factory ───────────────────────────────────────────────────────────

export interface CreateLoggerOptions {
  level?: string;
  /** Where to write JSON lines. Defaults to stdout. */
  destination?: DestinationStream;
  /** Pretty-print for local development (ignored when `destination` is set). */
  pretty?: boolean;
  redactKeys?: readonly string[];
}

export const DEFAULT_COMPONENT = "indexer";

/** Build a JSON logger with the indexer's field conventions. */
export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const keys = options.redactKeys ?? resolveRedactKeys();
  const keySet = new Set(keys.map((k) => k.toLowerCase()));

  const pinoOptions: LoggerOptions = {
    level: options.level ?? process.env.LOG_LEVEL ?? "info",
    base: { service: "indexer" },
    timestamp: pino.stdTimeFunctions.isoTime,
    messageKey: "msg",
    formatters: {
      level: (label) => ({ level: label }),
      // Runs on the merged object (mixin + call-site fields) for every line.
      log: (object) => redactDeep(object, keySet) as Record<string, unknown>,
    },
    // Context fields first; call-site fields win on a key clash, so there is
    // never a duplicate key in the emitted JSON.
    mixin: () => {
      const ctx = storage.getStore();
      return { component: DEFAULT_COMPONENT, ...(ctx ?? {}) };
    },
    redact: { paths: redactPaths(keys), censor: REDACTED },
  };

  if (options.destination) {
    return pino(pinoOptions, options.destination);
  }
  if (options.pretty) {
    return pino({
      ...pinoOptions,
      transport: {
        target: "pino-pretty",
        options: { colorize: true, ignore: "pid,hostname", translateTime: "SYS:standard" },
      },
    });
  }
  return pino(pinoOptions);
}

// ── Process-wide logger ──────────────────────────────────────────────────────

const isDev = process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test";
const prettyRequested = process.env.LOG_PRETTY ? process.env.LOG_PRETTY === "true" : isDev;

/**
 * Lines go through this indirection so tests can capture the exact JSON the
 * production logger emits (`setLogSinkForTests`). In pretty mode the
 * transport owns the output and the sink is unused.
 */
let sink: DestinationStream = pino.destination(1); // sync stdout, pino's default
const forwardingDestination: DestinationStream = {
  write(chunk: string) {
    sink.write(chunk);
  },
};

export const logger: Logger = prettyRequested
  ? createLogger({ pretty: true })
  : createLogger({ destination: forwardingDestination });

/**
 * Redirect the process-wide logger's output (tests only). Returns a function
 * that restores the previous sink.
 */
export function setLogSinkForTests(next: DestinationStream): () => void {
  const previous = sink;
  sink = next;
  return () => {
    sink = previous;
  };
}

type ComponentLogFn = (objOrMsg: unknown, ...args: unknown[]) => void;

/** Level methods that tag each line with a fixed `component`. */
export interface ComponentLogger {
  readonly component: string;
  trace: ComponentLogFn;
  debug: ComponentLogFn;
  info: ComponentLogFn;
  warn: ComponentLogFn;
  error: ComponentLogFn;
  fatal: ComponentLogFn;
}

const LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const;

/**
 * Logger for a subsystem: every line carries `component: <name>` plus the
 * active request context (requestId, …). Implemented through the context
 * rather than pino child bindings so `component` is never emitted twice.
 */
export function componentLogger(component: string, base: Logger = logger): ComponentLogger {
  const methods = {} as Record<(typeof LEVELS)[number], ComponentLogFn>;
  for (const level of LEVELS) {
    methods[level] = (objOrMsg: unknown, ...args: unknown[]) => {
      const emit = base[level] as unknown as (...a: unknown[]) => void;
      runWithLogContext({ component }, () => emit.call(base, objOrMsg, ...args));
    };
  }
  return { component, ...methods };
}
