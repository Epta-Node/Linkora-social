import * as rpc from "@stellar/stellar-sdk/rpc";
import type { RetryAttemptInfo, RetryReason } from "./utils/retry.js";
import { TimeoutError } from "./errors.js";

/** RPC connection state reported by {@link ConnectionHealthMonitor}. */
export type ConnectionStatus = "connected" | "disconnected";
/** Listener for {@link ConnectionStatus} changes. */
export type ConnectionStatusCallback = (status: ConnectionStatus) => void;

/** Every event emitted by the monitor, including automatic reconnection. */
export type ConnectionEvent = ConnectionStatus | "reconnecting";
/** Listener for every {@link ConnectionEvent}; `attempt` is set for reconnection events. */
export type ConnectionEventCallback = (event: ConnectionEvent, attempt?: number) => void;
/** Receives the 1-based number of the reconnection cycle that just started. */
export type ReconnectingCallback = (attempt: number) => void;

/** Result of a single RPC health check, including the network passphrase comparison. */
export interface RpcHealthResult {
  healthy: boolean;
  expectedNetworkPassphrase: string;
  networkPassphrase?: string;
  latestLedgerSequence?: number;
  error?: string;
}

/**
 * Aggregate retry telemetry recorded from a {@link TransactionQueue}'s retry loop.
 */
export interface RetryMetrics {
  /** Total retry attempts observed (excludes the initial try and terminal outcomes). */
  totalRetries: number;
  /** Retries triggered by a rate-limit (`Retry-After` / 429) response. */
  rateLimitedRetries: number;
  /** Number of times the circuit breaker has opened. */
  circuitOpenEvents: number;
  /** Number of submissions that exhausted all attempts. */
  exhaustedEvents: number;
  /** Reason for the most recent retry decision, if any. */
  lastReason?: RetryReason;
  /** Delay in ms scheduled for the most recent retry, if any. */
  lastDelayMs?: number;
  /** False once the circuit breaker has opened; restored by {@link ConnectionHealthMonitor.resetRetryMetrics}. */
  healthy: boolean;
}

function emptyRetryMetrics(): RetryMetrics {
  return {
    totalRetries: 0,
    rateLimitedRetries: 0,
    circuitOpenEvents: 0,
    exhaustedEvents: 0,
    healthy: true,
  };
}

/** Options for periodic RPC health checks and automatic reconnection. */
export interface HealthCheckConfig {
  /** Interval in ms between health checks. Default: 30000 */
  intervalMs?: number;
  /** Initial backoff in ms for reconnection attempts. Default: 1000 */
  backoffMs?: number;
  /** Maximum backoff cap in ms. Default: 30000 */
  maxBackoffMs?: number;
  /** Timeout in ms for individual health check pings. Default: 10000 */
  pingTimeoutMs?: number;
  /** Consecutive failed checks before automatic reconnection starts. Default: 3 */
  reconnectAfterFailures?: number;
  /**
   * Keep retrying (with exponential backoff) instead of permanently stopping
   * when the backoff cap is reached. Default: true.
   */
  autoReconnect?: boolean;
}

/**
 * Manages periodic RPC health checks, emits connected/disconnected events,
 * and retries with exponential backoff on disconnect.
 */
export class ConnectionHealthMonitor {
  private readonly rpcUrl: string;
  private readonly intervalMs: number;
  private readonly backoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly pingTimeoutMs: number;
  private readonly expectedNetworkPassphrase: string;
  private readonly server: rpc.Server;

  private status: ConnectionStatus = "disconnected";
  private listeners: ConnectionStatusCallback[] = [];
  private eventListeners: ConnectionEventCallback[] = [];
  private reconnectListeners: ReconnectingCallback[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private hasChecked = false;
  private retryMetrics: RetryMetrics = emptyRetryMetrics();
  private readonly _server?: rpc.Server;

  private readonly reconnectAfterFailures: number;
  private readonly autoReconnect: boolean;
  private consecutiveFailures = 0;
  private reconnectAttempts = 0;
  private reconnecting = false;

  private boundResume = () => this.resume();

  constructor(
    rpcUrl: string,
    config: HealthCheckConfig = {},
    server?: rpc.Server,
    expectedNetworkPassphrase = "Test SDF Network ; September 2015"
  ) {
    this.rpcUrl = rpcUrl;
    this.intervalMs = config.intervalMs ?? 30_000;
    this.backoffMs = config.backoffMs ?? 1_000;
    this.maxBackoffMs = config.maxBackoffMs ?? 30_000;
    this.pingTimeoutMs = config.pingTimeoutMs ?? 10_000;
    this.reconnectAfterFailures = Math.max(1, config.reconnectAfterFailures ?? 3);
    this.autoReconnect = config.autoReconnect ?? true;
    this.expectedNetworkPassphrase = expectedNetworkPassphrase;
    this.server = server ?? new rpc.Server(this.rpcUrl, { allowHttp: false });

    if (typeof window !== "undefined") {
      window.addEventListener("online", this.boundResume);
      document.addEventListener("visibilitychange", this.boundResume);
    }
  }

  /**
   * Register a callback invoked whenever connection status changes. Starts the loop if not
   * already running. Re-registering the same callback reference is a no-op (it will not be
   * invoked twice per status change), so it is safe to call this repeatedly with a stable
   * callback — e.g. from a React effect that re-runs on every render.
   *
   * @returns An unsubscribe function that removes this listener.
   */
  onConnectionStatusChange(callback: ConnectionStatusCallback): () => void {
    if (!this.listeners.includes(callback)) {
      this.listeners.push(callback);
    }
    this.start();
    return () => {
      this.listeners = this.listeners.filter((cb) => cb !== callback);
    };
  }

  /**
   * Register a callback fired whenever automatic reconnection starts — i.e.
   * after `reconnectAfterFailures` consecutive failed health checks. The
   * callback receives the 1-based reconnection attempt number.
   */
  onReconnecting(callback: ReconnectingCallback): () => void {
    if (!this.reconnectListeners.includes(callback)) {
      this.reconnectListeners.push(callback);
    }
    return () => {
      this.reconnectListeners = this.reconnectListeners.filter((cb) => cb !== callback);
    };
  }

  /** Subscribe to all emitted events: connected, disconnected, reconnecting. */
  onConnectionEvent(callback: ConnectionEventCallback): () => void {
    if (!this.eventListeners.includes(callback)) {
      this.eventListeners.push(callback);
    }
    return () => {
      this.eventListeners = this.eventListeners.filter((cb) => cb !== callback);
    };
  }

  /** Number of automatic reconnection cycles started so far. */
  getReconnectAttempts(): number {
    return this.reconnectAttempts;
  }

  /** Perform a single health check ping against the RPC endpoint. */
  async healthCheck(): Promise<boolean> {
    return (await this.getHealthResult()).healthy;
  }

  /** Check RPC reachability, network identity, and the latest ledger response. */
  async getHealthResult(): Promise<RpcHealthResult> {
    try {
      const network = await withTimeout(
        this.server.getNetwork(),
        this.pingTimeoutMs,
        `Network identity check timed out after ${this.pingTimeoutMs}ms`
      );
      if (network.passphrase !== this.expectedNetworkPassphrase) {
        return {
          healthy: false,
          expectedNetworkPassphrase: this.expectedNetworkPassphrase,
          networkPassphrase: network.passphrase,
          error: "RPC network passphrase does not match the configured network.",
        };
      }
      const ledger = await withTimeout(
        this.server.getLatestLedger(),
        this.pingTimeoutMs,
        `Health check timed out after ${this.pingTimeoutMs}ms`
      );
      if (!Number.isSafeInteger(ledger.sequence) || ledger.sequence <= 0) {
        return {
          healthy: false,
          expectedNetworkPassphrase: this.expectedNetworkPassphrase,
          networkPassphrase: network.passphrase,
          error: "RPC returned an invalid latest ledger sequence.",
        };
      }
      return {
        healthy: true,
        expectedNetworkPassphrase: this.expectedNetworkPassphrase,
        networkPassphrase: network.passphrase,
        latestLedgerSequence: ledger.sequence,
      };
    } catch (error) {
      return {
        healthy: false,
        expectedNetworkPassphrase: this.expectedNetworkPassphrase,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** Alias for start(). Useful for resuming after a sustained outage stops polling. */
  resume(): void {
    this.start();
  }

  /** Alias for start(). */
  wake(): void {
    this.start();
  }

  /** Start periodic health checks. Idempotent — safe to call multiple times. */
  start(): void {
    if (this.timer !== null) return; // already running
    this.stopped = false;
    this.hasChecked = false;
    this.consecutiveFailures = 0;
    this.reconnecting = false;
    this.scheduleCheck(0);
  }

  /** Stop all periodic checks and clear timers. */
  stop(): void {
    this.stopped = true;
    this.consecutiveFailures = 0;
    this.reconnecting = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Destroy the monitor, stop all checks, clear listeners, and reset state. */
  destroy(): void {
    this.stop();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.boundResume);
      document.removeEventListener("visibilitychange", this.boundResume);
    }
    this.listeners = [];
    this.eventListeners = [];
    this.reconnectListeners = [];
    this.status = "disconnected";
    this.hasChecked = false;
    this.retryMetrics = emptyRetryMetrics();
    this._currentBackoff = 0;
    this.consecutiveFailures = 0;
    this.reconnectAttempts = 0;
    this.reconnecting = false;
  }

  private scheduleCheck(delayMs: number): void {
    const baseJitter =
      delayMs === 0
        ? Math.random() * Math.min(this.intervalMs, 100)
        : delayMs * 0.2 * Math.random();
    this.timer = setTimeout(() => this.runCheck(), delayMs + baseJitter);
  }

  private async runCheck(): Promise<void> {
    if (this.stopped) return;

    const ok = await this.healthCheck();
    const next: ConnectionStatus = ok ? "connected" : "disconnected";

    // Always emit the result of the first check so callers observe the
    // initial connection state even when the RPC is unreachable from the start.
    if (!this.hasChecked || next !== this.status) {
      this.status = next;
      for (const cb of this.listeners) cb(this.status);
      this.emitEvent(next);
    }
    this.hasChecked = true;

    if (ok) {
      this.consecutiveFailures = 0;
      this.reconnecting = false;
    } else {
      this.consecutiveFailures += 1;
      if (
        this.autoReconnect &&
        !this.reconnecting &&
        this.consecutiveFailures >= this.reconnectAfterFailures
      ) {
        this.beginReconnect();
      }
    }

    if (!this.stopped) {
      if (!ok && this._currentBackoff >= this.maxBackoffMs && !this.autoReconnect) {
        // Legacy opt-out mode: sustained outage reached the cap. Stop probing
        // until a manual restart or a network recovery event.
        this.stop();
      } else {
        // Backoff doubles on each failed check; a reconnection cycle resets it
        // to the configured base so attempts keep backing off exponentially.
        this.scheduleCheck(ok ? this.intervalMs : this.nextBackoff());
      }
    }
  }

  /** Announce a reconnection cycle and restart the backoff sequence. */
  private beginReconnect(): void {
    this.reconnecting = true;
    this.reconnectAttempts += 1;
    this._currentBackoff = 0;
    for (const cb of this.reconnectListeners) cb(this.reconnectAttempts);
    this.emitEvent("reconnecting", this.reconnectAttempts);
  }

  private emitEvent(event: ConnectionEvent, attempt?: number): void {
    for (const cb of this.eventListeners) cb(event, attempt);
  }

  /**
   * Record a retry decision emitted by a transaction queue's retry loop.
   *
   * Wire this as the queue's `logger` (or call it from one) to surface retry
   * telemetry and circuit-breaker health through the monitor.
   */
  recordRetry(info: RetryAttemptInfo): void {
    this.retryMetrics.lastReason = info.reason;
    this.retryMetrics.lastDelayMs = info.delayMs;

    switch (info.reason) {
      case "rate-limited":
        this.retryMetrics.rateLimitedRetries += 1;
        this.retryMetrics.totalRetries += 1;
        break;
      case "error":
        this.retryMetrics.totalRetries += 1;
        break;
      case "circuit-open":
        this.retryMetrics.circuitOpenEvents += 1;
        this.retryMetrics.healthy = false;
        break;
      case "exhausted":
        this.retryMetrics.exhaustedEvents += 1;
        break;
    }
  }

  /** Snapshot of the retry telemetry gathered so far. */
  getRetryMetrics(): RetryMetrics {
    return { ...this.retryMetrics };
  }

  /** Clear retry telemetry and restore retry health to healthy. */
  resetRetryMetrics(): void {
    this.retryMetrics = emptyRetryMetrics();
  }

  /**
   * Overall health: connected to the RPC and the retry circuit breaker has not
   * tripped since the last reset.
   */
  isHealthy(): boolean {
    return this.status === "connected" && this.retryMetrics.healthy;
  }

  private _currentBackoff = 0;

  private nextBackoff(): number {
    if (this._currentBackoff === 0) {
      this._currentBackoff = this.backoffMs;
    } else {
      this._currentBackoff = Math.min(this._currentBackoff * 2, this.maxBackoffMs);
    }
    return this._currentBackoff;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(message, { timeoutMs: ms })), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}
