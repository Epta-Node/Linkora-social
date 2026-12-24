import { randomUUID } from "crypto";

/**
 * Correlation / trace ID helpers for DM relay connection, delivery, queue, and
 * receipt paths (#2084).
 */

const SAFE_TRACE_ID_RE = /^[A-Za-z0-9._-]{8,128}$/;

export function generateTraceId(): string {
  return `tr_${randomUUID()}`;
}

/**
 * Resolves an incoming trace/request ID header when well-formed, otherwise
 * allocates a fresh connection/request trace ID.
 */
export function resolveTraceId(...candidates: Array<string | string[] | undefined>): string {
  for (const candidate of candidates) {
    const raw = Array.isArray(candidate) ? candidate[0] : candidate;
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (SAFE_TRACE_ID_RE.test(trimmed)) {
        return trimmed;
      }
    }
  }
  return generateTraceId();
}
