/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports */

const mockFreighterGetPublicKey = jest.fn();
const mockFreighterSign = jest.fn();

const MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015";

const { WalletAdapterRegistry } = require("../wallet/registry") as typeof import("../wallet/registry");
const { FreighterWalletAdapter } = require("../wallet/freighter") as typeof import("../wallet/freighter");
const { WalletConnectWalletAdapter } = require("../wallet/walletconnect") as typeof import("../wallet/walletconnect");

describe("WalletAdapterRegistry", () => {
  it("registers and resolves adapters by name", async () => {
    const adapter = {
      name: "custom",
      connect: jest.fn().mockResolvedValue({ address: "GAAA" }),
      signTransaction: jest.fn().mockResolvedValue("SIGNED"),
      disconnect: jest.fn().mockResolvedValue(undefined),
    };

    const registry = new WalletAdapterRegistry();
    registry.register("custom", () => adapter);

    expect(registry.has("custom")).toBe(true);
    expect(registry.list()).toEqual(["custom"]);
    expect(registry.get("custom")).toBe(adapter);
  });

  it("resolves case-insensitively and supports instance registration", () => {
    const adapter = {
      name: "Freighter",
      connect: jest.fn(),
      signTransaction: jest.fn(),
      disconnect: jest.fn(),
    };
    const registry = new WalletAdapterRegistry().registerAdapter(adapter as any);

    expect(registry.has("freighter")).toBe(true);
    expect(registry.get("FREIGHTER")).toBe(adapter);
  });

  it("throws a helpful error for unknown adapters", () => {
    const registry = new WalletAdapterRegistry();
    registry.register("freighter", () => ({ name: "freighter" } as any));

    expect(() => registry.get("walletconnect")).toThrow(
      /Unknown wallet adapter "walletconnect".*freighter/
    );
  });
});

describe("FreighterWalletAdapter", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (global as any).window = {
      freighter: {
        getPublicKey: mockFreighterGetPublicKey,
        signTransaction: mockFreighterSign,
      },
    };
  });

  afterEach(() => {
    delete (global as any).window;
  });

  it("satisfies the adapter contract for connect/sign/disconnect", async () => {
    mockFreighterGetPublicKey.mockResolvedValue("GPUBLICKEY123");
    mockFreighterSign.mockResolvedValue("SIGNED_XDR");

    const adapter = new FreighterWalletAdapter({ network: "mainnet" });

    await expect(adapter.connect()).resolves.toEqual({ address: "GPUBLICKEY123" });
    await expect(adapter.signTransaction("XDR_IN")).resolves.toBe("SIGNED_XDR");
    await expect(adapter.disconnect()).resolves.toBeUndefined();

    expect(mockFreighterSign).toHaveBeenCalledWith("XDR_IN", {
      networkPassphrase: MAINNET_PASSPHRASE,
    });
  });

  it("can be resolved from the registry without app-level changes", async () => {
    mockFreighterGetPublicKey.mockResolvedValue("GPUBLICKEY123");
    mockFreighterSign.mockResolvedValue("SIGNED_XDR");

    const registry = new WalletAdapterRegistry().register(
      "freighter",
      () => new FreighterWalletAdapter({ network: "testnet" })
    );

    const adapter = registry.get("freighter");
    const session = await adapter.connect();
    const signed = await adapter.signTransaction("XDR_IN");

    expect(session.address).toBe("GPUBLICKEY123");
    expect(signed).toBe("SIGNED_XDR");
  });
});

describe("WalletConnectWalletAdapter", () => {
  it("satisfies the adapter contract for connect/sign/disconnect", async () => {
    const client = {
      connect: jest.fn().mockResolvedValue({
        address: "GWALLETCONNECTPUBKEY",
        topic: "topic-1",
      }),
      signTransaction: jest.fn().mockResolvedValue({ signedXDR: "SIGNED_XDR" }),
      disconnect: jest.fn().mockResolvedValue(undefined),
    };

    const adapter = new WalletConnectWalletAdapter({
      client,
      wcUri: "wc:abc@2?relay-protocol=irn",
      networkPassphrase: MAINNET_PASSPHRASE,
      onQrCodePayload: jest.fn(),
      onDeepLink: jest.fn(),
    });

    await expect(adapter.connect()).resolves.toEqual({
      address: "GWALLETCONNECTPUBKEY",
      networkPassphrase: MAINNET_PASSPHRASE,
    });

    await expect(adapter.signTransaction("UNSIGNED_XDR")).resolves.toBe("SIGNED_XDR");
    await adapter.disconnect();

    expect(client.connect).toHaveBeenCalled();
    expect(client.signTransaction).toHaveBeenCalledWith({
      xdr: "UNSIGNED_XDR",
      address: "GWALLETCONNECTPUBKEY",
      networkPassphrase: MAINNET_PASSPHRASE,
    });
    expect(client.disconnect).toHaveBeenCalledWith({
      topic: "topic-1",
      address: "GWALLETCONNECTPUBKEY",
    });
  });

  it("can be resolved from the registry and swapped without app-level changes", async () => {
    const client = {
      connect: jest.fn().mockResolvedValue({ address: "GWC" }),
      signTransaction: jest.fn().mockResolvedValue("SIGNED"),
      disconnect: jest.fn().mockResolvedValue(undefined),
    };

    const registry = new WalletAdapterRegistry()
      .register("walletconnect", () => new WalletConnectWalletAdapter({ client }))
      .register("freighter", () => new FreighterWalletAdapter());

    async function run(adapterName: string) {
      const adapter = registry.get(adapterName); // app only knows the name
      const conn = await adapter.connect();
      const signed = await adapter.signTransaction("XDR");
      await adapter.disconnect();
      return { conn, signed, name: adapter.name };
    }

    const result = await run("walletconnect");
    expect(result.name).toBe("walletconnect");
    expect(result.conn.address).toBe("GWC");
    expect(result.signed).toBe("SIGNED");
  });
});
