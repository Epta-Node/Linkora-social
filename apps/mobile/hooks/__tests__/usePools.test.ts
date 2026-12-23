/**
 * #2073 — loading, success, failure and retry for the pools network hook.
 */
import { act, renderHook, waitFor } from "@testing-library/react-native";

jest.mock("../../utils/indexerConfig", () => ({
  getIndexerBaseUrl: () => "https://indexer.test",
}));

import { POOL_CATALOG } from "../../utils/poolCatalog";
import { usePools } from "../usePools";

const originalFetch = global.fetch;
const mockFetch = jest.fn();

const respond = (body: unknown, ok = true, status = 200) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

const row = {
  pool_id: "pool-live",
  token: "XLM",
  balance: "0",
  admins: ["GADMIN"],
  threshold: 2,
};

describe("usePools", () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    mockFetch.mockReset();
    global.fetch = mockFetch as unknown as typeof fetch;
    consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    consoleError.mockRestore();
  });

  it("is loading until the indexer answers, then shows live pools", async () => {
    mockFetch.mockResolvedValue(respond({ pools: [row] }));
    const { result } = renderHook(() => usePools());
    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockFetch).toHaveBeenCalledWith("https://indexer.test/api/pools");
    expect(result.current.pools).toEqual([
      expect.objectContaining({
        id: "pool-live",
        source: "indexer",
        admins: ["GADMIN"],
        threshold: 2,
      }),
    ]);
    expect(result.current.error).toBeNull();
  });

  it("keeps the saved pools and logs once when the indexer fails", async () => {
    mockFetch.mockResolvedValue(respond({}, false, 503));
    const { result } = renderHook(() => usePools());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Could not reach the indexer. Showing saved pools.");
    expect(result.current.pools.map((pool) => pool.id)).toEqual(
      POOL_CATALOG.map((pool) => pool.id)
    );
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it("recovers when a refresh succeeds", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(respond({ pools: [row] }));
    const { result } = renderHook(() => usePools());
    await waitFor(() => expect(result.current.error).not.toBeNull());

    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.pools[0]?.id).toBe("pool-live"));
    expect(result.current.error).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
