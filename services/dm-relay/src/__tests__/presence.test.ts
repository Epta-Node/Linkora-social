/**
 * Opt-in presence with privacy defaults (issue #2081).
 *
 * Covers:
 *  - an opted-out address never emits any presence frame, on connect or on
 *    disconnect, even when peers exist
 *  - an opted-in address emits one online transition to its conversation
 *    peers only, once per address (not per socket), and an offline transition
 *    when its last socket closes
 *  - transitions go to the deduplicated peer list, never to the address
 *    itself or to strangers, and are pushed only to open sockets (never
 *    buffered), because pushToAddress is the sole delivery path
 *  - reset() clears all state, so a relay restart starts from zero and no
 *    stale online entry can produce a later offline frame
 *
 * The WebSocket registry is mocked: the tracker's contract with it is exactly
 * pushToAddress, which delivers to open sockets and drops offline peers —
 * presence is never queued for later, like typing indicators.
 */

jest.mock("../ws-registry", () => ({
  pushToAddress: jest.fn().mockResolvedValue(1),
  isOnline: jest.fn().mockReturnValue(true),
}));

import { pushToAddress } from "../ws-registry";
import { PresenceTracker, type PresenceStore } from "../presence";

const mockedPush = pushToAddress as jest.Mock;

const USER = "USERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const PEER_A = "PEERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1";
const PEER_B = "PEERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA2";
const STRANGER = "STRANGERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

function fakeStore(opts: { optIn?: string[]; peers?: Record<string, string[]> }): PresenceStore {
  const optIn = new Set(opts.optIn ?? []);
  const peers = new Map(Object.entries(opts.peers ?? {}));
  return {
    getPresenceOptIn: async (address) => optIn.has(address),
    getConversationPeers: async (address) => peers.get(address) ?? [],
  };
}

/** Pushed frames grouped by the address they were sent to. */
function sentFrames(): Map<string, object[]> {
  const byAddress = new Map<string, object[]>();
  for (const [address, payload] of mockedPush.mock.calls as [string, object][]) {
    byAddress.set(address, [...(byAddress.get(address) ?? []), payload]);
  }
  return byAddress;
}

beforeEach(() => {
  mockedPush.mockReset().mockResolvedValue(1);
});

describe("PresenceTracker (#2081)", () => {
  it("never emits presence for an opted-out address, on connect or disconnect", async () => {
    const tracker = new PresenceTracker(fakeStore({ peers: { [USER]: [PEER_A, PEER_B] } }));

    await tracker.connected(USER);
    await tracker.connected(USER);
    await tracker.disconnected(USER);
    await tracker.disconnected(USER);

    expect(mockedPush).not.toHaveBeenCalled();
  });

  it("emits one online transition per address, to conversation peers only", async () => {
    const tracker = new PresenceTracker(
      fakeStore({ optIn: [USER], peers: { [USER]: [PEER_A, PEER_B] } })
    );

    await tracker.connected(USER);

    const frames = sentFrames();
    expect([...frames.keys()].sort()).toEqual([PEER_A, PEER_B].sort());
    expect(frames.get(PEER_A)).toEqual([{ type: "presence", address: USER, status: "online" }]);
    expect(frames.get(PEER_B)).toEqual([{ type: "presence", address: USER, status: "online" }]);
    expect(frames.get(USER)).toBeUndefined();
    expect(frames.get(STRANGER)).toBeUndefined();

    // A second socket for the same address is not a second transition.
    await tracker.connected(USER);
    expect(mockedPush).toHaveBeenCalledTimes(2);
  });

  it("emits offline only when the address's last socket closes", async () => {
    const tracker = new PresenceTracker(fakeStore({ optIn: [USER], peers: { [USER]: [PEER_A] } }));

    await tracker.connected(USER);
    await tracker.connected(USER);
    await tracker.disconnected(USER);
    expect(mockedPush).toHaveBeenCalledTimes(1); // online only so far

    await tracker.disconnected(USER);
    const frames = sentFrames();
    expect(frames.get(PEER_A)).toEqual([
      { type: "presence", address: USER, status: "online" },
      { type: "presence", address: USER, status: "offline" },
    ]);
  });

  it("deduplicates the peer list and never includes the address itself", async () => {
    const tracker = new PresenceTracker(
      fakeStore({ optIn: [USER], peers: { [USER]: [PEER_A, PEER_A, USER] } })
    );

    await tracker.connected(USER);

    const frames = sentFrames();
    expect([...frames.keys()]).toEqual([PEER_A]);
    expect(frames.get(USER)).toBeUndefined();
  });

  it("suppresses the offline frame after reset, so restart leaves no stale state", async () => {
    const tracker = new PresenceTracker(fakeStore({ optIn: [USER], peers: { [USER]: [PEER_A] } }));

    await tracker.connected(USER);
    // A relay restart: in-memory state is gone, nothing persisted remains.
    tracker.reset();
    mockedPush.mockClear();

    await tracker.disconnected(USER);

    expect(mockedPush).not.toHaveBeenCalled();
  });

  it("survives a store failure without throwing", async () => {
    const store: PresenceStore = {
      getPresenceOptIn: async () => {
        throw new Error("db down");
      },
      getConversationPeers: async () => [],
    };
    const tracker = new PresenceTracker(store);

    await expect(tracker.connected(USER)).resolves.toBeUndefined();
    await expect(tracker.disconnected(USER)).resolves.toBeUndefined();
    expect(mockedPush).not.toHaveBeenCalled();
  });
});
