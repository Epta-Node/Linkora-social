/**
 * Single channel for reporting failed network requests (#2071).
 *
 * Screens show friendly copy through the shared `ErrorState`; the underlying
 * error goes here, once, together with the request it belongs to.
 */

export interface NetworkErrorContext {
  /** The request that failed, e.g. "feed.load" or "tip.submit". */
  operation: string;
  /** Request details that help reproduce it. Never pass secrets or signed XDR. */
  [detail: string]: string | number | boolean | null | undefined;
}

// An error can pass through several layers (submitTx → useTip → a component),
// so remember the ones already reported.
const reported = new WeakSet<object>();

export function logNetworkError(error: unknown, context: NetworkErrorContext): void {
  if (typeof error === "object" && error !== null) {
    if (reported.has(error)) return;
    reported.add(error);
  }
  console.error(`[network] ${context.operation} failed`, context, error);
}

/**
 * The transaction may already have been broadcast, but its outcome is unknown
 * (confirmation timed out, or the connection dropped while waiting for it).
 * Callers must not offer to submit it again: that could pay twice.
 */
export class TransactionUnconfirmedError extends Error {
  readonly unconfirmed = true;

  constructor(message: string) {
    super(message);
    this.name = "TransactionUnconfirmedError";
  }
}

export function isTransactionUnconfirmed(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { unconfirmed?: unknown }).unconfirmed === true
  );
}
