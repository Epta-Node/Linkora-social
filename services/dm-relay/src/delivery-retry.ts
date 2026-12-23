/**
 * Delivery retry settings for recipient pushes (issue #2083).
 *
 * The offline queue (#2079) covers recipients who are offline. What it did not
 * cover is the recipient whose socket is open but fails the write
 * transiently — a send-after-close race, `EPIPE` mid-send, or a socket
 * terminating between the liveness check and the write. Those pushes now
 * retry with exponential backoff, bounded by `maxAttempts`; a push that still
 * fails at the last attempt falls back to buffering (#2079), exactly like an
 * offline recipient.
 *
 * Settings come from the environment and are validated eagerly by
 * `loadConfig()` at startup, so a bad value fails the boot instead of
 * producing a relay that retries forever or never:
 *
 *   DELIVERY_RETRY_MAX_ATTEMPTS    — attempts per push, including the first
 *                                    (default 5).
 *   DELIVERY_RETRY_BASE_BACKOFF_MS — delay before the first retry (default
 *                                    250 ms); doubles on every later retry.
 *   DELIVERY_RETRY_MAX_BACKOFF_MS  — upper bound on one backoff delay
 *                                    (default 8000 ms).
 */

export interface DeliveryRetryOptions {
  /** Push attempts per message, including the first. */
  maxAttempts: number;
  /** Backoff before the first retry; doubles on each subsequent retry. */
  baseBackoffMs: number;
  /** Upper bound applied to every computed backoff delay. */
  maxBackoffMs: number;
  /** Injectable sleep, so tests can run the backoff loop instantly. */
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_DELIVERY_RETRY_MAX_ATTEMPTS = 5;
export const DEFAULT_DELIVERY_RETRY_BASE_BACKOFF_MS = 250;
export const DEFAULT_DELIVERY_RETRY_MAX_BACKOFF_MS = 8_000;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export { defaultSleep as deliveryRetrySleep };

function positiveIntEnv(env: NodeJS.ProcessEnv, name: string, defaultValue: number): number {
  const raw = env[name];
  if (!raw) return defaultValue;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer, got ${raw}`);
  }
  return parsed;
}

/**
 * Read and validate the retry settings. Throws on any value that would make
 * the retry loop meaningless (no attempts) or unschedulable (a cap below the
 * base delay), so a misconfigured deployment fails at startup.
 */
export function resolveDeliveryRetryOptions(
  env: NodeJS.ProcessEnv = process.env
): DeliveryRetryOptions {
  const maxAttempts = positiveIntEnv(
    env,
    "DELIVERY_RETRY_MAX_ATTEMPTS",
    DEFAULT_DELIVERY_RETRY_MAX_ATTEMPTS
  );
  const baseBackoffMs = positiveIntEnv(
    env,
    "DELIVERY_RETRY_BASE_BACKOFF_MS",
    DEFAULT_DELIVERY_RETRY_BASE_BACKOFF_MS
  );
  const maxBackoffMs = positiveIntEnv(
    env,
    "DELIVERY_RETRY_MAX_BACKOFF_MS",
    DEFAULT_DELIVERY_RETRY_MAX_BACKOFF_MS
  );

  if (maxBackoffMs < baseBackoffMs) {
    throw new Error(
      `DELIVERY_RETRY_MAX_BACKOFF_MS (${maxBackoffMs}) must be >= DELIVERY_RETRY_BASE_BACKOFF_MS (${baseBackoffMs})`
    );
  }

  return { maxAttempts, baseBackoffMs, maxBackoffMs };
}

/** Exponential backoff for the 1-based `attempt`, capped at `maxBackoffMs`. */
export function backoffDelayMs(attempt: number, options: DeliveryRetryOptions): number {
  return Math.min(options.baseBackoffMs * 2 ** (attempt - 1), options.maxBackoffMs);
}
