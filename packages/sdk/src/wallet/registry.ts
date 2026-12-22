import type { WalletAdapter, WalletAdapterFactory } from "./types.js";

/**
 * Registry that resolves wallet adapters by name.
 *
 * Apps can register built-in or custom adapters once, then switch providers by
 * name without changing connection/sign/disconnect call sites.
 */
export class WalletAdapterRegistry {
  private readonly factories = new Map<string, WalletAdapterFactory>();

  /** Register (or replace) an adapter factory under a name. */
  register(name: string, factory: WalletAdapterFactory): this {
    const key = normalizeName(name);
    this.factories.set(key, factory);
    return this;
  }

  /** Register an already-created adapter instance. */
  registerAdapter(adapter: WalletAdapter): this {
    return this.register(adapter.name, () => adapter);
  }

  /** Whether an adapter name is registered. */
  has(name: string): boolean {
    return this.factories.has(normalizeName(name));
  }

  /** Resolve a new adapter instance by name. */
  get(name: string): WalletAdapter {
    const key = normalizeName(name);
    const factory = this.factories.get(key);
    if (!factory) {
      const available = this.list().join(", ") || "(none)";
      throw new Error(`Unknown wallet adapter "${name}". Available adapters: ${available}`);
    }
    const adapter = factory();
    if (normalizeName(adapter.name) !== key) {
      // Keep registry key authoritative, but do not mutate adapter instances.
      // The name mismatch is harmless for resolution; callers still receive the adapter.
    }
    return adapter;
  }

  /** List registered adapter names. */
  list(): string[] {
    return Array.from(this.factories.keys()).sort();
  }

  /** Remove a registered adapter. Returns true when an entry existed. */
  unregister(name: string): boolean {
    return this.factories.delete(normalizeName(name));
  }

  /** Remove all registered adapters. */
  clear(): void {
    this.factories.clear();
  }
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

export function createDefaultWalletAdapterRegistry(): WalletAdapterRegistry {
  return new WalletAdapterRegistry();
}
