import type { PersistedQueueState, QueuePersistence } from "./queue.js";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | undefined {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // ignore
  }
  return undefined;
}

/**
 * Browser/localStorage persistence for TransactionQueue (issue #2028).
 * Stores pending queue entries and drops entries older than `maxAgeMs`.
 */
export class LocalStorageQueuePersistence implements QueuePersistence {
  private readonly key: string;
  private readonly storage: StorageLike | undefined;
  private readonly maxAgeMs: number;

  constructor(options: { key?: string; storage?: StorageLike; maxAgeMs?: number } = {}) {
    this.key = options.key ?? "linkora:tx-queue:v1";
    this.storage = options.storage ?? getDefaultStorage();
    this.maxAgeMs = options.maxAgeMs ?? 24 * 60 * 60 * 1000; // 24h default horizon
  }

  async save(state: PersistedQueueState): Promise<void> {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.key, JSON.stringify(state));
    } catch {
      // quota / unavailable
    }
  }

  async load(): Promise<PersistedQueueState | undefined> {
    if (!this.storage) return undefined;
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as PersistedQueueState;
      if (!parsed || !Array.isArray(parsed.steps)) return undefined;
      const age = Date.now() - Number(parsed.savedAt ?? 0);
      if (!Number.isFinite(age) || age > this.maxAgeMs) {
        this.storage.removeItem(this.key);
        return undefined;
      }
      // Also prune very old individual pending entries if they carry no timestamp beyond snapshot.
      return parsed;
    } catch {
      return undefined;
    }
  }

  async clear(): Promise<void> {
    if (!this.storage) return;
    try {
      this.storage.removeItem(this.key);
    } catch {
      // ignore
    }
  }
}
