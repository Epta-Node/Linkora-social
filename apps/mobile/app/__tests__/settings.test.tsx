/** #2069 — network and biometric controls on the settings screen. */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

const mockSetNetwork = jest.fn();
const mockChange = jest.fn();
const mockGet = jest.fn();

jest.mock("../../hooks/useNetwork", () => ({
  useNetwork: () => ({
    network: { id: "TESTNET", label: "Testnet" },
    rpcUrl: "https://soroban-testnet.stellar.org",
    contractId: "CCONTRACT",
    warning: null,
    isMainnet: false,
    setSelectedNetwork: mockSetNetwork,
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
jest.mock("../../utils/biometric-signer", () => ({
  changeBiometricsEnabled: (enabled: boolean) => mockChange(enabled),
}));
jest.mock("../../utils/secureStorage", () => ({ getBiometricsEnabled: () => mockGet() }));

import SettingsScreen from "../settings/index";

const toggle = () => screen.getByLabelText("Require biometrics to sign");

async function renderReady() {
  render(<SettingsScreen />);
  await waitFor(() => expect(toggle().props.disabled).toBe(false));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGet.mockResolvedValue(false);
  mockChange.mockResolvedValue(true);
  mockSetNetwork.mockResolvedValue(undefined);
  jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
});

it("shows the saved biometric choice", async () => {
  mockGet.mockResolvedValue(true);
  await renderReady();
  expect(toggle().props.value).toBe(true);
});

it("moves the switch only when the change went through", async () => {
  await renderReady();
  mockChange.mockResolvedValueOnce(false);
  await act(async () => {
    fireEvent(toggle(), "valueChange", true);
  });
  expect(toggle().props.value).toBe(false);

  await act(async () => {
    fireEvent(toggle(), "valueChange", true);
  });
  expect(toggle().props.value).toBe(true);
});

it("switches network, and says so when it cannot", async () => {
  await renderReady();
  mockSetNetwork.mockRejectedValueOnce(new Error("keychain locked"));
  await act(async () => {
    fireEvent.press(screen.getByLabelText("Switch to Mainnet"));
  });
  expect(mockSetNetwork).toHaveBeenCalledWith("MAINNET");
  expect(Alert.alert).toHaveBeenCalledWith("Could not switch network", "keychain locked");
});
