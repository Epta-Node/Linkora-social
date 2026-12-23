import * as rpc from "@stellar/stellar-sdk/rpc";
import { InvalidInputError } from "./errors.js";
import { buildFeeBumpTransaction } from "./tx-builder.js";
import type { FeeBumpTransaction, Transaction } from "@stellar/stellar-base";

export interface FeeStatsLike {
  sorobanInclusionFee?: {
    min?: string;
    max?: string;
    mode?: string;
    p10?: string;
    p20?: string;
    p30?: string;
    p40?: string;
    p50?: string;
    p60?: string;
    p70?: string;
    p80?: string;
    p90?: string;
    p95?: string;
    p99?: string;
  };
  inclusionFee?: {
    min?: string;
    max?: string;
    mode?: string;
    p50?: string;
    p70?: string;
    p90?: string;
    p95?: string;
    p99?: string;
  };
}

export interface RecommendedFee {
  /** Inclusive fee in stroops (resource/base inclusion component as reported). */
  fee: string;
  /** Which percentile/stat was used. */
  source: string;
  /** Raw value selected before clamping. */
  raw: string;
}

function pickStat(stats: Record<string, string | undefined> | undefined, order: string[]): { value: string; source: string } | null {
  if (!stats) return null;
  for (const key of order) {
    const v = stats[key];
    if (v != null && String(v).trim() !== "") return { value: String(v), source: key };
  }
  return null;
}

/**
 * Compute a recommended inclusive fee (stroops) from Soroban RPC fee stats.
 * Prefers sorobanInclusionFee p70/p50/mode then inclusionFee.
 */
export function recommendFeeFromStats(stats: FeeStatsLike, multiplier = 1.2, minFee = "100"): RecommendedFee {
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    throw new InvalidInputError("multiplier must be a positive number.");
  }
  const min = BigInt(minFee);
  const pick =
    pickStat(stats.sorobanInclusionFee as any, ["p70", "p75", "p80", "p90", "p95", "p99", "mode", "p50", "min"]) ??
    pickStat(stats.inclusionFee as any, ["p70", "p80", "p90", "p95", "p99", "mode", "p50", "min"]);
  const raw = pick?.value ?? minFee;
  const scaled = BigInt(Math.ceil(Number(BigInt(raw)) * multiplier));
  const fee = (scaled > min ? scaled : min).toString();
  return { fee, raw, source: pick?.source ?? "minFee" };
}

/** Read fee stats from an RPC server and compute a recommended fee. */
export async function estimateSorobanFee(
  server: rpc.Server,
  options: { multiplier?: number; minFee?: string } = {}
): Promise<RecommendedFee & { stats: FeeStatsLike }> {
  const stats = (await server.getFeeStats()) as unknown as FeeStatsLike;
  const rec = recommendFeeFromStats(stats, options.multiplier ?? 1.2, options.minFee ?? "100");
  return { ...rec, stats };
}

/**
 * Clone a pending/signed transaction into a fee-bump transaction preserving operations.
 * The inner transaction's operations and source are preserved by wrapping it as-is.
 */
export function bumpTransactionFee(
  innerTx: Transaction | string,
  feePayer: string,
  fee: string,
  networkPassphrase: string
): FeeBumpTransaction {
  return buildFeeBumpTransaction(innerTx, feePayer, fee, networkPassphrase);
}
