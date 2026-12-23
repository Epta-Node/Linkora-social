/** #2068 — the edit screen: upload, submit, persist, and inline errors. */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

const mockSubmitTx = jest.fn();
const mockPick = jest.fn();
const mockCompress = jest.fn();
const mockUpload = jest.fn();
const mockLoad = jest.fn();
const mockSaveFields = jest.fn();
const mockSaveAvatar = jest.fn();

jest.mock("../../../hooks/useWallet", () => ({
  useWallet: () => ({ address: "GA", connected: true }),
}));
jest.mock("../../../hooks/useNetwork", () => ({
  useNetwork: () => ({ network: { id: "TESTNET" } }),
}));
jest.mock("../../../hooks/useSubmitTx", () => ({ useSubmitTx: () => mockSubmitTx }));
jest.mock("../../../context/ToastContext", () => ({
  useToast: () => ({ showPending: jest.fn(), showSuccess: jest.fn(), showError: jest.fn() }),
}));
jest.mock("../../../utils/avatar", () => ({
  pickAvatar: () => mockPick(),
  compressAvatar: (image: unknown) => mockCompress(image),
  uploadAvatar: (uri: string) => mockUpload(uri),
}));
jest.mock("../../../utils/profileStore", () => ({
  loadProfile: () => mockLoad(),
  saveConfirmedFields: (...args: unknown[]) => mockSaveFields(...args),
  saveAvatarUrl: (...args: unknown[]) => mockSaveAvatar(...args),
}));

import EditProfileScreen from "../edit";

// The mapped mock itself; an import or requireMock would give a copy.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { router } = require("expo-router") as { router: { back: jest.Mock } };

// The first render loads React Native's components, which is slow when cold.
jest.setTimeout(30000);

const TOKEN = "C" + "A".repeat(55);
const URL = "https://indexer.example.com/a.jpg";

async function renderLoaded() {
  render(<EditProfileScreen />);
  await waitFor(() => expect(screen.getByLabelText("Username").props.value).toBe("alice"));
}
async function press(label: string) {
  await act(async () => {
    fireEvent.press(screen.getByLabelText(label));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLoad.mockResolvedValue({ address: "GA", username: "alice", creatorToken: TOKEN });
  mockPick.mockResolvedValue({ uri: "file:///big.png", width: 4000 });
  mockCompress.mockResolvedValue("file:///small.jpg");
  mockUpload.mockResolvedValue(URL);
  mockSubmitTx.mockResolvedValue("hash");
});

it("saves the fields only after the transaction is confirmed", async () => {
  await renderLoaded();
  fireEvent.changeText(screen.getByLabelText("Username"), "alice_new");
  await press("Save profile");

  expect(mockSubmitTx).toHaveBeenCalledWith(`set_profile:GA:alice_new:${TOKEN}`);
  expect(mockSaveFields).toHaveBeenCalledWith("GA", "TESTNET", {
    username: "alice_new",
    creatorToken: TOKEN,
  });
  expect(router.back).toHaveBeenCalled();
});

it("saves nothing when the transaction fails, and does not upload twice on retry", async () => {
  mockSubmitTx.mockRejectedValueOnce(new Error("rejected"));
  await renderLoaded();
  await press("Choose avatar image");
  fireEvent.changeText(screen.getByLabelText("Username"), "alice_new");
  await press("Save profile");

  expect(mockSaveFields).not.toHaveBeenCalled();
  expect(mockSaveAvatar).not.toHaveBeenCalled();
  expect(router.back).not.toHaveBeenCalled();

  await press("Save profile");
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockSaveAvatar).toHaveBeenCalledWith("GA", URL);
});

it("uploads the compressed image and skips the transaction for an avatar-only change", async () => {
  await renderLoaded();
  await press("Choose avatar image");
  await press("Save profile");

  expect(mockUpload).toHaveBeenCalledWith("file:///small.jpg");
  expect(mockSaveAvatar).toHaveBeenCalledWith("GA", URL);
  expect(mockSubmitTx).not.toHaveBeenCalled();
  expect(router.back).toHaveBeenCalled();
});

it("shows an upload failure inline and stops before the transaction", async () => {
  mockUpload.mockRejectedValue(new Error("That image is too large. Choose a smaller one."));
  await renderLoaded();
  await press("Choose avatar image");
  fireEvent.changeText(screen.getByLabelText("Username"), "alice_new");
  await press("Save profile");

  expect(screen.getByText("That image is too large. Choose a smaller one.")).toBeTruthy();
  expect(mockSubmitTx).not.toHaveBeenCalled();
  expect(router.back).not.toHaveBeenCalled();
});

it("does not send a second transaction when only saving on the device failed", async () => {
  mockSaveAvatar.mockRejectedValueOnce(new Error("disk full"));
  await renderLoaded();
  await press("Choose avatar image");
  fireEvent.changeText(screen.getByLabelText("Username"), "alice_new");
  await press("Save profile");
  expect(router.back).not.toHaveBeenCalled();

  await press("Save profile");
  expect(mockSubmitTx).toHaveBeenCalledTimes(1);
  expect(mockSaveAvatar).toHaveBeenCalledTimes(2);
  expect(router.back).toHaveBeenCalled();
});

it("explains an invalid creator token inline", async () => {
  await renderLoaded();
  fireEvent.changeText(screen.getByLabelText("Creator token address"), "GABC");
  await press("Save profile");
  expect(screen.getByText("Enter a contract address that starts with C.")).toBeTruthy();
  expect(mockSubmitTx).not.toHaveBeenCalled();
});
