import { z } from "zod";
import { resolveAggregationConfig, type OracleAggregationConfig } from "./aggregation-windows.js";

// ── Eagerly-resolved defaults (used by index.ts and tests that do not inject) ──

const _defaultConfig: OracleAggregationConfig = resolveAggregationConfig();

/**
 * Label of the aggregation window whose totals are posted to the on-chain
 * aggregate slot.  Derived from the default (startup-validated) config so it
 * stays in sync with AGGREGATION_CONTRACT_WINDOW without a code change.
 */
export const aggregateContractWindowLabel: string = _defaultConfig.contractWindow.label;

/**
 * How often to post the aggregate to the contract.  One quarter of the
 * contract window, so a 24 h window posts every 6 h.
 */
export const AGGREGATE_POST_INTERVAL_MS: number = _defaultConfig.contractWindow.durationMs / 4;

// ── Schema ─────────────────────────────────────────────────────────────────────

/**
 * Aggregate window posted by the analytics oracle.
 *
 * The service model uses generic camelCase names; {@link toContractAggregate}
 * maps them to the underscore-separated contract field names that include the
 * active window label.
 */
export const AggregateStatsSchema = z.object({
  totalPosts: z.number().int().nonnegative(),
  totalTips: z.string().regex(/^\d+$/),
  topCreator: z.string().min(1),
  windowEndedAt: z.string().datetime(),
});

export type AggregateStats = z.infer<typeof AggregateStatsSchema>;

/**
 * @deprecated Use {@link AggregateStats} and {@link AggregateStatsSchema}.
 * Kept for backwards compatibility with callers that referenced the old 24h-
 * specific type name.
 */
export const AggregateStats24hSchema = AggregateStatsSchema;
export type AggregateStats24h = AggregateStats;

/**
 * Convert the service model to the Soroban contract field names.
 *
 * Field names embed the active window label
 * (e.g. `total_posts_24h`, `total_tips_7d`) so the on-chain aggregate
 * payload is self-describing.  A `window_label` field is also included so
 * consumers do not have to infer the period from the field suffix.
 *
 * Pass a custom {@link OracleAggregationConfig} during tests to exercise
 * different window labels without touching the process environment.
 */
export function toContractAggregate(
  stats: AggregateStats,
  config?: OracleAggregationConfig
): Record<string, unknown> {
  const parsed = AggregateStatsSchema.parse(stats);
  const label = config ? config.contractWindow.label : aggregateContractWindowLabel;

  return {
    [`total_posts_${label}`]: parsed.totalPosts,
    [`total_tips_${label}`]: parsed.totalTips,
    [`top_creator_${label}`]: parsed.topCreator,
    window_ended_at: parsed.windowEndedAt,
    window_label: label,
  };
}

/** @deprecated Use {@link toContractAggregate}. */
export const DEFAULT_AGGREGATE_POST_INTERVAL_MS = AGGREGATE_POST_INTERVAL_MS;
