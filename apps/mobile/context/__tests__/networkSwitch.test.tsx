/** #2069 — switching networks persists and repoints signing without re-pairing. */
import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react-native";

const mockStore = new Map<string, string>();
const mockAuthorize = jest.fn();
const mockRequest = jest.fn();
let mockAccounts: string[] = [];

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockStore.delete(key);
  }),
}));
jest.mock("@react-native-community/netinfo", () => ({
  useNetInfo: () => ({ isConnected: true }),
}));
jest.mock("../../utils/db", () => ({ clearAllCachedPosts: jest.fn() }));
jest.mock("../../utils/biometric-signer", () => ({ authorizeSigning: () => mockAuthorize() }));

import { NetworkProvider, NETWORK_PRESETS, useNetworkContext } from "../NetworkContext";
import { createWalletConnectAdapter, useWalletContext, WalletProvider } from "../WalletContext";

const signClient = {
  init: async () => ({
    connect: async () => ({
      approval: async () => ({
        topic: "topic",
        namespaces: { stellar: { accounts: mockAccounts } },
      }),
    }),
    request: mockRequest,
  }),
};

const ADDRESS = "G" + "A".repeat(55);

function renderApp() {
  return renderHook(() => ({ network: useNetworkContext(), wallet: useWalletContext() }), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <NetworkProvider>
        <WalletProvider>{children}</WalletProvider>
      </NetworkProvider>
    ),
  });
}

async function connectedApp() {
  globalThis.__LINKORA_WALLET_KIT__ = await createWalletConnectAdapter((async () => ({
    default: signClient,
  })) as never);
  const app = renderApp();
  await waitFor(() => expect(app.result.current.wallet.state).toBe("disconnected"));
  await act(async () => {
    await app.result.current.wallet.connect("walletconnect");
  });
  expect(app.result.current.wallet.state).toBe("connected");
  return app;
}

const sign = () => globalThis.__LINKORA_WALLET_KIT__!.signTransaction!({ txXdr: "XDR" });

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  process.env.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID = "project";
  mockAccounts = [`stellar:testnet:${ADDRESS}`, `stellar:mainnet:${ADDRESS}`];
  mockAuthorize.mockResolvedValue(undefined);
  mockRequest.mockResolvedValue({ signedXdr: "SIGNED" });
});

afterEach(() => {
  delete (globalThis as { __LINKORA_WALLET_KIT__?: unknown }).__LINKORA_WALLET_KIT__;
});

it("restores the chosen network after a restart", async () => {
  const first = renderApp();
  await waitFor(() => expect(first.result.current.network.ready).toBe(true));
  await act(() => first.result.current.network.setSelectedNetwork("MAINNET"));
  first.unmount();

  const second = renderApp();
  await waitFor(() => expect(second.result.current.network.network.id).toBe("MAINNET"));
  expect(second.result.current.network.rpcUrl).toBe(NETWORK_PRESETS.MAINNET.rpcUrl);
  expect(second.result.current.network.contractId).toBe(NETWORK_PRESETS.MAINNET.contractId);
});

it("stays on the current network when the choice cannot be saved", async () => {
  const { result } = renderApp();
  await waitFor(() => expect(result.current.network.ready).toBe(true));
  jest
    .requireMock("expo-secure-store")
    .setItemAsync.mockRejectedValueOnce(new Error("keychain locked"));

  await act(async () => {
    await expect(result.current.network.setSelectedNetwork("MAINNET")).rejects.toThrow("keychain");
  });
  expect(result.current.network.network.id).toBe("TESTNET");
});

it("signs on the new network without reconnecting", async () => {
  const { result } = await connectedApp();
  await sign();
  expect(mockRequest.mock.calls[0]![0].chainId).toBe("stellar:testnet");

  await act(() => result.current.network.setSelectedNetwork("MAINNET"));
  expect(result.current.wallet.state).toBe("connected");
  await sign();
  expect(mockRequest.mock.calls[1]![0].chainId).toBe("stellar:mainnet");
});

it("asks the user to reconnect when the wallet did not approve the new network", async () => {
  mockAccounts = [`stellar:testnet:${ADDRESS}`];
  const { result } = await connectedApp();
  await act(() => result.current.network.setSelectedNetwork("MAINNET"));

  await expect(sign()).rejects.toThrow("not connected to Mainnet");
  expect(mockRequest).not.toHaveBeenCalled();
});

it("does not reach the wallet when the biometric check fails", async () => {
  await connectedApp();
  mockAuthorize.mockRejectedValueOnce(new Error("Biometric check failed."));

  await expect(sign()).rejects.toThrow("Biometric check failed");
  expect(mockRequest).not.toHaveBeenCalled();
});
