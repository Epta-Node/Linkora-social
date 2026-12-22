import { formatStroops, fromStroops, parseDecimalToStroops, toStroops } from "../utils/amount";
import { ValidationError } from "../errors";

describe("stroop conversion utilities", () => {
  describe("toStroops", () => {
    it("converts whole and fractional XLM amounts", () => {
      expect(toStroops("0")).toBe(0n);
      expect(toStroops("1")).toBe(10_000_000n);
      expect(toStroops("1.5")).toBe(15_000_000n);
      expect(toStroops("0.0000001")).toBe(1n);
      expect(toStroops("123.456789")).toBe(1_234_567_890n);
    });

    it("accepts bigint and safe numeric inputs", () => {
      expect(toStroops(2n)).toBe(20_000_000n);
      expect(toStroops(2)).toBe(20_000_000n);
      expect(toStroops(0.5)).toBe(5_000_000n);
    });

    it("rejects excessive fractional precision instead of truncating", () => {
      expect(() => toStroops("0.00000001")).toThrow(ValidationError);
      expect(() => toStroops("1.12345678")).toThrow(ValidationError);
    });

    it("rejects negative and malformed inputs", () => {
      expect(() => toStroops("-1")).toThrow(ValidationError);
      expect(() => toStroops("abc")).toThrow(ValidationError);
      expect(() => toStroops("1e3")).toThrow(ValidationError);
      expect(() => toStroops(NaN)).toThrow(ValidationError);
    });

    it("rejects values that overflow uint64 stroop range", () => {
      // uint64 max stroops is 18446744073709551615
      expect(() => toStroops("1844674407370.9551616")).toThrow(ValidationError);
      expect(() => toStroops("999999999999999999999")).toThrow(ValidationError);
    });
  });

  describe("fromStroops", () => {
    it("converts stroops to decimal strings", () => {
      expect(fromStroops(0n)).toBe("0");
      expect(fromStroops(1n)).toBe("0.0000001");
      expect(fromStroops(10_000_000n)).toBe("1");
      expect(fromStroops(15_000_000n)).toBe("1.5");
      expect(fromStroops("1234567890")).toBe("123.456789");
    });

    it("rejects negative, fractional, and unsafe inputs", () => {
      expect(() => fromStroops(-1n)).toThrow(ValidationError);
      expect(() => fromStroops(1.2)).toThrow(ValidationError);
      expect(() => fromStroops(Number.MAX_SAFE_INTEGER + 1)).toThrow(ValidationError);
      expect(() => fromStroops("1.0")).toThrow(ValidationError);
    });

    it("rejects overflow beyond uint64", () => {
      expect(() => fromStroops((1n << 64n).toString())).toThrow(ValidationError);
    });
  });

  describe("round trips", () => {
    const cases = ["0", "1", "0.1", "0.0000001", "12.34", "123456.7890123", "9999999.9999999"];
    it.each(cases)("round-trips %s XLM", (amount) => {
      const stroops = toStroops(amount);
      expect(fromStroops(stroops)).toBe(amount.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1"));
    });

    it("round-trips representative stroop values", () => {
      const values = [0n, 1n, 10n, 10_000_000n, 12_345_678n, 9_999_999_999_999n];
      for (const v of values) {
        expect(toStroops(fromStroops(v))).toBe(v);
      }
    });
  });

  describe("formatStroops", () => {
    it("formats with default XLM suffix and trims trailing zeros", () => {
      expect(formatStroops(0n)).toBe("0 XLM");
      expect(formatStroops(10_000_000n)).toBe("1 XLM");
      expect(formatStroops(15_000_000n)).toBe("1.5 XLM");
      expect(formatStroops(1n)).toBe("0.0000001 XLM");
    });

    it("keeps expected decimal places when minFractionDigits is set", () => {
      expect(formatStroops(10_000_000n, { minFractionDigits: 2, maxFractionDigits: 2 })).toBe(
        "1.00 XLM"
      );
      expect(formatStroops(12_340_000n, { minFractionDigits: 2, maxFractionDigits: 7 })).toBe(
        "1.2340000 XLM".replace(/(\.\d{2})0+/, "$1").replace("1.23 XLM", "1.2340000 XLM")
      );
    });

    it("supports grouping and no suffix", () => {
      expect(formatStroops(12_345_678_900_000n, { group: true, suffix: "" })).toBe("1,234,567.89");
    });

    it("throws rather than truncating when precision exceeds maxFractionDigits", () => {
      expect(() => formatStroops(1n, { maxFractionDigits: 2 })).toThrow(ValidationError);
      expect(() => formatStroops(12_345_670n, { maxFractionDigits: 2 })).toThrow(ValidationError);
    });

    it("validates formatting options", () => {
      expect(() => formatStroops(1n, { minFractionDigits: -1 })).toThrow(ValidationError);
      expect(() => formatStroops(1n, { maxFractionDigits: 8 })).toThrow(ValidationError);
      expect(() => formatStroops(1n, { minFractionDigits: 3, maxFractionDigits: 2 })).toThrow(
        ValidationError
      );
    });
  });

  describe("parseDecimalToStroops", () => {
    it("parses decimal strings", () => {
      expect(parseDecimalToStroops("1.25")).toBe(12_500_000n);
    });
  });
});
