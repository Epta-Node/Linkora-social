import type { AddressInfo } from "net";
import { sha256 } from "@noble/hashes/sha256";
import { Keypair } from "@stellar/stellar-sdk";
import { WebSocket, WebSocketServer } from "ws";
import { AuthService } from "../auth";
import { InflightCounter } from "../inflight-counter";
import { logger } from "../logger";
import { MessageDelivery } from "../message-delivery";
import { resetWsRateLimit } from "../middleware/rateLimit";
import { InMemoryOfflineQueue } from "../offline-queue";
import { PresenceTracker } from "../presence";
import { forwardReceiptToSender, trackPendingMessage } from "../receipts";
import { createWsConnectionHandler } from "../ws-connection";
import { WsMessageLimitSettings } from "../ws-message-limits";

const sign = (keypair: Keypair, challenge: unknown): string =>
  Buffer.from(
    keypair.sign(Buffer.from(sha256(new TextEncoder().encode(String(challenge)))))
  ).toString("hex");

describe("DM relay request tracing (#2084)", () => {
  let infoSpy: jest.SpyInstance;

  beforeEach(async () => {
    await resetWsRateLimit();
    infoSpy = jest.spyOn(logger, "info").mockImplementation(() => undefined);
  });

  afterEach(() => {
    infoSpy.mockRestore();
  });

  it("assigns a trace id at WebSocket auth and carries it through receipts and disconnect", async () => {
    const queue = new InMemoryOfflineQueue(10);
    const inflight = new InflightCounter();
    const delivery = new MessageDelivery(queue, 60_000, inflight, {
      maxAttempts: 2,
      baseBackoffMs: 1,
      maxBackoffMs: 2,
      sleep: async () => undefined,
    });
    const presence = new PresenceTracker({
      getPresenceOptIn: async () => false,
      getConversationPeers: async () => [],
    });

    const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    wss.on(
      "connection",
      createWsConnectionHandler({
        authService: new AuthService(30),
        delivery,
        messageLimits: {
          get current() {
            return { ratePerSec: 20, burst: 50 };
          },
        } as WsMessageLimitSettings,
        inflightCounter: inflight,
        presence,
        maxMessageBytes: 4096,
        authTimeoutMs: 500,
      })
    );
    await new Promise((r) => wss.once("listening", r));
    const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/ws`;

    const alice = Keypair.random();
    const bob = Keypair.random();

    const ws = new WebSocket(`${url}?address=${bob.publicKey()}`, {
      headers: { "x-trace-id": "tr_conn_test_1234" },
    });
    const frames: Array<Record<string, unknown>> = [];
    ws.on("message", (d) => frames.push(JSON.parse(d.toString())));

    await new Promise<void>((resolve) => {
      const check = () => {
        if (frames.some((f) => f.type === "auth_challenge")) resolve();
        else setTimeout(check, 5);
      };
      check();
    });

    const challenge = frames.find((f) => f.type === "auth_challenge")!.challenge;
    ws.send(JSON.stringify({ type: "auth_response", signature: sign(bob, challenge) }));

    await new Promise<void>((resolve) => {
      const check = () => {
        if (frames.some((f) => f.type === "auth_ok")) resolve();
        else setTimeout(check, 5);
      };
      check();
    });

    const authOk = frames.find((f) => f.type === "auth_ok")!;
    expect(authOk.trace_id).toBe("tr_conn_test_1234");

    trackPendingMessage("msg-trace-1", alice.publicKey(), "tr_msg_origin_5678");
    ws.send(JSON.stringify({ type: "delivered", messageId: "msg-trace-1" }));
    await new Promise((r) => setTimeout(r, 30));

    ws.close();
    await new Promise((r) => setTimeout(r, 30));

    const connectLog = infoSpy.mock.calls.find(([, msg]) => msg === "WebSocket client connected");
    expect(connectLog?.[0]).toMatchObject({ traceId: "tr_conn_test_1234", address: bob.publicKey() });

    const receiptLog = infoSpy.mock.calls.find(([, msg]) => msg === "Forwarding receipt to sender");
    expect(receiptLog?.[0]).toMatchObject({
      traceId: "tr_conn_test_1234",
      originalTraceId: "tr_msg_origin_5678",
      messageId: "msg-trace-1",
    });

    const disconnectLog = infoSpy.mock.calls.find(
      ([, msg]) => msg === "WebSocket client disconnected"
    );
    expect(disconnectLog?.[0]).toMatchObject({ traceId: "tr_conn_test_1234" });

    await new Promise((r) => wss.close(r));
  });

  it("threads traceId through offline queue buffering and delivery flush", async () => {
    const queue = new InMemoryOfflineQueue(10);
    const delivery = new MessageDelivery(queue, 60_000, undefined, {
      maxAttempts: 2,
      baseBackoffMs: 1,
      maxBackoffMs: 2,
      sleep: async () => undefined,
    });
    const recipient = Keypair.random().publicKey();

    await delivery.deliver({
      id: "msg-offline-trace",
      conversationId: "conv-trace",
      sender: Keypair.random().publicKey(),
      recipient,
      ciphertextB64: "AA==",
      messageIndex: 0,
      timestamp: 1,
      traceId: "tr_delivery_9999",
    });

    const bufferedLog = infoSpy.mock.calls.find(
      ([, msg]) => msg === "Message buffered in offline queue"
    );
    expect(bufferedLog?.[0]).toMatchObject({
      traceId: "tr_delivery_9999",
      messageId: "msg-offline-trace",
    });

    const entries = await queue.take(recipient, 10);
    expect(entries[0]?.message.traceId).toBe("tr_delivery_9999");

    trackPendingMessage("msg-offline-trace", Keypair.random().publicKey(), "tr_delivery_9999");
    forwardReceiptToSender("msg-offline-trace", "read", { readAt: 123 });
    const receiptForward = infoSpy.mock.calls.find(
      ([, msg]) => msg === "Forwarding receipt to sender"
    );
    expect(receiptForward?.[0]).toMatchObject({
      traceId: "tr_delivery_9999",
      messageId: "msg-offline-trace",
      type: "read",
    });
  });
});
