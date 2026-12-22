/**
 * #2071 — tip failures show friendly copy, are logged once, and can be retried
 * unless the tip may already be on-chain.
 */
import { act, renderHook } from "@testing-library/react-native";

const mockSubmitTx = jest.fn();
const mockShowError = jest.fn();
let mockOffline = false;
let mockWallet: { address: string | null; connected: boolean } = {
  address: "GTIPPER",
  connected: true,
};

jest.mock("../useSubmitTx", () => ({ useSubmitTx: () => mockSubmitTx }));
jest.mock("../useWallet", () => ({ useWallet: () => mockWallet }));
jest.mock("../useNetwork", () => ({ useNetwork: () => ({ isOffline: mockOffline }) }));
jest.mock("../../context/ToastContext", () => ({
  useToast: () => ({ showPending: jest.fn(), showSuccess: jest.fn(), showError: mockShowError }),
}));

import { TransactionUnconfirmedError } from "../../utils/networkErrors";
import { useTip } from "../useTip";

const token = { symbol: "XLM", name: "Stellar Lumens", address: "CTOKEN", decimals: 7 };
const request = { postId: 7, amount: 5, token };

describe("useTip", () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSubmitTx.mockReset();
    mockOffline = false;
    mockWallet = { address: "GTIPPER", connected: true };
    consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => consoleError.mockRestore());

  it("reports the transaction hash on success", async () => {
    mockSubmitTx.mockResolvedValue("HASH");
    const { result } = renderHook(() => useTip());

    await act(async () => {
      expect(await result.current.tip(request)).toBe(true);
    });

    expect(result.current.status).toBe("success");
    expect(result.current.result).toEqual({ hash: "HASH", amount: 5, token, protocolFee: 0.05 });
    expect(result.current.error).toBeNull();
  });

  it("is pending while the tip is in flight", async () => {
    let finish: (hash: string) => void = () => undefined;
    mockSubmitTx.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)));
    const { result } = renderHook(() => useTip());

    let sent: Promise<boolean> = Promise.resolve(false);
    act(() => {
      sent = result.current.tip(request);
    });
    expect(result.current.pending).toBe(true);

    await act(async () => {
      finish("HASH");
      await sent;
    });
    expect(result.current.pending).toBe(false);
  });

  it("hides raw error text and logs the failure once", async () => {
    mockSubmitTx.mockRejectedValue(new Error("RPC HTTP error 503: upstream"));
    const { result } = renderHook(() => useTip());

    await act(async () => {
      expect(await result.current.tip(request)).toBe(false);
    });

    expect(result.current.error).toBe("We couldn't send your tip. Please try again.");
    expect(mockShowError).toHaveBeenCalledWith("We couldn't send your tip. Please try again.");
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      "[network] tip.submit failed",
      { operation: "tip.submit", postId: 7, amount: 5, token: "XLM" },
      expect.any(Error)
    );
  });

  it("retries the same tip", async () => {
    mockSubmitTx.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce("HASH");
    const { result } = renderHook(() => useTip());

    await act(async () => {
      await result.current.tip(request);
    });
    await act(async () => {
      expect(await result.current.retry()).toBe(true);
    });

    expect(mockSubmitTx).toHaveBeenCalledTimes(2);
    expect(mockSubmitTx.mock.calls[1]).toEqual(mockSubmitTx.mock.calls[0]);
    expect(result.current.status).toBe("success");
  });

  it("never resubmits a tip that may already be on-chain", async () => {
    mockSubmitTx.mockRejectedValue(new TransactionUnconfirmedError("timed out"));
    const { result } = renderHook(() => useTip());

    await act(async () => {
      await result.current.tip(request);
    });
    expect(result.current.unconfirmed).toBe(true);
    expect(result.current.error).toMatch(/couldn't confirm it/);

    await act(async () => {
      expect(await result.current.retry()).toBe(false);
    });
    expect(mockSubmitTx).toHaveBeenCalledTimes(1);
  });

  it("does not submit while offline or without a wallet", async () => {
    mockOffline = true;
    const offline = renderHook(() => useTip());
    await act(async () => {
      expect(await offline.result.current.tip(request)).toBe(false);
    });
    expect(offline.result.current.error).toMatch(/offline/i);

    mockOffline = false;
    mockWallet = { address: null, connected: false };
    const disconnected = renderHook(() => useTip());
    await act(async () => {
      expect(await disconnected.result.current.tip(request)).toBe(false);
    });
    expect(disconnected.result.current.error).toMatch(/connect your wallet/i);
    expect(mockSubmitTx).not.toHaveBeenCalled();
  });

  it("has nothing to retry after a reset", async () => {
    mockSubmitTx.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useTip());
    await act(async () => {
      await result.current.tip(request);
    });
    act(() => result.current.reset());

    expect(result.current.error).toBeNull();
    await act(async () => {
      expect(await result.current.retry()).toBe(false);
    });
    expect(mockSubmitTx).toHaveBeenCalledTimes(1);
  });
});
