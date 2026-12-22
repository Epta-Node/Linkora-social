/** #2068 — confirmed edits survive a restart and the indexer catching up. */
import AsyncStorage from "@react-native-async-storage/async-storage";

jest.mock("../indexerConfig", () => ({
  resolveIndexerBaseUrl: jest.fn(async () => "https://indexer.example.com"),
}));

import {
  loadProfile,
  saveAvatarUrl,
  saveConfirmedFields,
  subscribeToProfile,
} from "../profileStore";

const originalFetch = global.fetch;
const fetchMock = jest.fn();
const NEW = { username: "alice_new", creatorToken: "CNEW" };

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  global.fetch = fetchMock as never;
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ address: "GA", username: "alice", creator_token: "COLD" }),
  });
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

it("reads the profile from the indexer", async () => {
  await expect(loadProfile("GA", "TESTNET")).resolves.toMatchObject({
    username: "alice",
    creatorToken: "COLD",
    avatarUrl: null,
  });
});

it("treats an address without a profile as empty, and other errors as failures", async () => {
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 });
  await expect(loadProfile("GA", "TESTNET")).resolves.toMatchObject({ username: null });
  fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
  await expect(loadProfile("GA", "TESTNET")).rejects.toThrow("500");
});

it("shows confirmed values until the indexer has had time to catch up", async () => {
  await saveConfirmedFields("GA", "TESTNET", NEW);
  await expect(loadProfile("GA", "TESTNET")).resolves.toMatchObject(NEW);
  await expect(loadProfile("GA", "MAINNET")).resolves.toMatchObject({ username: "alice" });

  const later = Date.now() + 11 * 60 * 1000;
  jest.spyOn(Date, "now").mockReturnValue(later);
  await expect(loadProfile("GA", "TESTNET")).resolves.toMatchObject({ username: "alice" });
});

it("keeps the avatar and tells subscribers about edits", async () => {
  const listener = jest.fn();
  const unsubscribe = subscribeToProfile(listener);
  await saveAvatarUrl("GA", "https://indexer.example.com/a.jpg");
  unsubscribe();
  await saveAvatarUrl("GA", "https://indexer.example.com/b.jpg");

  expect(listener).toHaveBeenCalledTimes(1);
  await expect(loadProfile("GA", "TESTNET")).resolves.toMatchObject({
    avatarUrl: "https://indexer.example.com/b.jpg",
  });
});
