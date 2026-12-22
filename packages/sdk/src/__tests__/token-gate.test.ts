import { checkTokenGate } from "../token-gate";
import { ValidationError } from "../errors";

describe("checkTokenGate", () => {
  it("reports pass with sufficient balance", async () => {
    const balanceOf = jest.fn().mockResolvedValue(150n);
    const result = await checkTokenGate({ owner: "GOWNER", threshold: 100n, balanceOf });

    expect(result).toEqual({ ok: true, balance: 150n, threshold: 100n });
    expect(balanceOf).toHaveBeenCalledWith("GOWNER");
  });

  it("reports pass when balance equals threshold", async () => {
    const result = await checkTokenGate({
      owner: "GOWNER",
      threshold: "100",
      balanceOf: async () => "100",
    });
    expect(result).toEqual({ ok: true, balance: 100n, threshold: 100n });
  });

  it("reports shortfall amount when below threshold", async () => {
    const result = await checkTokenGate({
      owner: "GOWNER",
      threshold: 100n,
      balanceOf: async () => 40n,
    });
    expect(result).toEqual({ ok: false, balance: 40n, threshold: 100n, shortfall: 60n });
  });

  it("accepts number/string amounts and normalizes to bigint", async () => {
    const result = await checkTokenGate({
      owner: "GOWNER",
      threshold: 10,
      balanceOf: async () => "3",
    });
    expect(result).toEqual({ ok: false, balance: 3n, threshold: 10n, shortfall: 7n });
  });

  it("validates inputs", async () => {
    await expect(
      checkTokenGate({ owner: "", threshold: 1n, balanceOf: async () => 1n })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      checkTokenGate({ owner: "G", threshold: -1n, balanceOf: async () => 1n })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      checkTokenGate({ owner: "G", threshold: 1n, balanceOf: async () => -1n })
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
