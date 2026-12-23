/**
 * Per-connection WebSocket message limits (#2078).
 *
 * Each authenticated connection gets its own token bucket. Buckets read the
 * current limits on every frame, so a change reaches connections that are
 * already open.
 *
 * Defaults come from the environment, which cannot change under a running
 * process. To change limits without a restart, point WS_MESSAGE_LIMITS_FILE at
 * a JSON file such as `{ "rate_per_sec": 20, "burst": 120 }`. Its content is
 * polled rather than watched for events, because polling also works for bind
 * mounts and Kubernetes ConfigMaps and cannot miss an edit.
 */

import fs from "fs";
import { z } from "zod";
import { logger } from "./logger";

export interface WsMessageLimits {
  /** Tokens added per second: the sustained message rate. */
  ratePerSec: number;
  /** Bucket size: how many messages may arrive at once. */
  burst: number;
}

const LimitsFileSchema = z.object({
  rate_per_sec: z.number().positive().finite(),
  burst: z.number().int().min(1),
});

const DEFAULT_POLL_MS = 2_000;

export class WsMessageLimitSettings {
  private limits: WsMessageLimits;
  /** Content last read; null when the file was missing, undefined before the first read. */
  private lastContent: string | null | undefined;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly defaults: WsMessageLimits,
    private readonly file?: string,
    private readonly pollMs: number = DEFAULT_POLL_MS
  ) {
    this.limits = defaults;
  }

  get current(): WsMessageLimits {
    return this.limits;
  }

  start(): void {
    if (!this.file || this.timer) return;
    this.reload();
    this.timer = setInterval(() => this.reload(), this.pollMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Re-read the file. No file means defaults; a bad file keeps the last good limits. */
  reload(): void {
    if (!this.file) return;
    try {
      const content = this.read(this.file);
      if (content === this.lastContent) return;
      this.lastContent = content;

      if (content === null) {
        this.limits = this.defaults;
        logger.warn({ file: this.file }, "WebSocket limits file not found, using defaults");
        return;
      }
      const parsed = LimitsFileSchema.parse(JSON.parse(content));
      this.limits = { ratePerSec: parsed.rate_per_sec, burst: parsed.burst };
      logger.info({ limits: this.limits }, "WebSocket message limits loaded");
    } catch (err) {
      logger.error({ err, file: this.file }, "Invalid WebSocket limits file, keeping last limits");
    }
  }

  private read(file: string): string | null {
    try {
      return fs.readFileSync(file, "utf-8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }
}

export type MessageVerdict =
  | { allowed: true }
  | {
      allowed: false;
      /** Milliseconds until the next message would be accepted. */
      retryAfterMs: number;
      /** True for the first rejection since a message was last accepted. */
      notify: boolean;
      limits: WsMessageLimits;
    };

/** Token bucket for a single connection. */
export class ConnectionMessageLimiter {
  private tokens: number;
  private lastRefill: number;
  private throttled = false;

  constructor(
    private readonly settings: Pick<WsMessageLimitSettings, "current">,
    now: number = Date.now()
  ) {
    this.tokens = settings.current.burst;
    this.lastRefill = now;
  }

  consume(now: number = Date.now()): MessageVerdict {
    const limits = this.settings.current;
    const elapsedMs = Math.max(0, now - this.lastRefill);
    this.tokens = Math.min(limits.burst, this.tokens + (elapsedMs / 1000) * limits.ratePerSec);
    this.lastRefill = now;

    if (this.tokens >= 1) {
      this.tokens -= 1;
      this.throttled = false;
      return { allowed: true };
    }

    const notify = !this.throttled;
    this.throttled = true;
    const retryAfterMs = Math.ceil(((1 - this.tokens) / limits.ratePerSec) * 1000);
    return { allowed: false, retryAfterMs, notify, limits };
  }
}
