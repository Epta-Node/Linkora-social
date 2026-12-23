import { SigningError } from "../errors.js";
import type { TransactionLike } from "../types.js";
import {
  generateWalletConnectDeepLink,
  getQrCodePayload,
  isMobileEnvironment,
  openMobileWallet,
} from "../signers/walletconnect.js";
import type { WalletConnection, WalletAdapter } from "./types.js";

export interface WalletConnectSession {
  address: string;
  topic?: string;
  networkPassphrase?: string;
}

/**
 * Minimal client surface needed by {@link WalletConnectWalletAdapter}.
 *
 * This matches the shape used by WalletConnect v2 sign clients while keeping
 * the adapter decoupled from a specific SDK version.
 */
export interface WalletConnectClientLike {
  connect(params?: Record<string, unknown>): Promise<WalletConnectSession>;
  signTransaction(params: {
    xdr: string;
    address: string;
    networkPassphrase?: string;
  }): Promise<string | { signedXDR: string }>;
  disconnect(params?: { topic?: string; address?: string }): Promise<void> | void;
}

export interface WalletConnectWalletAdapterConfig {
  /** Adapter name override. Defaults to "walletconnect". */
  name?: string;
  /** WalletConnect v2 URI used for deep-link / QR pairing flows. */
  wcUri?: string;
  /** Optional deep-link target. */
  targetWallet?: "lobstr" | "generic";
  /**
   * WalletConnect client implementation. Injected for testability and to avoid
   * hard-coupling the SDK to a specific WalletConnect runtime.
   */
  client?: WalletConnectClientLike;
  /** Optional connect params forwarded to the client. */
  connectParams?: Record<string, unknown>;
  /** Optional network passphrase attached to connection metadata. */
  networkPassphrase?: string;
  /**
   * Called when a wc URI is available so apps can render a QR code.
   * Defaults to no-op.
   */
  onQrCodePayload?: (payload: { uri: string; qrData: string }) => void;
  /**
   * Called when a mobile deep link is generated.
   * Defaults to attempting navigation via `openMobileWallet`.
   */
  onDeepLink?: (deepLink: string) => void;
}

function toXdr(tx: string | TransactionLike): string {
  return typeof tx === "string" ? tx : tx.toEnvelope().toXDR("base64");
}

/**
 * Wallet adapter for WalletConnect-based Stellar wallets.
 *
 * Connection/signing are delegated to an injected WalletConnect client; the
 * adapter owns session state and exposes the shared {@link WalletAdapter}
 * contract used by apps.
 */
export class WalletConnectWalletAdapter implements WalletAdapter {
  readonly name: string;
  private readonly config: WalletConnectWalletAdapterConfig;
  private session: WalletConnectSession | null = null;

  constructor(config: WalletConnectWalletAdapterConfig = {}) {
    this.name = config.name ?? "walletconnect";
    this.config = config;
  }

  async connect(): Promise<WalletConnection> {
    const client = this.config.client;
    if (!client) {
      throw new SigningError(
        "WalletConnect client not configured. Provide `client` in WalletConnectWalletAdapterConfig.",
        { reason: "walletconnect_client_missing" }
      );
    }

    if (this.config.wcUri) {
      const qrPayload = getQrCodePayload(this.config.wcUri);
      this.config.onQrCodePayload?.(qrPayload);
      const deepLink = generateWalletConnectDeepLink({
        wcUri: this.config.wcUri,
        targetWallet: this.config.targetWallet,
      });
      if (this.config.onDeepLink) {
        this.config.onDeepLink(deepLink);
      } else if (isMobileEnvironment()) {
        openMobileWallet(deepLink);
      }
    }

    const session = await client.connect(this.config.connectParams);
    if (!session?.address) {
      throw new SigningError("WalletConnect connect did not return an address", {
        reason: "walletconnect_connect_invalid_session",
      });
    }
    this.session = session;
    return {
      address: session.address,
      networkPassphrase: session.networkPassphrase ?? this.config.networkPassphrase,
    };
  }

  async signTransaction(tx: string | TransactionLike): Promise<string> {
    const client = this.config.client;
    if (!client) {
      throw new SigningError(
        "WalletConnect client not configured. Provide `client` in WalletConnectWalletAdapterConfig.",
        { reason: "walletconnect_client_missing" }
      );
    }
    if (!this.session?.address) {
      throw new SigningError("WalletConnect wallet is not connected", {
        reason: "walletconnect_not_connected",
      });
    }

    const result = await client.signTransaction({
      xdr: toXdr(tx),
      address: this.session.address,
      networkPassphrase: this.session.networkPassphrase ?? this.config.networkPassphrase,
    });

    if (typeof result === "string") return result;
    if (result && typeof result.signedXDR === "string") return result.signedXDR;
    throw new SigningError("WalletConnect signer returned an invalid signed transaction payload", {
      reason: "walletconnect_invalid_signature_result",
    });
  }

  async disconnect(): Promise<void> {
    const session = this.session;
    this.session = null;
    if (!session) return;

    const client = this.config.client;
    if (!client) return;
    await client.disconnect({ topic: session.topic, address: session.address });
  }

  /** Current connected session, if any. */
  getSession(): WalletConnectSession | null {
    return this.session;
  }
}
