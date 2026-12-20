import {
  CONTRACT_ERROR_MESSAGES,
  ContractErrorCode,
  ContractError,
  CooldownError,
  InsufficientBalanceError,
  NotFoundError,
  ValidationError,
  contractErrorCodeOf,
  mapError,
} from "../errors";
import { ContractError as BindingContractError } from "../generated/contracts/linkora";

/** Numeric members of a TypeScript numeric enum as `[name, code]` pairs. */
function members(e: Record<string, string | number>): Array<[string, number]> {
  return Object.entries(e)
    .filter((entry): entry is [string, number] => typeof entry[1] === "number")
    .sort((a, b) => a[1] - b[1]);
}

describe("ContractErrorCode parity with the contract spec (#2021)", () => {
  it("matches the generated binding enum name-for-name and code-for-code", () => {
    expect(members(ContractErrorCode)).toEqual(members(BindingContractError));
  });

  it("is contiguous from 100 so no code was skipped or reused", () => {
    const codes = members(ContractErrorCode).map(([, code]) => code);
    codes.forEach((code, i) => expect(code).toBe(100 + i));
  });

  it("has a human-readable message for every code", () => {
    for (const [name, code] of members(ContractErrorCode)) {
      const msg = CONTRACT_ERROR_MESSAGES[code as ContractErrorCode];
      expect(typeof msg).toBe("string");
      expect(msg.length).toBeGreaterThan(0);
      expect(msg).not.toBe(name);
    }
  });
});

describe("contractErrorCodeOf", () => {
  it("reads the code out of a host error string", () => {
    expect(contractErrorCodeOf(new Error("HostError: Error(Contract, #143)"))).toBe(143);
    expect(contractErrorCodeOf("simulation failed: Error(Contract, #107)")).toBe(107);
  });

  it("reads a numeric code property", () => {
    expect(contractErrorCodeOf({ code: 125 })).toBe(125);
  });

  it("returns null when there is no contract error", () => {
    expect(contractErrorCodeOf(new Error("Error(WasmVm, InvalidAction)"))).toBeNull();
    expect(contractErrorCodeOf(undefined)).toBeNull();
  });
});

describe("mapError with stable contract codes", () => {
  it("maps an overflow host error to ValidationError with the readable message", () => {
    const err = mapError(new Error("HostError: Error(Contract, #143)"));
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe("arithmetic overflow");
    expect(err.details).toEqual({ contractErrorCode: 143, contractError: "MathOverflow" });
  });

  it("maps new codes to their typed error classes", () => {
    expect(mapError("Error(Contract, #144)")).toBeInstanceOf(CooldownError);
    expect(mapError("Error(Contract, #155)")).toBeInstanceOf(InsufficientBalanceError);
    expect(mapError("Error(Contract, #184)")).toBeInstanceOf(NotFoundError);
    expect(mapError("Error(Contract, #211)")).toBeInstanceOf(ContractError);
  });

  it("falls back to message heuristics for unknown codes", () => {
    const err = mapError("HostError: Error(Contract, #6) panic!('blocked')");
    expect(err.message).toContain("blocked");
  });
});
