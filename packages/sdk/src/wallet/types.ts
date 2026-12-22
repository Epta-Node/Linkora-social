import type { TransactionLike } from "../types.js";

/**
 * Normalized wallet connection/session details.
 */
export interface WalletConnection {
  /** Public Stellar address (G...). */
  address: string;
  /** Optional network passphrase reported by the wallet. */
  networkPassphrase?: string;
}

/**
 * Common interface for wallet integrations.
 *
 * Apps can depend on this contract instead of binding to a specific wallet SDK.
 */
export interface WalletAdapter {
  /** Stable adapter name used by the registry (e.g. "freighter"). */
  readonly name: string;

  /** Connect to the wallet and return the active account. */
  connect(): Promise<WalletConnection>;

  /**
   * Sign a transaction XDR (or TransactionLike) and return the signed XDR.
   */
  signTransaction(tx: string | TransactionLike): Promise<string>;

  /** Disconnect/clear the current wallet session. */
  disconnect(): Promise<void>;
}

/** Factory used by {@link WalletAdapterRegistry}. */
export type WalletAdapterFactory = () => WalletAdapter;
