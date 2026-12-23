import { FreighterSigner } from "../signers/freighter.js";
import type { FreighterSignerConfig } from "../signers/freighter.js";
import type { TransactionLike } from "../types.js";
import type { WalletAdapter, WalletConnection } from "./types.js";

export interface FreighterWalletAdapterConfig extends FreighterSignerConfig {
  /** Adapter name override. Defaults to "freighter". */
  name?: string;
}

/**
 * Wallet adapter backed by the Freighter browser extension.
 *
 * This keeps Freighter-specific logic behind the shared {@link WalletAdapter}
 * interface so apps can switch wallet providers without code changes.
 */
export class FreighterWalletAdapter implements WalletAdapter {
  readonly name: string;
  private signer: FreighterSigner;
  private readonly config: FreighterWalletAdapterConfig;

  constructor(config: FreighterWalletAdapterConfig = {}) {
    this.config = config;
    this.name = config.name ?? "freighter";
    this.signer = new FreighterSigner(config);
  }

  async connect(): Promise<WalletConnection> {
    const address = await this.signer.getPublicKey();
    return { address };
  }

  async signTransaction(tx: string | TransactionLike): Promise<string> {
    return this.signer.signTransaction(tx);
  }

  async disconnect(): Promise<void> {
    // Freighter extension has no programmatic disconnect; reset local session state
    // so a subsequent connect() asks the extension for the active account again.
    this.signer = new FreighterSigner(this.config);
  }
}
