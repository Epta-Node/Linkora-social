/**
 * Lightweight analytics client with a pluggable sink and configuration switch (#2055).
 *
 * Defaults to forwarding events to `window.gtag` when analytics is enabled and
 * consent allows it, while allowing tests and deployments to swap or disable
 * the sink via `NEXT_PUBLIC_ANALYTICS_ENABLED=false` or `setEnabled(false)`.
 */

import { getStoredConsent } from "./consent";

export interface AnalyticsEvent {
  name: string;
  properties: Record<string, unknown>;
  timestamp: number;
}

export type AnalyticsSink = (event: AnalyticsEvent) => void;

export interface AnalyticsClientConfig {
  enabled?: boolean;
  sink?: AnalyticsSink;
}

export type TipAttemptOutcome = "attempted" | "success" | "failure";

export interface PageViewEventParams {
  path: string;
  search?: string;
  title?: string;
}

export interface TipAttemptEventParams {
  postId: string | number;
  tipper: string;
  tokenAddress: string;
  amount: string;
  outcome: TipAttemptOutcome;
  txHash?: string;
  error?: string;
}

export const defaultGtagSink: AnalyticsSink = (event) => {
  if (typeof window === "undefined") return;
  const win = window as unknown as {
    gtag?: (command: string, action: string, params?: Record<string, unknown>) => void;
  };
  if (typeof win.gtag !== "function") return;
  const consent = getStoredConsent();
  if (consent && consent.analytics === "denied") return;
  win.gtag("event", event.name, event.properties);
};

function readDefaultEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ANALYTICS_ENABLED !== "false";
}

export class AnalyticsClient {
  private enabled: boolean;
  private sink: AnalyticsSink;
  private lastTrackedRoute: string | null = null;

  constructor(config: AnalyticsClientConfig = {}) {
    this.enabled = config.enabled ?? readDefaultEnabled();
    this.sink = config.sink ?? defaultGtagSink;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  setSink(sink: AnalyticsSink): void {
    this.sink = sink;
  }

  reset(config: AnalyticsClientConfig = {}): void {
    this.enabled = config.enabled ?? readDefaultEnabled();
    this.sink = config.sink ?? defaultGtagSink;
    this.lastTrackedRoute = null;
  }

  track(name: string, properties: Record<string, unknown> = {}): boolean {
    if (!this.enabled) return false;
    try {
      this.sink({
        name,
        properties,
        timestamp: Date.now(),
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Emits `page_view` once per distinct route transition. */
  trackPageView({ path, search, title }: PageViewEventParams): boolean {
    const routeKey = search ? `${path}?${search}` : path;
    if (!routeKey || this.lastTrackedRoute === routeKey) {
      return false;
    }
    this.lastTrackedRoute = routeKey;

    return this.track("page_view", {
      page_path: routeKey,
      page_title:
        title ?? (typeof document !== "undefined" ? document.title : undefined),
    });
  }

  /** Emits `tip_attempt` with explicit outcome labels (`attempted` | `success` | `failure`). */
  trackTipAttempt(params: TipAttemptEventParams): boolean {
    return this.track("tip_attempt", {
      post_id: String(params.postId),
      tipper: params.tipper,
      token_address: params.tokenAddress,
      amount: params.amount,
      outcome: params.outcome,
      ...(params.txHash ? { tx_hash: params.txHash } : {}),
      ...(params.error ? { error: params.error } : {}),
    });
  }
}

export function createAnalyticsClient(config?: AnalyticsClientConfig): AnalyticsClient {
  return new AnalyticsClient(config);
}

export const analytics = new AnalyticsClient();
