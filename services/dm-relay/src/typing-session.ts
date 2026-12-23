import type { TypingRateLimitMap } from "./typing-rate-limit";
import { isOnline, pushToAddress } from "./ws-registry";

/**
 * How long an indicator stays on without a fresh `typing_start`. Longer than
 * the 3 s forwarding throttle, so a client that keeps typing never flickers.
 */
export const TYPING_EXPIRY_MS = 6_000;

/**
 * Typing indicator state for one connection (#2080).
 *
 * A connection types to at most one peer at a time: starting with another peer
 * stops the first. The peer always gets a `typing_stop`, whether the client
 * sends one, goes quiet, or disconnects. Indicators are only ever pushed to
 * open sockets and never queued, so an offline peer sees nothing later.
 */
export class TypingSession {
  private peer: string | null = null;
  private expiry: NodeJS.Timeout | null = null;

  constructor(
    private readonly address: string,
    private readonly throttle: TypingRateLimitMap,
    private readonly throttleMs: number
  ) {}

  async start(peer: string): Promise<void> {
    if (this.peer && this.peer !== peer) await this.stop(this.peer);

    if (!isOnline(peer)) {
      this.clear();
      return;
    }

    const now = Date.now();
    const key = `${this.address}:${peer}`;
    const lastSent = this.throttle.get(key, now);
    const throttled = lastSent !== undefined && now - lastSent < this.throttleMs;
    // A repeat start only keeps the indicator alive; it is not forwarded again.
    if (throttled && this.peer !== peer) return;

    this.clear();
    this.peer = peer;
    this.expiry = setTimeout(() => void this.stop(peer), TYPING_EXPIRY_MS);
    this.expiry.unref();

    if (throttled) return;
    this.throttle.touch(key, now);
    await pushToAddress(peer, { type: "typing_start", sender: this.address });
  }

  async stop(peer: string): Promise<void> {
    if (this.peer !== peer) return;
    this.clear();
    // Let the next start through at once instead of waiting out the window.
    this.throttle.delete(`${this.address}:${peer}`);
    await pushToAddress(peer, { type: "typing_stop", sender: this.address });
  }

  /** The connection closed: clear the indicator the peer may be showing. */
  close(): void {
    if (this.peer) void this.stop(this.peer);
  }

  private clear(): void {
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
    this.peer = null;
  }
}
