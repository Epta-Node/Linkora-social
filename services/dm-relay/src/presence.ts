/**
 * Opt-in presence with privacy defaults (issue #2081).
 *
 * The relay can tell conversation peers when an address comes online or goes
 * offline, but only when that address explicitly opted in. The default is
 * opt-out: a user with no `dm_presence_settings` row never produces a presence
 * frame, and nothing about their availability is shared with anyone.
 *
 * Semantics:
 *
 *  - Liveness is tracked per address as a count of authenticated sockets, so
 *    transitions fire when the *first* socket opens and the *last* one closes,
 *    never per socket.
 *  - The opt-in flag is read at connect time and decides whether the session
 *    emits anything at all. A change applies from the next connection; a user
 *    who opts out mid-session produces no further frames — the offline frame
 *    for that session is suppressed rather than leaked.
 *  - Transitions are pushed only to conversation peers — addresses with whom
 *    the user actually exchanged messages — and only to their open sockets.
 *    They are never buffered or queued, so an offline peer learns nothing
 *    later, exactly like typing indicators.
 *  - State is in-memory only. A relay restart starts from zero: the maps are
 *    empty and no stale online/offline entries survive it.
 */

import { logger } from "./logger";
import { pushToAddress } from "./ws-registry";

/** Persistence the presence tracker needs. Implemented by `Database`. */
export interface PresenceStore {
  /** Whether `address` opted into sharing presence. No row means opted out. */
  getPresenceOptIn(address: string): Promise<boolean>;
  /** Distinct addresses `address` has exchanged direct messages with. */
  getConversationPeers(address: string): Promise<string[]>;
}

export class PresenceTracker {
  /** Authenticated-socket counts per address; this map is the liveness state. */
  private readonly connections = new Map<string, number>();
  /** Addresses whose online transition was emitted this process lifetime. */
  private readonly announcedOnline = new Set<string>();

  constructor(private readonly store: PresenceStore) {}

  /** A socket for `address` completed auth and was bound to its inbox. */
  async connected(address: string): Promise<void> {
    const count = this.connections.get(address) ?? 0;
    this.connections.set(address, count + 1);
    // Peers already saw this address come online; a second socket is not a
    // new transition.
    if (count > 0) return;

    try {
      // Honored at connect time: the flag decides whether this session emits
      // any presence frame at all.
      if (!(await this.store.getPresenceOptIn(address))) return;
      const peers = await this.peers(address);
      this.announcedOnline.add(address);
      await this.announce(address, peers, "online");
    } catch (err) {
      logger.error({ err, address }, "Failed to announce presence online");
    }
  }

  /** A socket for `address` closed. Emits offline when it was the last one. */
  async disconnected(address: string): Promise<void> {
    const count = this.connections.get(address) ?? 0;
    if (count <= 1) this.connections.delete(address);
    else this.connections.set(address, count - 1);
    if (count > 1) return;

    // Only an address that emitted online this session can emit offline, so an
    // opted-out address never produces either frame.
    if (!this.announcedOnline.delete(address)) return;

    try {
      const peers = await this.peers(address);
      await this.announce(address, peers, "offline");
    } catch (err) {
      logger.error({ err, address }, "Failed to announce presence offline");
    }
  }

  /**
   * Drop all in-memory state. Presence is never persisted, so a relay restart
   * begins from zero: no stale online/offline entries survive it.
   */
  reset(): void {
    this.connections.clear();
    this.announcedOnline.clear();
  }

  private async peers(address: string): Promise<string[]> {
    const peers = await this.store.getConversationPeers(address);
    return [...new Set(peers)].filter((peer) => peer !== address);
  }

  private async announce(
    address: string,
    peers: string[],
    status: "online" | "offline"
  ): Promise<void> {
    if (peers.length === 0) return;
    logger.info({ address, status, peerCount: peers.length }, "Presence transition announced");
    await Promise.all(
      peers.map((peer) => pushToAddress(peer, { type: "presence", address, status }))
    );
  }
}
