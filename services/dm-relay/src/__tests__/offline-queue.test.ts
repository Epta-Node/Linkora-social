/**
 * Offline queue contract (#2079), run against both implementations.
 *
 * The Redis half needs a real server because its logic lives in Lua scripts:
 *   TEST_REDIS_URL=redis://localhost:6379 pnpm test
 * It is skipped when TEST_REDIS_URL is unset.
 */

import Redis from "ioredis";
import { randomUUID } from "crypto";
import {
  InMemoryOfflineQueue,
  RedisOfflineQueue,
  type OfflineQueue,
  type QueuedMessage,
} from "../offline-queue";

const CAP = 3;
const HOUR = 60 * 60 * 1000;
const redisUrl = process.env.TEST_REDIS_URL;

function contract(createQueue: () => OfflineQueue): void {
  let queue: OfflineQueue;
  let recipient: string;

  beforeEach(() => {
    queue = createQueue();
    recipient = `R-${randomUUID()}`;
  });

  const message = (id: string, over: Partial<QueuedMessage> = {}): QueuedMessage => ({
    id,
    conversationId: "conv-a",
    sender: "SENDER",
    recipient,
    ciphertextB64: "AA==",
    messageIndex: 0,
    timestamp: 1,
    expiresAt: Date.now() + HOUR,
    ...over,
  });
  const takeIds = async (limit = 100): Promise<string[]> =>
    (await queue.take(recipient, limit)).map((e) => e.message.id);

  it("returns messages oldest first across conversations, once", async () => {
    await queue.enqueue(message("1"));
    await queue.enqueue(message("2", { conversationId: "conv-b" }));
    await queue.enqueue(message("3"));

    expect(await takeIds()).toEqual(["1", "2", "3"]);
    expect(await takeIds()).toEqual([]);
  });

  it("evicts the oldest message beyond the cap and reports it", async () => {
    for (const id of ["1", "2", "3"]) expect(await queue.enqueue(message(id))).toEqual([]);

    expect(await queue.enqueue(message("4"))).toEqual(["1"]);
    expect(await takeIds()).toEqual(["2", "3", "4"]);
  });

  it("applies the cap to each conversation separately", async () => {
    for (const id of ["a1", "a2", "a3"]) await queue.enqueue(message(id));

    expect(await queue.enqueue(message("b1", { conversationId: "conv-b" }))).toEqual([]);
    expect(await takeIds()).toEqual(["a1", "a2", "a3", "b1"]);
  });

  it("does not return expired messages or count them toward the cap", async () => {
    await queue.enqueue(message("short", { expiresAt: Date.now() + 40 }));
    await queue.enqueue(message("1"));
    await queue.enqueue(message("2"));
    await new Promise((r) => setTimeout(r, 80));

    expect(await queue.enqueue(message("3"))).toEqual([]);
    expect(await takeIds()).toEqual(["1", "2", "3"]);
  });

  it("skips past a batch that has fully expired", async () => {
    await queue.enqueue(message("x", { expiresAt: Date.now() + 40 }));
    await queue.enqueue(message("y"));
    await new Promise((r) => setTimeout(r, 80));

    expect(await takeIds(1)).toEqual(["y"]);
  });

  it("puts undelivered messages back ahead of newer ones", async () => {
    await queue.enqueue(message("1"));
    await queue.enqueue(message("2"));
    const taken = await queue.take(recipient, 100);
    await queue.enqueue(message("3"));

    await queue.requeue(recipient, taken.slice(1));
    expect(await takeIds()).toEqual(["2", "3"]);
  });
}

describe("InMemoryOfflineQueue", () => {
  contract(() => new InMemoryOfflineQueue(CAP));
});

(redisUrl ? describe : describe.skip)("RedisOfflineQueue", () => {
  let client: Redis;

  beforeAll(() => {
    client = new Redis(redisUrl!);
  });
  afterAll(async () => {
    await client.quit();
  });

  contract(() => new RedisOfflineQueue(client, CAP, HOUR));

  it("lets Redis expire the ciphertext itself when the TTL passes", async () => {
    const recipient = `R-${randomUUID()}`;
    await new RedisOfflineQueue(client, CAP, HOUR).enqueue({
      id: "secret",
      conversationId: "conv",
      sender: "S",
      recipient,
      ciphertextB64: "AA==",
      messageIndex: 0,
      timestamp: 1,
      expiresAt: Date.now() + 40,
    });
    const key = `dmq:{${recipient}}:m:conv:secret`;
    expect(await client.exists(key)).toBe(1);

    await new Promise((r) => setTimeout(r, 80));
    expect(await client.exists(key)).toBe(0);
  });

  it("leaves nothing but the counter behind once drained", async () => {
    const recipient = `R-${randomUUID()}`;
    const queue = new RedisOfflineQueue(client, CAP, HOUR);
    for (const id of ["1", "2", "3", "4"]) {
      await queue.enqueue({
        id,
        conversationId: "conv",
        sender: "S",
        recipient,
        ciphertextB64: "AA==",
        messageIndex: 0,
        timestamp: 1,
        expiresAt: Date.now() + HOUR,
      });
    }
    await queue.take(recipient, 100);
    expect(await client.keys(`dmq:{${recipient}}:*`)).toEqual([`dmq:{${recipient}}:seq`]);
  });
});
