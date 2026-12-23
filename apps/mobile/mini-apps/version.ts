/**
 * Mini app bridge versioning (#2098).
 *
 * Policy, version history and the deprecation process are documented in
 * docs/mini-apps/BRIDGE_VERSIONING.md. Update both together.
 */

/** Version of the bridge contract this host implements (semantic versioning). */
export const BRIDGE_VERSION = "1.0.0";

export interface BridgeDeprecation {
  method: string;
  /** Bridge version that deprecated the method. */
  since: string;
  /** Major version that will remove it. */
  removeIn: string;
  /** Method to use instead, when there is one. */
  replacement?: string;
}

/** Methods that still work but are scheduled for removal. */
export const DEPRECATED_BRIDGE_METHODS: readonly BridgeDeprecation[] = [];

export interface BridgeVersionInfo {
  version: string;
  /** Methods this host can serve. Each call still needs its declared permission. */
  methods: string[];
  deprecated: BridgeDeprecation[];
}

/** Reports the bridge version. Callable without a permission or user approval. */
export const GET_VERSION_METHOD = "bridge.getVersion";

export function describeBridge(methods: string[]): BridgeVersionInfo {
  return {
    version: BRIDGE_VERSION,
    methods: [GET_VERSION_METHOD, ...methods].sort(),
    deprecated: [...DEPRECATED_BRIDGE_METHODS],
  };
}
