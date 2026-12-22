import { resolveProfileHandle } from "../profileLookup";

jest.mock("../indexerConfig", () => ({ getIndexerBaseUrl: () => "https://indexer.test" }));

const originalFetch = global.fetch;
const respondWith = (response: Record<string, unknown>) => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200, ...response });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};
const profiles = (...rows: Array<[string, string]>) => ({
  json: async () => ({ profiles: rows.map(([username, address]) => ({ username, address })) }),
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe("resolveProfileHandle (#2066)", () => {
  it("returns the address of the exact handle, not of a partial match", async () => {
    const fetchMock = respondWith(profiles(["alice_2", "GTWO"], ["alice", "GONE"]));

    await expect(resolveProfileHandle("@alice")).resolves.toBe("GONE");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://indexer.test/api/profiles/search?q=alice&limit=20"
    );
  });

  it("prefers the same casing, then ignores case", async () => {
    respondWith(profiles(["Alice", "GUPPER"], ["alice", "GLOWER"]));
    await expect(resolveProfileHandle("alice")).resolves.toBe("GLOWER");

    respondWith(profiles(["Alice", "GUPPER"]));
    await expect(resolveProfileHandle("alice")).resolves.toBe("GUPPER");
  });

  it("returns null when only similar names exist", async () => {
    respondWith(profiles(["alice_2", "GTWO"]));
    await expect(resolveProfileHandle("alice")).resolves.toBeNull();
  });

  it("throws when the indexer cannot answer", async () => {
    respondWith({ ok: false, status: 500 });
    await expect(resolveProfileHandle("alice")).rejects.toThrow("status 500");
  });
});
