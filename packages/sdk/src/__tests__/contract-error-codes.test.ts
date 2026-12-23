import {
  CONTRACT_ERROR_MESSAGES,
  ContractErrorCode,
  ContractError,
  CooldownError,
  InsufficientBalanceError,
  NotFoundError,
  ValidationError,
  contractErrorCodeOf,
  inspectContractError,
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
    expect(err.details).toEqual({
      contractErrorCode: 143,
      contractError: "MathOverflow",
      raw: "HostError: Error(Contract, #143)",
    });
    expect((err as any).contractCode).toBe(143);
    expect((err as any).contractErrorName).toBe("MathOverflow");
  });

  it("maps new codes to their typed error classes", () => {
    expect(mapError("Error(Contract, #144)")).toBeInstanceOf(CooldownError);
    expect(mapError("Error(Contract, #155)")).toBeInstanceOf(InsufficientBalanceError);
    expect(mapError("Error(Contract, #184)")).toBeInstanceOf(NotFoundError);
    expect(mapError("Error(Contract, #211)")).toBeInstanceOf(ContractError);
  });

  it("falls back to a generic contract error carrying raw data for unknown codes", () => {
    const raw = "HostError: Error(Contract, #6) panic!('blocked')";
    const err = mapError(raw);
    expect(err).toBeInstanceOf(ContractError);
    expect(err.message).toContain("unknown error code #6");
    expect((err as any).contractCode).toBe(6);
    expect(err.details?.contractErrorCode).toBe(6);
    expect(err.details?.raw).toBe(raw);
    expect(err.details?.unmapped).toBe(true);
  });
});

describe("inspectContractError", () => {
  it("returns structured info for mapped and unmapped contract codes", () => {
    expect(inspectContractError(new Error("HostError: Error(Contract, #143)"))).toEqual({
      code: 143,
      name: "MathOverflow",
      message: "arithmetic overflow",
      raw: "HostError: Error(Contract, #143)",
    });

    const unknown = inspectContractError("Error(Contract, #999)");
    expect(unknown.code).toBe(999);
    expect(unknown.name).toBeUndefined();
    expect(unknown.message).toBeUndefined();
    expect(unknown.raw).toBe("Error(Contract, #999)");
  });

  it("returns null code when no contract code is present", () => {
    expect(inspectContractError(new Error("network down"))).toEqual({
      code: null,
      raw: "network down",
    });
  });
});
