/** #2069 — the biometric choice persists and gates the next signing attempt. */
import * as LocalAuthentication from "expo-local-authentication";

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

jest.mock("expo-local-authentication", () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  isEnrolledAsync: jest.fn(),
  getEnrolledLevelAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));

import { authorizeSigning, changeBiometricsEnabled } from "../biometric-signer";
import { getBiometricsEnabled, secureStorage } from "../secureStorage";

const isEnrolled = LocalAuthentication.isEnrolledAsync as jest.Mock;
const enrolledLevel = LocalAuthentication.getEnrolledLevelAsync as jest.Mock;
const authenticate = LocalAuthentication.authenticateAsync as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  isEnrolled.mockResolvedValue(true);
  enrolledLevel.mockResolvedValue(3);
  authenticate.mockResolvedValue({ success: true });
});

it("is off by default and does not prompt", async () => {
  await expect(authorizeSigning()).resolves.toBeUndefined();
  expect(authenticate).not.toHaveBeenCalled();
});

it("applies to the next signing attempt in both directions", async () => {
  await expect(changeBiometricsEnabled(true)).resolves.toBe(true);
  authenticate.mockClear();
  await authorizeSigning();
  expect(authenticate).toHaveBeenCalledTimes(1);

  await expect(changeBiometricsEnabled(false)).resolves.toBe(true);
  authenticate.mockClear();
  await authorizeSigning();
  expect(authenticate).not.toHaveBeenCalled();
});

it("refuses to sign when the check fails or the setting cannot be read", async () => {
  await changeBiometricsEnabled(true);
  authenticate.mockResolvedValue({ success: false, error: "user_cancel" });
  await expect(authorizeSigning()).rejects.toThrow("was not signed");

  const SecureStore = jest.requireMock("expo-secure-store");
  SecureStore.getItemAsync.mockRejectedValueOnce(new Error("keychain locked"));
  await expect(authorizeSigning()).rejects.toThrow("keychain locked");
});

it("cannot be turned off without passing the check", async () => {
  await changeBiometricsEnabled(true);
  authenticate.mockResolvedValue({ success: false, error: "user_cancel" });
  await expect(changeBiometricsEnabled(false)).resolves.toBe(false);
  await expect(getBiometricsEnabled()).resolves.toBe(true);
});

it("can be turned off when the device no longer has a screen lock", async () => {
  await changeBiometricsEnabled(true);
  enrolledLevel.mockResolvedValue(0);
  authenticate.mockResolvedValue({ success: false, error: "not_enrolled" });
  await expect(changeBiometricsEnabled(false)).resolves.toBe(true);
});

it("cannot be turned on without enrolled biometrics", async () => {
  isEnrolled.mockResolvedValue(false);
  await expect(changeBiometricsEnabled(true)).rejects.toThrow("Set up fingerprint");
  await expect(getBiometricsEnabled()).resolves.toBe(false);
});

it("is out of reach of the storage mini apps can use", async () => {
  await expect(secureStorage.set("biometrics_enabled", false)).rejects.toThrow("non-allowlisted");
});
