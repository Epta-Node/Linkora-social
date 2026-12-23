/**
 * #2071 — failed requests are reported once, through one channel.
 */
import {
  isTransactionUnconfirmed,
  logNetworkError,
  TransactionUnconfirmedError,
} from "../networkErrors";

describe("logNetworkError", () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => consoleError.mockRestore());

  it("reports the error with its request context", () => {
    const error = new Error("status 503");
    logNetworkError(error, { operation: "pools.load", page: 2 });

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      "[network] pools.load failed",
      { operation: "pools.load", page: 2 },
      error
    );
  });

  it("reports an error once even when several layers see it", () => {
    const error = new Error("offline");
    logNetworkError(error, { operation: "tip.submit" });
    logNetworkError(error, { operation: "screen.tip" });

    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it("reports separate failures separately", () => {
    logNetworkError(new Error("offline"), { operation: "feed.load" });
    logNetworkError(new Error("offline"), { operation: "feed.load" });

    expect(consoleError).toHaveBeenCalledTimes(2);
  });

  it("accepts thrown values that are not errors", () => {
    logNetworkError("boom", { operation: "feed.load" });
    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});

describe("isTransactionUnconfirmed", () => {
  it("recognises only transactions with an unknown outcome", () => {
    expect(isTransactionUnconfirmed(new TransactionUnconfirmedError("timed out"))).toBe(true);
    expect(isTransactionUnconfirmed(new Error("rejected"))).toBe(false);
    expect(isTransactionUnconfirmed(undefined)).toBe(false);
  });
});
