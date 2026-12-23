/**
 * Real-time behaviour over real sockets: signed challenge (#2077), throttling
 * (#2078), offline delivery (#2079) and typing indicators (#2080).
 */

import type { AddressInfo } from "net";
import { sha256 } from "@noble/hashes/sha256";
import { Keypair } from "@stellar/stellar-sdk";
import { WebSocket, WebSocketServer } from "ws";
import { AuthService } from "../auth";
import { InflightCounter } from "../inflight-counter";
import { MessageDelivery } from "../message-delivery";
import { resetWsRateLimit, WS_ADDRESS_BURST } from "../middleware/rateLimit";
import { InMemoryOfflineQueue, type OfflineQueue } from "../offline-queue";
import { PresenceTracker, type PresenceStore } from "../presence";
import { createConversationId } from "../utils";
import { isOnline } from "../ws-registry";
import { createWsConnectionHandler } from "../ws-connection";
import { WsMessageLimitSettings, type WsMessageLimits } from "../ws-message-limits";

type Frame = Record<string, unknown>;

const AUTH_TIMEOUT_MS = 250;
const CAP = 3;

/** A test client that records frames and lets tests wait for them. */
class Client {
  readonly frames: Frame[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;

  constructor(readonly ws: WebSocket) {
    ws.on("message", (data) => this.frames.push(JSON.parse(data.toString())));
    ws.on("error", () => undefined);
    this.closed = new Promise((resolve) =>
      ws.on("close", (code, reason) => resolve({ code, reason: reason.toString() }))
    );
  }

  ofType(type: string): Frame[] {
    return this.frames.filter((f) => f.type === type);
  }

  async waitFor(type: string, count = 1): Promise<Frame> {
    await until(() => this.ofType(type).length >= count, `${count} "${type}" frame(s)`);
    return this.ofType(type)[count - 1];
  }

  send(frame: Frame): void {
    this.ws.send(JSON.stringify(frame));
  }
}

async function until(condition: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

const sign = (keypair: Keypair, challenge: unknown): string =>
  Buffer.from(
    keypair.sign(Buffer.from(sha256(new TextEncoder().encode(String(challenge)))))
  ).toString("hex");

describe("WebSocket connection", () => {
  let wss: WebSocketServer;
  let url: string;
  let limits: WsMessageLimits;
  let queue: OfflineQueue;
  let delivery: MessageDelivery;
  let presenceOptIn: Set<string>;
  let presencePeers: Map<string, string[]>;
  let alice: Keypair;
  let bob: Keypair;

  beforeEach(async () => {
    await resetWsRateLimit();
    alice = Keypair.random();
    bob = Keypair.random();
    limits = { ratePerSec: 20, burst: 100 };
    queue = new InMemoryOfflineQueue(CAP);
    const inflightCounter = new InflightCounter();
    delivery = new MessageDelivery(queue, undefined, inflightCounter);
    // Presence test state: opted out by default, peers supplied per test.
    presenceOptIn = new Set<string>();
    presencePeers = new Map<string, string[]>();
    const presenceStore: PresenceStore = {
      getPresenceOptIn: async (address) => presenceOptIn.has(address),
      getConversationPeers: async (address) => presencePeers.get(address) ?? [],
    };
    const presence = new PresenceTracker(presenceStore);

    wss = new WebSocketServer({ port: 0, host: "127.0.0.1", maxPayload: 4096 });
    wss.on(
      "connection",
      createWsConnectionHandler({
        authService: new AuthService(30),
        delivery,
        messageLimits: {
          get current() {
            return limits;
          },
        } as WsMessageLimitSettings,
        inflightCounter,
        presence,
        maxMessageBytes: 4096,
        authTimeoutMs: AUTH_TIMEOUT_MS,
      })
    );
    await new Promise((r) => wss.once("listening", r));
    url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/ws`;
  });

  afterEach(async () => {
    for (const socket of wss.clients) socket.terminate();
    await new Promise((r) => wss.close(r));
  });

  const open = (keypair: Keypair): Client =>
    new Client(new WebSocket(`${url}?address=${keypair.publicKey()}`));

  async function connect(keypair: Keypair): Promise<Client> {
    const client = open(keypair);
    const { challenge } = await client.waitFor("auth_challenge");
    client.send({ type: "auth_response", signature: sign(keypair, challenge) });
    await client.waitFor("auth_ok");
    return client;
  }

  async function disconnect(client: Client, keypair: Keypair): Promise<void> {
    client.ws.close();
    await until(() => !isOnline(keypair.publicKey()), "server-side disconnect");
  }

  let nextIndex = 0;
  const message = (id: string, ttlSeconds?: number) => ({
    id,
    conversationId: createConversationId(alice.publicKey(), bob.publicKey()),
    sender: alice.publicKey(),
    recipient: bob.publicKey(),
    ciphertextB64: "AA==",
    messageIndex: nextIndex++,
    timestamp: 1,
    ttlSeconds,
  });
  const ids = (client: Client) => client.ofType("new_message").map((f) => f.id);

  describe("signed challenge (#2077)", () => {
    it("binds the inbox once the nonce is signed", async () => {
      const client = await connect(bob);
      await delivery.deliver(message("m1"));
      expect(await client.waitFor("new_message")).toMatchObject({ id: "m1" });
    });

    it("does not bind the inbox before the challenge is answered", async () => {
      const client = open(bob);
      await client.waitFor("auth_challenge");
      expect(isOnline(bob.publicKey())).toBe(false);
      await delivery.deliver(message("m1"));
      expect(ids(client)).toEqual([]);
    });

    it("closes when another key signs the challenge", async () => {
      const client = open(bob);
      const { challenge } = await client.waitFor("auth_challenge");
      client.send({ type: "auth_response", signature: sign(alice, challenge) });
      expect(await client.closed).toEqual({ code: 1008, reason: "Authentication failed" });
      expect(isOnline(bob.publicKey())).toBe(false);
    });

    it.each(["not json", "null", '{"type":"typing_start"}', '{"type":"auth_response"}'])(
      "closes on a first frame that is not a valid answer: %s",
      async (frame) => {
        const client = open(bob);
        await client.waitFor("auth_challenge");
        client.ws.send(frame);
        expect(await client.closed).toMatchObject({ code: 1008 });
      }
    );

    it("closes when the challenge times out", async () => {
      const client = open(bob);
      expect(await client.closed).toEqual({ code: 1008, reason: "Authentication timeout" });
    });

    it("rejects a signature captured from another connection", async () => {
      const first = open(bob);
      const { challenge } = await first.waitFor("auth_challenge");
      const signature = sign(bob, challenge);
      first.send({ type: "auth_response", signature });
      await first.waitFor("auth_ok");

      const replay = open(bob);
      expect((await replay.waitFor("auth_challenge")).challenge).not.toBe(challenge);
      replay.send({ type: "auth_response", signature });
      expect(await replay.closed).toMatchObject({ reason: "Authentication failed" });
    });

    it("spends the nonce on a failed attempt", async () => {
      const client = open(bob);
      const { challenge } = await client.waitFor("auth_challenge");
      client.send({ type: "auth_response", signature: "00" });
      client.send({ type: "auth_response", signature: sign(bob, challenge) });
      expect(await client.closed).toMatchObject({ reason: "Authentication failed" });
      expect(client.ofType("auth_ok")).toEqual([]);
    });

    it("no longer accepts the timestamp signature in the URL", async () => {
      const ts = Math.floor(Date.now() / 1000);
      const signature = AuthService.createAddressOwnershipSignature(bob, bob.publicKey(), ts);
      const client = new Client(
        new WebSocket(`${url}?address=${bob.publicKey()}&timestamp=${ts}&signature=${signature}`)
      );
      expect(await client.closed).toMatchObject({ reason: "Authentication timeout" });
    });

    it("rejects a missing or malformed address", async () => {
      expect(await new Client(new WebSocket(url)).closed).toMatchObject({ code: 1008 });
      expect(await new Client(new WebSocket(`${url}?address=nope`)).closed).toEqual({
        code: 1008,
        reason: "Invalid address",
      });
    });

    it("does not let failed attempts use up the owner's reconnect budget", async () => {
      for (let i = 0; i < WS_ADDRESS_BURST + 1; i++) {
        const attacker = open(bob);
        await attacker.waitFor("auth_challenge");
        attacker.send({ type: "auth_response", signature: "00" });
        await attacker.closed;
      }
      await expect(connect(bob)).resolves.toBeInstanceOf(Client);
    });

    it("survives an oversized frame from an unauthenticated client", async () => {
      const client = open(alice);
      await client.waitFor("auth_challenge");
      client.ws.send("x".repeat(5000));
      expect(await client.closed).toMatchObject({ code: 1009 });
      await expect(connect(bob)).resolves.toBeInstanceOf(Client);
    });
  });

  describe("per-connection rate limit (#2078)", () => {
    const receipt = { type: "delivered", messageId: "unknown" };

    it("sends one throttle frame when a client is too fast, and stays open", async () => {
      limits = { ratePerSec: 1, burst: 3 };
      const client = await connect(alice);
      for (let i = 0; i < 10; i++) client.send(receipt);

      expect(await client.waitFor("throttled")).toMatchObject({
        limit: { rate_per_sec: 1, burst: 3 },
        retry_after_ms: expect.any(Number),
      });
      await settle();
      expect(client.ofType("throttled")).toHaveLength(1);
      expect(client.ws.readyState).toBe(WebSocket.OPEN);
    });

    it("drops excess frames, then recovers after the window", async () => {
      limits = { ratePerSec: 5, burst: 1 };
      const sender = await connect(alice);
      const peer = await connect(bob);
      const typing = { type: "typing_start", recipient: bob.publicKey() };

      sender.send(receipt);
      sender.send(typing);
      const { retry_after_ms: wait } = await sender.waitFor("throttled");
      await settle();
      expect(peer.ofType("typing_start")).toEqual([]);

      await settle(Number(wait));
      sender.send(typing);
      await peer.waitFor("typing_start");
    });

    it("limits each connection separately", async () => {
      limits = { ratePerSec: 1, burst: 1 };
      const [noisy, quiet] = [await connect(alice), await connect(alice)];
      for (let i = 0; i < 5; i++) noisy.send(receipt);
      await noisy.waitFor("throttled");
      quiet.send(receipt);
      await settle();
      expect(quiet.ofType("throttled")).toEqual([]);
    });

    it("applies new limits to a connection that is already open", async () => {
      const client = await connect(alice);
      client.send(receipt);
      await settle();
      expect(client.ofType("throttled")).toEqual([]);

      limits = { ratePerSec: 1, burst: 1 };
      for (let i = 0; i < 3; i++) client.send(receipt);
      await client.waitFor("throttled");
    });
  });

  describe("offline queue (#2079)", () => {
    it("delivers buffered messages in order on reconnect, once", async () => {
      await disconnect(await connect(bob), bob);
      for (const id of ["1", "2", "3"]) await delivery.deliver(message(id));

      const client = await connect(bob);
      await client.waitFor("new_message", 3);
      expect(ids(client)).toEqual(["1", "2", "3"]);

      await disconnect(client, bob);
      const again = await connect(bob);
      await settle();
      expect(ids(again)).toEqual([]);
    });

    it("keeps new messages behind buffered ones while flushing", async () => {
      // A slow store widens the window in which a live message could overtake.
      const take = queue.take.bind(queue);
      queue.take = async (...args) => {
        await settle(50);
        return take(...args);
      };
      await delivery.deliver(message("1"));
      await delivery.deliver(message("2"));

      const client = await connect(bob);
      await delivery.deliver(message("3"));
      await client.waitFor("new_message", 3);
      expect(ids(client)).toEqual(["1", "2", "3"]);
    });

    it("drops the oldest beyond the cap and tells the sender", async () => {
      const sender = await connect(alice);
      for (const id of ["1", "2", "3", "4"]) await delivery.deliver(message(id));

      expect(await sender.waitFor("message_dropped")).toEqual({
        type: "message_dropped",
        messageId: "1",
        recipient: bob.publicKey(),
        conversation_id: createConversationId(alice.publicKey(), bob.publicKey()),
        reason: "offline_queue_full",
      });
      const client = await connect(bob);
      await client.waitFor("new_message", 3);
      expect(ids(client)).toEqual(["2", "3", "4"]);
    });

    it("does not deliver a buffered message after its TTL", async () => {
      await delivery.deliver(message("never", 0));
      await delivery.deliver(message("short", 0.05));
      await delivery.deliver(message("long", 60));
      await settle(80);

      const client = await connect(bob);
      await client.waitFor("new_message");
      await settle();
      expect(ids(client)).toEqual(["long"]);
    });

    it("routes a receipt for a buffered message back to the sender", async () => {
      await delivery.deliver(message("m1"));
      const sender = await connect(alice);
      const client = await connect(bob);
      await client.waitFor("new_message");
      client.send({ type: "delivered", messageId: "m1" });
      expect(await sender.waitFor("delivered")).toMatchObject({ messageId: "m1" });
    });

    it("still delivers live messages when the store is down, then flushes later", async () => {
      await delivery.deliver(message("buffered"));
      const take = queue.take.bind(queue);
      queue.take = () => Promise.reject(new Error("redis down"));

      const client = await connect(bob);
      await delivery.deliver(message("live"));
      await client.waitFor("new_message");
      expect(ids(client)).toEqual(["live"]);

      queue.take = take;
      await delivery.deliver(message("next"));
      await client.waitFor("new_message", 3);
      expect(ids(client)).toEqual(["live", "buffered", "next"]);
    });
  });

  describe("typing indicators (#2080)", () => {
    const start = (to: Keypair) => ({ type: "typing_start", recipient: to.publicKey() });
    const stop = (to: Keypair) => ({ type: "typing_stop", recipient: to.publicKey() });

    it("forwards start and stop to the online peer within a second", async () => {
      const sender = await connect(alice);
      const peer = await connect(bob);

      const sentAt = Date.now();
      sender.send(start(bob));
      expect(await peer.waitFor("typing_start")).toEqual({
        type: "typing_start",
        sender: alice.publicKey(),
      });
      expect(Date.now() - sentAt).toBeLessThan(1000);

      sender.send(stop(bob));
      expect(await peer.waitFor("typing_stop")).toMatchObject({ sender: alice.publicKey() });
      // State was cleared, so a new start goes through without a wait.
      sender.send(start(bob));
      await peer.waitFor("typing_start", 2);
    });

    it("sends indicators to nobody but the peer", async () => {
      const carol = Keypair.random();
      const [sender, peer, other] = [
        await connect(alice),
        await connect(bob),
        await connect(carol),
      ];
      sender.send(start(bob));
      await peer.waitFor("typing_start");
      await settle();
      expect(other.ofType("typing_start")).toEqual([]);
      expect(sender.ofType("typing_start")).toEqual([]);
    });

    it("stops the first conversation when typing moves to another", async () => {
      const carol = Keypair.random();
      const [sender, first, second] = [
        await connect(alice),
        await connect(bob),
        await connect(carol),
      ];
      sender.send(start(bob));
      await first.waitFor("typing_start");
      sender.send(start(carol));
      await second.waitFor("typing_start");
      await first.waitFor("typing_stop");
    });

    it("clears the indicator when the typist disconnects", async () => {
      const sender = await connect(alice);
      const peer = await connect(bob);
      sender.send(start(bob));
      await peer.waitFor("typing_start");
      sender.ws.terminate();
      await peer.waitFor("typing_stop");
    });

    it("delivers nothing on reconnect to a peer who was offline", async () => {
      const sender = await connect(alice);
      sender.send(start(bob));
      sender.send(stop(bob));
      sender.send(start(bob));
      await settle();

      const peer = await connect(bob);
      await settle();
      expect(peer.frames.map((f) => f.type)).toEqual(["auth_challenge", "auth_ok"]);
    });

    it("ignores spoofed, self-addressed and malformed frames", async () => {
      const sender = await connect(alice);
      const peer = await connect(bob);
      sender.send({ ...start(bob), sender: Keypair.random().publicKey() });
      sender.send(start(alice));
      sender.send({ type: "typing_start", recipient: "nope" });
      sender.send(stop(bob));
      await settle();
      expect(peer.frames.map((f) => f.type)).toEqual(["auth_challenge", "auth_ok"]);
      expect(sender.ofType("typing_start")).toEqual([]);
    });
  });

  describe("opt-in presence (#2081)", () => {
    it("emits no presence frames while the address has not opted in", async () => {
      presencePeers.set(alice.publicKey(), [bob.publicKey()]);

      const peer = await connect(bob);
      const sender = await connect(alice);
      await settle(200);

      expect(sender.ofType("presence")).toEqual([]);
      expect(peer.ofType("presence")).toEqual([]);

      await disconnect(sender, alice);
      await settle(200);
      expect(peer.ofType("presence")).toEqual([]);
    });

    it("emits online and offline transitions to the opted-in user's peers only", async () => {
      presenceOptIn.add(alice.publicKey());
      presencePeers.set(alice.publicKey(), [bob.publicKey()]);

      const peer = await connect(bob);
      const stranger = Keypair.random();
      const strangerClient = await connect(stranger);
      const sender = await connect(alice);

      const online = await peer.waitFor("presence");
      expect(online).toMatchObject({ address: alice.publicKey(), status: "online" });

      await disconnect(sender, alice);
      const offline = await peer.waitFor("presence", 2);
      expect(offline).toMatchObject({ address: alice.publicKey(), status: "offline" });

      await settle();
      expect(strangerClient.ofType("presence")).toEqual([]);
    });
  });
});
