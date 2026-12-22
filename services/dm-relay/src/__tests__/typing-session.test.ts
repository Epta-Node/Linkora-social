import { EventEmitter } from "events";
import { WebSocket } from "ws";
import { TypingRateLimitMap } from "../typing-rate-limit";
import { TYPING_EXPIRY_MS, TypingSession } from "../typing-session";
import { addClient, removeClient } from "../ws-registry";

class MockSocket extends EventEmitter {
  readyState = WebSocket.OPEN;
  types: string[] = [];
  send = (data: string, cb: () => void) => {
    this.types.push(JSON.parse(data).type);
    cb();
  };
}

describe("TypingSession", () => {
  const THROTTLE_MS = 3000;
  let peer: MockSocket;
  let session: TypingSession;

  beforeEach(() => {
    jest.useFakeTimers();
    peer = new MockSocket();
    addClient("PEER", peer as unknown as WebSocket);
    session = new TypingSession("ME", new TypingRateLimitMap(THROTTLE_MS, 100), THROTTLE_MS);
  });
  afterEach(() => {
    removeClient("PEER", peer as unknown as WebSocket);
    jest.useRealTimers();
  });

  it("stops by itself when the typist goes quiet", async () => {
    await session.start("PEER");
    await jest.advanceTimersByTimeAsync(TYPING_EXPIRY_MS);
    expect(peer.types).toEqual(["typing_start", "typing_stop"]);
  });

  it("stays on while starts keep coming, forwarding at most one per window", async () => {
    await session.start("PEER");
    for (let i = 0; i < 10; i++) {
      await jest.advanceTimersByTimeAsync(1000);
      await session.start("PEER");
    }
    expect(peer.types).not.toContain("typing_stop");
    expect(peer.types.length).toBeLessThanOrEqual(1 + 10_000 / THROTTLE_MS);
  });

  it("does not forward a stop that has no start", async () => {
    await session.stop("PEER");
    expect(peer.types).toEqual([]);
  });
});
