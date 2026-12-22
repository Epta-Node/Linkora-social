import { ValidationError } from "./errors.js";

/** Result of a token-gate check. */
export type TokenGateResult =
  | { ok: true; balance: bigint; threshold: bigint }
  | { ok: false; balance: bigint; threshold: bigint; shortfall: bigint };

/** Minimal token balance reader (e.g. a Soroban token contract client). */
export type TokenBalanceReader = (owner: string) => Promise<bigint | number | string>;

/** Input for {@link checkTokenGate}. */
export interface TokenGateCheckInput {
  /** Address to check. */
  owner: string;
  /** Required minimum balance (inclusive). */
  threshold: bigint | number | string;
  /** Reads the owner's token balance. */
  balanceOf: TokenBalanceReader;
}

function toBigInt(value: bigint | number | string, name: string): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value) || !Number.isSafeInteger(value)) {
      throw new ValidationError(`${name} must be a safe integer`, { [name]: value });
    }
    return BigInt(value);
  }
  if (typeof value === "string") {
    const s = value.trim();
    if (!/^[+-]?\d+$/.test(s)) {
      throw new ValidationError(`${name} must be an integer string`, { [name]: value });
    }
    return BigInt(s);
  }
  throw new ValidationError(`${name} must be a bigint, number, or integer string`, {
    [name]: value,
  });
}

/**
 * Check whether an owner satisfies a token-gated entry requirement.
 *
 * Reads the owner's token balance and compares it against `threshold`.
 * Returns a structured result so callers can pre-validate gated pool joins
 * before submitting an on-chain transaction.
 */
export async function checkTokenGate(input: TokenGateCheckInput): Promise<TokenGateResult> {
  const owner = input.owner;
  if (typeof owner !== "string" || owner.trim().length === 0) {
    throw new ValidationError("owner is required", { owner });
  }
  const threshold = toBigInt(input.threshold, "threshold");
  if (threshold < 0n) {
    throw new ValidationError("threshold must not be negative", { threshold: threshold.toString() });
  }

  const rawBalance = await input.balanceOf(owner);
  const balance = toBigInt(rawBalance, "balance");
  if (balance < 0n) {
    throw new ValidationError("balance must not be negative", { balance: balance.toString() });
  }

  if (balance >= threshold) {
    return { ok: true, balance, threshold };
  }
  return { ok: false, balance, threshold, shortfall: threshold - balance };
}
