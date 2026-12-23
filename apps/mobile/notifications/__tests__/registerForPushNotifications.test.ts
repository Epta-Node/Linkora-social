/** #2067 — permission prompts, persisted registration and the feature flag. */
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

const mockStore = new Map<string, string>();

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockStore.delete(key);
  }),
}));

import {
  deregisterTokenFromIndexer,
  getPushRegistration,
  registerForPushNotificationsAsync,
} from "../registerForPushNotifications";

const ADDRESS = "GALICE";
const TOKEN = "ExponentPushToken[dummy]";

const getPermissions = Notifications.getPermissionsAsync as jest.Mock;
const requestPermissions = Notifications.requestPermissionsAsync as jest.Mock;
const setChannel = Notifications.setNotificationChannelAsync as jest.Mock;
const getToken = Notifications.getExpoPushTokenAsync as jest.Mock;

const originalFetch = global.fetch;
const originalOS = Platform.OS;
const fetchMock = jest.fn();

function setPlatform(os: "ios" | "android") {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => os });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  process.env.EXPO_PUBLIC_PUSH_NOTIFICATIONS = "1";
  process.env.EXPO_PUBLIC_INDEXER_URL = "https://indexer.example.com";
  getPermissions.mockResolvedValue({ status: "undetermined", canAskAgain: true });
  requestPermissions.mockResolvedValue({ status: "granted" });
  fetchMock.mockResolvedValue({ ok: true, status: 204 });
  global.fetch = fetchMock as never;
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  global.fetch = originalFetch;
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => originalOS });
  delete process.env.EXPO_PUBLIC_PUSH_NOTIFICATIONS;
});

describe("feature flag", () => {
  it.each([undefined, "", "0", "true"])("does nothing when the flag is %p", async (value) => {
    if (value === undefined) delete process.env.EXPO_PUBLIC_PUSH_NOTIFICATIONS;
    else process.env.EXPO_PUBLIC_PUSH_NOTIFICATIONS = value;
    mockStore.set("linkora_push_token", TOKEN);

    await expect(registerForPushNotificationsAsync(ADDRESS)).resolves.toBeNull();
    await deregisterTokenFromIndexer(ADDRESS);

    expect(getPermissions).not.toHaveBeenCalled();
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(setChannel).not.toHaveBeenCalled();
    expect(getToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("permission prompt", () => {
  it("prompts on iOS without creating a channel", async () => {
    setPlatform("ios");
    await expect(registerForPushNotificationsAsync(ADDRESS)).resolves.toBe(TOKEN);
    expect(requestPermissions).toHaveBeenCalledTimes(1);
    expect(setChannel).not.toHaveBeenCalled();
  });

  it("creates the Android channel before prompting", async () => {
    setPlatform("android");
    await expect(registerForPushNotificationsAsync(ADDRESS)).resolves.toBe(TOKEN);
    expect(setChannel.mock.invocationCallOrder[0]).toBeLessThan(
      requestPermissions.mock.invocationCallOrder[0]!
    );
  });

  it("does not prompt again once permission is granted", async () => {
    getPermissions.mockResolvedValue({ status: "granted" });
    await registerForPushNotificationsAsync(ADDRESS);
    expect(requestPermissions).not.toHaveBeenCalled();
  });

  it("does not prompt when the system will no longer ask", async () => {
    getPermissions.mockResolvedValue({ status: "denied", canAskAgain: false });
    await expect(registerForPushNotificationsAsync(ADDRESS)).resolves.toBeNull();
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not register when the user declines", async () => {
    requestPermissions.mockResolvedValue({ status: "denied" });
    await expect(registerForPushNotificationsAsync(ADDRESS)).resolves.toBeNull();
    expect(getToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("registration state", () => {
  it("is remembered, so the next launch does not register again", async () => {
    await registerForPushNotificationsAsync(ADDRESS);
    await expect(getPushRegistration()).resolves.toMatchObject({ address: ADDRESS, token: TOKEN });

    await registerForPushNotificationsAsync(ADDRESS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("registers again for another account, a new token or an old registration", async () => {
    await registerForPushNotificationsAsync(ADDRESS);
    await registerForPushNotificationsAsync("GBOB");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    getToken.mockResolvedValueOnce({ data: "ExponentPushToken[rotated]" });
    await registerForPushNotificationsAsync("GBOB");
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const eightDays = 8 * 24 * 60 * 60 * 1000;
    mockStore.set(
      "linkora_push_registration",
      JSON.stringify({ address: "GBOB", token: TOKEN, registeredAt: Date.now() - eightDays })
    );
    await registerForPushNotificationsAsync("GBOB");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("does not remember a registration the server rejected", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    await registerForPushNotificationsAsync(ADDRESS);
    await expect(getPushRegistration()).resolves.toBeNull();

    await registerForPushNotificationsAsync(ADDRESS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("is forgotten on sign-out even when the server cannot be reached", async () => {
    await registerForPushNotificationsAsync(ADDRESS);
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await deregisterTokenFromIndexer(ADDRESS);
    await expect(getPushRegistration()).resolves.toBeNull();
  });
});
