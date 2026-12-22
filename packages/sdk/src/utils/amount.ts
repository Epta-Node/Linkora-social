import { ValidationError } from "../errors.js";

const STROOPS_PER_XLM = 10_000_000n;
const MAX_U64 = (1n << 64n) - 1n;

function assertIntegerString(value: string, label: string): string {
  if (typeof value !== "string" || !/^[+-]?\d+$/.test(value.trim())) {
    throw new ValidationError(`${label} must be an integer string`, { [label]: value });
  }
  return value.trim();
}

function normalizeDecimalInput(value: string | number | bigint, label: string): string {
  if (typeof value === "bigint") return value.toString(10);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new ValidationError(`${label} must be a finite number`, { [label]: value });
    }
    // Use toString() but reject exponent form to avoid silent precision loss.
    const s = value.toString();
    if (/[eE]/.test(s)) {
      throw new ValidationError(
        `${label} must not use scientific notation; pass a decimal string for precise values`,
        { [label]: value }
      );
    }
    return s;
  }
  if (typeof value === "string") {
    const s = value.trim();
    if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(s)) {
      throw new ValidationError(`${label} must be a decimal string`, { [label]: value });
    }
    return s;
  }
  throw new ValidationError(`${label} must be a string, number, or bigint`, { [label]: value });
}

/**
 * Convert a decimal XLM amount to stroops (1 XLM = 10,000,000 stroops).
 * Accepts a decimal string/number/bigint. Rejects scientific notation and
 * fractional precision beyond 7 decimal places (stroops) to avoid silent
 * truncation.
 */
export function toStroops(amount: string | number | bigint): bigint {
  const s = normalizeDecimalInput(amount, "amount");
  const negative = s.startsWith("-");
  if (negative) {
    throw new ValidationError("amount must not be negative", { amount: s });
  }
  const unsigned = s.replace(/^\+/, "");
  const [wholePart, fracPartRaw = ""] = unsigned.split(".");
  if (fracPartRaw.length > 7) {
    throw new ValidationError("amount has too many decimal places (max 7 for stroops)", {
      amount: s,
      decimalPlaces: fracPartRaw.length,
    });
  }
  const fracPart = (fracPartRaw + "0000000").slice(0, 7);
  const stroops = BigInt(wholePart || "0") * STROOPS_PER_XLM + BigInt(fracPart || "0");
  if (stroops > MAX_U64) {
    throw new ValidationError("amount overflows uint64 stroop range", {
      amount: s,
      stroops: stroops.toString(),
      max: MAX_U64.toString(),
    });
  }
  return stroops;
}

/**
 * Convert stroops to a decimal XLM string with up to 7 decimal places.
 * Trailing zeros are trimmed (but "0" is preserved).
 */
export function fromStroops(stroops: string | number | bigint): string {
  let value: bigint;
  if (typeof stroops === "bigint") {
    value = stroops;
  } else if (typeof stroops === "number") {
    if (!Number.isFinite(stroops) || !Number.isInteger(stroops)) {
      throw new ValidationError("stroops must be an integer", { stroops });
    }
    if (!Number.isSafeInteger(stroops)) {
      throw new ValidationError("stroops number is not a safe integer; pass a string or bigint", {
        stroops,
      });
    }
    value = BigInt(stroops);
  } else {
    value = BigInt(assertIntegerString(stroops, "stroops"));
  }

  if (value < 0n) {
    throw new ValidationError("stroops must not be negative", { stroops: value.toString() });
  }
  if (value > MAX_U64) {
    throw new ValidationError("stroops overflows uint64 range", {
      stroops: value.toString(),
      max: MAX_U64.toString(),
    });
  }

  const whole = value / STROOPS_PER_XLM;
  const frac = value % STROOPS_PER_XLM;
  if (frac === 0n) return whole.toString(10);
  const fracStr = frac.toString(10).padStart(7, "0").replace(/0+$/, "");
  return `${whole.toString(10)}.${fracStr}`;
}

/** Options for formatting a stroop amount for display. */
export interface FormatStroopsOptions {
  /** Minimum fractional digits to show (default 0). */
  minFractionDigits?: number;
  /** Maximum fractional digits to show (default 7). */
  maxFractionDigits?: number;
  /** Append the asset suffix (default "XLM"). Set to "" to omit. */
  suffix?: string;
  /** Use grouping separators for the whole-number part (default false). */
  group?: boolean;
}

/**
 * Format a stroop amount as a human-readable decimal string.
 * Keeps expected decimal places and never silently truncates; if the value
 * has more precision than `maxFractionDigits`, it throws.
 */
export function formatStroops(
  stroops: string | number | bigint,
  options: FormatStroopsOptions = {}
): string {
  const {
    minFractionDigits = 0,
    maxFractionDigits = 7,
    suffix = "XLM",
    group = false,
  } = options;

  if (!Number.isInteger(minFractionDigits) || minFractionDigits < 0 || minFractionDigits > 7) {
    throw new ValidationError("minFractionDigits must be an integer between 0 and 7", {
      minFractionDigits,
    });
  }
  if (
    !Number.isInteger(maxFractionDigits) ||
    maxFractionDigits < 0 ||
    maxFractionDigits > 7 ||
    maxFractionDigits < minFractionDigits
  ) {
    throw new ValidationError("maxFractionDigits must be an integer between minFractionDigits and 7", {
      maxFractionDigits,
      minFractionDigits,
    });
  }

  const decimal = fromStroops(stroops); // canonical, no trailing zeros
  const [wholePart, fracRaw = ""] = decimal.split(".");
  const whole = wholePart ?? "0";
  if (fracRaw.length > maxFractionDigits) {
    throw new ValidationError("amount precision exceeds maxFractionDigits", {
      stroops: String(stroops),
      decimal,
      maxFractionDigits,
    });
  }
  const frac = fracRaw.padEnd(minFractionDigits, "0");
  const wholeGrouped = group ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : whole;
  const body = frac.length > 0 ? `${wholeGrouped}.${frac}` : wholeGrouped;
  return suffix ? `${body} ${suffix}` : body;
}

/**
 * Parse a display decimal amount into stroops (convenience alias for toStroops
 * with string input semantics). Kept explicit for API clarity.
 */
export function parseDecimalToStroops(amount: string): bigint {
  return toStroops(amount);
}
