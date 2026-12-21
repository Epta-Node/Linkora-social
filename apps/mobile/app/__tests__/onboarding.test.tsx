/**
 * #2075 — first-launch walkthrough: shown once, completion persisted, and
 * replayable from Settings.
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

jest.mock("../../hooks/useNetwork", () => ({
  useNetwork: () => ({
    network: { label: "Testnet" },
    rpcUrl: "https://soroban-testnet.stellar.org",
    contractId: "CCONTRACT",
    warning: null,
    isMainnet: false,
    setSelectedNetwork: jest.fn(),
    setRpcUrl: jest.fn(),
    resetRpcUrl: jest.fn(),
    resetSettings: jest.fn(),
  }),
}));

jest.mock("../../utils/indexerConfig", () => ({
  loadCustomIndexerUrl: jest.fn().mockResolvedValue(null),
  saveCustomIndexerUrl: jest.fn(),
  clearCustomIndexerUrl: jest.fn(),
}));

import Index from "../index";
import OnboardingScreen, { ONBOARDING_SLIDES } from "../onboarding";
import SettingsScreen from "../settings/index";
import {
  hasCompletedOnboarding,
  markOnboardingComplete,
  ONBOARDING_STORAGE_KEY,
  ONBOARDING_VERSION,
  resetOnboarding,
} from "../../utils/onboarding";

// The mapped mock module itself (jest.expo-router-mock.js); a namespace import
// would be a copy that spies cannot reach.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ExpoRouter = require("expo-router");

const router = ExpoRouter.router as {
  push: jest.Mock;
  replace: jest.Mock;
  back: jest.Mock;
  canGoBack: jest.Mock;
};
const Redirect = ExpoRouter.Redirect as jest.Mock;

function redirectedTo(): string | undefined {
  return Redirect.mock.calls.at(-1)?.[0]?.href;
}

beforeEach(async () => {
  jest.clearAllMocks();
  router.canGoBack.mockReturnValue(false);
  await AsyncStorage.clear();
});

describe("onboarding storage", () => {
  it("is not complete on a fresh install, and persists completion", async () => {
    await expect(hasCompletedOnboarding()).resolves.toBe(false);
    await markOnboardingComplete();
    await expect(AsyncStorage.getItem(ONBOARDING_STORAGE_KEY)).resolves.toBe(ONBOARDING_VERSION);
    await expect(hasCompletedOnboarding()).resolves.toBe(true);
    await resetOnboarding();
    await expect(hasCompletedOnboarding()).resolves.toBe(false);
  });

  it("shows again when the walkthrough version changes", async () => {
    await AsyncStorage.setItem(ONBOARDING_STORAGE_KEY, "0");
    await expect(hasCompletedOnboarding()).resolves.toBe(false);
  });
});

describe("app entry", () => {
  it("sends a first launch to the walkthrough", async () => {
    render(<Index />);
    await waitFor(() => expect(redirectedTo()).toBe("/onboarding"));
  });

  it("sends a returning user to the feed", async () => {
    await markOnboardingComplete();
    render(<Index />);
    await waitFor(() => expect(redirectedTo()).toBe("/feed"));
  });

  it("does not trap the user when storage cannot be read", async () => {
    jest.spyOn(AsyncStorage, "getItem").mockRejectedValueOnce(new Error("disk"));
    render(<Index />);
    await waitFor(() => expect(redirectedTo()).toBe("/feed"));
  });
});

describe("OnboardingScreen", () => {
  it("has three slides", () => {
    expect(ONBOARDING_SLIDES).toHaveLength(3);
  });

  it("walks through the slides, then records completion and opens the feed", async () => {
    render(<OnboardingScreen />);

    expect(screen.getByText("Welcome to Linkora")).toBeTruthy();
    expect(screen.getByLabelText("Slide 1 of 3")).toBeTruthy();

    fireEvent.press(screen.getByTestId("onboarding-next"));
    expect(screen.getByText("Connect a wallet")).toBeTruthy();
    expect(screen.getByLabelText("Slide 2 of 3")).toBeTruthy();

    fireEvent.press(screen.getByTestId("onboarding-next"));
    expect(screen.getByText("Tip creators")).toBeTruthy();
    expect(screen.getByText("Get started")).toBeTruthy();
    // No "Skip" on the last slide.
    expect(screen.queryByTestId("onboarding-skip")).toBeNull();

    await act(async () => {
      fireEvent.press(screen.getByTestId("onboarding-next"));
    });

    await expect(hasCompletedOnboarding()).resolves.toBe(true);
    expect(router.replace).toHaveBeenCalledWith("/feed");
  });

  it("counts skipping as completion", async () => {
    render(<OnboardingScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId("onboarding-skip"));
    });

    await expect(hasCompletedOnboarding()).resolves.toBe(true);
    expect(router.replace).toHaveBeenCalledWith("/feed");
  });

  it("returns to the previous screen when replayed", async () => {
    const params = jest.spyOn(ExpoRouter, "useLocalSearchParams").mockReturnValue({ replay: "1" });
    router.canGoBack.mockReturnValue(true);
    render(<OnboardingScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId("onboarding-skip"));
    });

    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
    params.mockRestore();
  });

  it("still lets the user in when completion cannot be saved", async () => {
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk"));
    render(<OnboardingScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId("onboarding-skip"));
    });

    expect(router.replace).toHaveBeenCalledWith("/feed");
  });
});

describe("Settings", () => {
  it("offers to replay the walkthrough", async () => {
    render(<SettingsScreen />);

    const replay = screen.getByLabelText("Replay the walkthrough");
    await act(async () => {
      fireEvent.press(replay);
    });

    expect(router.push).toHaveBeenCalledWith("/onboarding?replay=1");
  });
});
