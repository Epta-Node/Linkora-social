import * as SecureStore from "expo-secure-store";
import {
  createConversationId,
  decryptDirectMessage,
  encryptDirectMessage,
  generateDmKeypair,
  type DmKeyPair,
} from "../../../packages/sdk/src/dm/crypto";
import { UnknownRecipientKeyError } from "./dmErrors";

export interface ConversationMessage {
  id: string;
  sender: string;
  recipient: string;
  ciphertext_b64: string;
  message_index: number;
  timestamp: number;
  created_at: string;
}

interface WalletLike {
  address?: string;
  publicKey?: string;
}

type ConversationEntry = ConversationMessage & { content: string };

const conversations = new Map<string, ConversationEntry[]>();
const messageListeners = new Set<(payload: Record<string, unknown>) => void>();

function conversationKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

/**
 * Mock "relay" directory of published public keys, keyed by address. A real
 * relay resolves this server-side; here it's shared in-memory state so two
 * local DmService instances can find each other's key during
 * development/tests. Looking up an address that never published a key
 * throws {@link UnknownRecipientKeyError} instead of falling back to
 * anything — see `getPeerPublicKey` below.
 */
const publishedKeys = new Map<string, Uint8Array>();

function keyStorageKey(address: string): string {
  return `linkora_dm_keypair_${address}`;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });

  if (typeof globalThis.btoa === "function") {
    return globalThis.btoa(binary);
  }

  if (typeof Buffer !== "undefined") {
    return Buffer.from(binary, "binary").toString("base64");
  }

  return binary;
}

function fromBase64(value: string): Uint8Array {
  if (typeof globalThis.atob === "function") {
    const binary = globalThis.atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }

  if (typeof Buffer !== "undefined") {
    return Uint8Array.from(Buffer.from(value, "base64"));
  }

  return Uint8Array.from(value, (char) => char.charCodeAt(0));
}

function encodeKeypair(keypair: DmKeyPair): string {
  return JSON.stringify({
    publicKey: Array.from(keypair.publicKey),
    privateKey: Array.from(keypair.privateKey),
  });
}

function decodeKeypair(raw: string): DmKeyPair | null {
  try {
    const parsed = JSON.parse(raw) as { publicKey?: number[]; privateKey?: number[] };
    if (!parsed.publicKey || !parsed.privateKey) return null;
    return {
      publicKey: Uint8Array.from(parsed.publicKey),
      privateKey: Uint8Array.from(parsed.privateKey),
    };
  } catch {
    return null;
  }
}

function getPeerPublicKey(otherAddress: string): Uint8Array {
  const key = publishedKeys.get(otherAddress);
  if (!key) {
    throw new UnknownRecipientKeyError(otherAddress);
  }
  return key;
}

/**
 * Mobile DM service that behaves like the real authenticated relay flow, but stays
 * local to the device until a real relay implementation is wired up.
 */
export class DmService {
  private userAddress: string;
  private relayUrl: string;
  private keypair: DmKeyPair | null = null;
  private ws: WebSocket | null = null;

  constructor(wallet: WalletLike, relayUrl: string) {
    this.userAddress = wallet?.address || wallet?.publicKey || "";
    this.relayUrl = relayUrl;
  }

  private async loadLocalKeypair(): Promise<DmKeyPair | null> {
    if (!this.userAddress) return null;
    const raw = await SecureStore.getItemAsync(keyStorageKey(this.userAddress));
    if (!raw) return null;
    return decodeKeypair(raw);
  }

  private async persistKeypair(keypair: DmKeyPair): Promise<void> {
    if (!this.userAddress) return;
    await SecureStore.setItemAsync(keyStorageKey(this.userAddress), encodeKeypair(keypair));
    this.keypair = keypair;
  }

  async hasLocalKeys(): Promise<boolean> {
    const keypair = this.keypair ?? (await this.loadLocalKeypair()) ?? null;
    return !!keypair && keypair.publicKey.length === 32 && keypair.privateKey.length === 32;
  }

  async generateAndPublishKeys(): Promise<void> {
    const keypair = generateDmKeypair();
    await this.persistKeypair(keypair);
    publishedKeys.set(this.userAddress, keypair.publicKey);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: "publish_key",
          address: this.userAddress,
          public_key: toBase64(keypair.publicKey),
        })
      );
    }
  }

  /** Whether this device has a verified/published key for `otherAddress` yet. */
  async hasPeerKey(otherAddress: string): Promise<boolean> {
    return publishedKeys.has(otherAddress);
  }

  async getMessages(otherAddress: string): Promise<ConversationEntry[]> {
    const keypair = this.keypair ?? (await this.loadLocalKeypair()) ?? null;
    if (!keypair) return [];

    const thread = conversations.get(conversationKey(this.userAddress, otherAddress)) ?? [];

    return Promise.all(
      thread.map(async (message) => {
        try {
          const peerPublicKey = getPeerPublicKey(otherAddress);
          const content = decryptDirectMessage(
            keypair.privateKey,
            peerPublicKey,
            this.userAddress,
            otherAddress,
            fromBase64(message.ciphertext_b64),
            message.message_index
          );
          return { ...message, content };
        } catch {
          return { ...message, content: "[Failed to decrypt message]" };
        }
      })
    );
  }

  private async persistMessage(key: string, message: ConversationEntry): Promise<void> {
    const thread = conversations.get(key) ?? [];
    thread.push(message);
    conversations.set(key, thread);
  }

  async sendMessage(toAddress: string, content: string, _senderKeypair?: unknown): Promise<void> {
    const keypair = this.keypair ?? (await this.loadLocalKeypair()) ?? null;
    if (!keypair) {
      throw new Error("No DM keys available. Generate keys first.");
    }

    // #1561 — fail closed: no known/verified key for the recipient means no
    // encryption and no send, rather than encrypting to our own key.
    const peerPublicKey = getPeerPublicKey(toAddress);
    const conversationId = createConversationId(this.userAddress, toAddress);
    const messageIndex = Date.now();
    const ciphertext = encryptDirectMessage(
      keypair.privateKey,
      peerPublicKey,
      this.userAddress,
      toAddress,
      content,
      messageIndex
    );

    const key = conversationKey(this.userAddress, toAddress);
    const encodedCiphertext = toBase64(ciphertext);
    const messageRecord: ConversationEntry = {
      id: `${conversationId}-${messageIndex}`,
      sender: this.userAddress,
      recipient: toAddress,
      ciphertext_b64: encodedCiphertext,
      message_index: messageIndex,
      timestamp: Math.floor(Date.now() / 1000),
      created_at: new Date().toISOString(),
      content,
    };
    await this.persistMessage(key, messageRecord);

    const relayEvent = {
      type: "new_message",
      id: `${conversationId}-${messageIndex}`,
      sender: this.userAddress,
      recipient: toAddress,
      ciphertext_b64: encodedCiphertext,
      message_index: messageIndex,
      timestamp: Math.floor(Date.now() / 1000),
    };

    for (const listener of messageListeners) {
      listener(relayEvent);
    }
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(relayEvent));
    }
  }

  connectRealTime(): void {
    if (!this.userAddress || this.ws) return;

    const wsUrl = this.relayUrl.replace(/^http/, "ws") + `/ws?address=${this.userAddress}`;
    this.ws = new WebSocket(wsUrl);

    this.ws.onopen = () => {
      if (this.ws) {
        this.ws.send(JSON.stringify({ type: "subscribe", address: this.userAddress }));
        if (this.keypair)
          this.ws.send(
            JSON.stringify({
              type: "publish_key",
              address: this.userAddress,
              public_key: toBase64(this.keypair.publicKey),
            })
          );
      }
    };

    this.ws.onmessage = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data as string) as Record<string, unknown>;
        if (
          payload.type === "new_message" &&
          payload.recipient === this.userAddress &&
          typeof payload.id === "string"
        ) {
          void this.persistMessage(conversationKey(String(payload.sender), this.userAddress), {
            id: payload.id,
            sender: String(payload.sender),
            recipient: this.userAddress,
            ciphertext_b64: String(payload.ciphertext_b64 ?? ""),
            message_index: Number(payload.message_index ?? Date.now()),
            timestamp: Number(payload.timestamp ?? Math.floor(Date.now() / 1000)),
            created_at: new Date().toISOString(),
          });
        }
        for (const listener of messageListeners) {
          listener(payload);
        }
      } catch {
        // Ignore malformed frames.
      }
    };

    this.ws.onerror = () => {
      this.ws?.close();
    };

    this.ws.onclose = () => {
      this.ws = null;
    };
  }

  onRealTimeEvent(listener: (payload: Record<string, unknown>) => void): () => void {
    messageListeners.add(listener);
    return () => messageListeners.delete(listener);
  }

  sendTypingStatus(toAddress: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: "typing_status",
        sender: this.userAddress,
        recipient: toAddress,
      })
    );
  }
}
