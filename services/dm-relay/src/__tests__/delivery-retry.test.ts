/**
 * Delivery retry with backoff (issue #2083).
 *
 * Covers:
 *  - retry settings: defaults, environment overrides, and startup validation
 *    (invalid values throw, a cap below the base throws)
 *  - capped exponential backoff math
 *  - a transient recipient push failure recovers within the retry budget, and
 *    the retry-path logs carry the message id and the attempt count
 *  - the final failed attempt buffers the message for the next connection
 *    instead of dropping it
 *  - an offline recipient buffers immediately, without spending the retry
 *    budget on sleeps
 *  - buffered messages are delivered on flush in arrival order, and a push
 *    that keeps failing during the flush is requeued in place
 *
 * The WebSocket registry is mocked: the retry loop's contract with it is
 * exactly `isOnline` (is there anything to write to?) and `pushToAddress`
 * (how many sockets accepted the frame?). The registry itself is covered
 * against real sockets by `ws-connection.test.ts`.
 */

import { MessageDelivery, type OutgoingMessage } from "../message-delivery";
import { InMemoryOfflineQueue, type OfflineQueue } from "../offline-queue";
import {
  backoffDelayMs,
  resolveDeliveryRetryOptions,
  type DeliveryRetryOptions,
} from "../delivery-retry";
import { logger } from "../logger";

jest.mock("../ws-registry", () => ({
  isOnline: jest.fn(),
  pushToAddress: jest.fn(),
}));

import { isOnline, pushToAddress } from "../ws-registry";

const mockedIsOnline = isOnline as jest.Mock;
const mockedPush = pushToAddress as jest.Mock;

const noSleep = async (): Promise<void> => undefined;

function fastRetry(maxAttempts = 3): DeliveryRetryOptions {
  return { maxAttempts, baseBackoffMs: 1, maxBackoffMs: 4, sleep: noSleep };
}

const SENDER = "SENDERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const RECIPIENT = "RECIPIENTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const CONVERSATION = "conv-1";

let nextIndex = 0;
function outgoing(id: string): OutgoingMessage {
  return {
    id,
    conversationId: CONVERSATION,
    sender: SENDER,
    recipient: RECIPIENT,
    ciphertextB64: "AA==",
    messageIndex: nextIndex++,
    timestamp: 1,
  };
}

/**
 * Ids of frames some socket actually accepted (`pushToAddress` resolved > 0).
 * Mock results hold promises, so each is awaited before the check.
 */
async function deliveredIds(): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < mockedPush.mock.calls.length; i++) {
    const payload = mockedPush.mock.calls[i][1] as { id?: string };
    const accepted = await Promise.resolve(mockedPush.mock.results[i]?.value);
    if (accepted > 0 && payload?.id) ids.push(payload.id);
  }
  return ids;
}

describe("resolveDeliveryRetryOptions (#2083)", () => {
  it("applies documented defaults when no env vars are set", () => {
    expect(resolveDeliveryRetryOptions({})).toEqual({
      maxAttempts: 5,
      baseBackoffMs: 250,
      maxBackoffMs: 8_000,
    });
  });

  it("reads overrides from the environment", () => {
    expect(
      resolveDeliveryRetryOptions({
        DELIVERY_RETRY_MAX_ATTEMPTS: "2",
        DELIVERY_RETRY_BASE_BACKOFF_MS: "10",
        DELIVERY_RETRY_MAX_BACKOFF_MS: "40",
      })
    ).toEqual({ maxAttempts: 2, baseBackoffMs: 10, maxBackoffMs: 40 });
  });

  it.each([
    ["DELIVERY_RETRY_MAX_ATTEMPTS", "0"],
    ["DELIVERY_RETRY_MAX_ATTEMPTS", "NaN"],
    ["DELIVERY_RETRY_BASE_BACKOFF_MS", "-5"],
    ["DELIVERY_RETRY_MAX_BACKOFF_MS", "0"],
  ])("rejects an unusable %s so startup fails loudly", (name, raw) => {
    expect(() => resolveDeliveryRetryOptions({ [name]: raw })).toThrow(name as string);
  });

  it("rejects a backoff cap below the base delay", () => {
    expect(() =>
      resolveDeliveryRetryOptions({
        DELIVERY_RETRY_BASE_BACKOFF_MS: "500",
        DELIVERY_RETRY_MAX_BACKOFF_MS: "100",
      })
    ).toThrow(/DELIVERY_RETRY_MAX_BACKOFF_MS/);
  });
});

describe("backoffDelayMs (#2083)", () => {
  it("doubles per retry and caps at maxBackoffMs", () => {
    const options: DeliveryRetryOptions = {
      maxAttempts: 5,
      baseBackoffMs: 100,
      maxBackoffMs: 350,
    };
    expect(backoffDelayMs(1, options)).toBe(100);
    expect(backoffDelayMs(2, options)).toBe(200);
    expect(backoffDelayMs(3, options)).toBe(350); // 400 capped
    expect(backoffDelayMs(9, options)).toBe(350);
  });
});

describe("MessageDelivery retry with backoff (#2083)", () => {
  let queue: OfflineQueue;
  let warnSpy: jest.SpyInstance;
  let infoSpy: jest.SpyInstance;

  beforeEach(() => {
    queue = new InMemoryOfflineQueue(10);
    mockedIsOnline.mockReset().mockReturnValue(true);
    mockedPush.mockReset().mockResolvedValue(1);
    warnSpy = jest.spyOn(logger, "warn").mockImplementation(() => undefined);
    infoSpy = jest.spyOn(logger, "info").mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    infoSpy.mockRestore();
  });

  it("recovers a transient push failure within the retry budget", async () => {
    const delivery = new MessageDelivery(queue, 60_000, undefined, fastRetry(3));
    mockedPush
      .mockResolvedValueOnce(0) // transient failure: socket open, write rejected
      .mockResolvedValueOnce(1);

    await delivery.deliver(outgoing("m-recover"));

    expect(mockedPush).toHaveBeenCalledTimes(2);
    expect(await deliveredIds()).toEqual(["m-recover"]);
    // Nothing was buffered: the retry recovered the push.
    expect(await queue.take(RECIPIENT, 10)).toEqual([]);

    const retryLog = warnSpy.mock.calls.find(
      ([, msg]) => msg === "Transient message push failure — retrying with backoff"
    );
    expect(retryLog).toBeDefined();
    expect(retryLog![0]).toMatchObject({
      messageId: "m-recover",
      recipient: RECIPIENT,
      attempt: 1,
      maxAttempts: 3,
    });

    const recoveredLog = infoSpy.mock.calls.find(
      ([, msg]) => msg === "Message push recovered within retry budget"
    );
    expect(recoveredLog).toBeDefined();
    expect(recoveredLog![0]).toMatchObject({
      messageId: "m-recover",
      recipient: RECIPIENT,
      attempt: 2,
      maxAttempts: 3,
    });
  });

  it("retries with doubling, capped backoff delays", async () => {
    const sleeps: number[] = [];
    const delivery = new MessageDelivery(queue, 60_000, undefined, {
      maxAttempts: 4,
      baseBackoffMs: 3,
      maxBackoffMs: 5,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    mockedPush.mockResolvedValue(0);

    await delivery.deliver(outgoing("m-backoff"));

    expect(sleeps).toEqual([3, 5, 5]); // 3, 6 capped at 5, 12 capped at 5
  });

  it("buffers the message after the final failed attempt, and logs id and attempt count", async () => {
    const delivery = new MessageDelivery(queue, 60_000, undefined, fastRetry(3));
    mockedPush.mockResolvedValue(0);

    await delivery.deliver(outgoing("m-final"));

    expect(mockedPush).toHaveBeenCalledTimes(3);
    const buffered = (await queue.take(RECIPIENT, 10)).map((e) => e.message.id);
    expect(buffered).toEqual(["m-final"]);

    const exhaustedLog = warnSpy.mock.calls.find(
      ([, msg]) => msg === "Message push retry budget exhausted — buffering for the next connection"
    );
    expect(exhaustedLog).toBeDefined();
    expect(exhaustedLog![0]).toMatchObject({
      messageId: "m-final",
      recipient: RECIPIENT,
      attempts: 3,
    });
  });

  it("buffers immediately for an offline recipient, without retry sleeps", async () => {
    const sleep = jest.fn(noSleep);
    const delivery = new MessageDelivery(queue, 60_000, undefined, {
      maxAttempts: 3,
      baseBackoffMs: 1,
      maxBackoffMs: 4,
      sleep,
    });
    mockedIsOnline.mockReturnValue(false);

    await delivery.deliver(outgoing("m-offline"));

    expect(mockedPush).not.toHaveBeenCalled();
    expect(sleep).not.toHaveBeenCalled();
    const buffered = (await queue.take(RECIPIENT, 10)).map((e) => e.message.id);
    expect(buffered).toEqual(["m-offline"]);
  });

  it("delivers buffered messages in order once the recipient reconnects", async () => {
    const delivery = new MessageDelivery(queue, 60_000, undefined, fastRetry(3));
    mockedPush.mockResolvedValue(0);

    await delivery.deliver(outgoing("m-1"));
    await delivery.deliver(outgoing("m-2"));
    expect(await deliveredIds()).toEqual([]);

    // The recipient is back online, and the flush drains the buffer in order.
    mockedPush.mockReset().mockResolvedValue(1);
    await delivery.flush(RECIPIENT);

    expect(await deliveredIds()).toEqual(["m-1", "m-2"]);
    expect(await queue.take(RECIPIENT, 10)).toEqual([]);
  });

  it("requeues an unsent message when pushes keep failing during a flush", async () => {
    const delivery = new MessageDelivery(queue, 60_000, undefined, fastRetry(2));
    mockedPush.mockResolvedValue(0);

    await delivery.deliver(outgoing("m-1"));
    await delivery.deliver(outgoing("m-2"));

    mockedPush.mockReset().mockResolvedValueOnce(1).mockResolvedValue(0);
    await delivery.flush(RECIPIENT);

    expect(await deliveredIds()).toEqual(["m-1"]);
    const left = await queue.take(RECIPIENT, 10);
    expect(left.map((e) => e.message.id)).toEqual(["m-2"]);
    // The flush aborts instead of spinning on the same failing batch: the
    // retry budget is exhausted once and the buffer keeps the rest.
    expect(mockedPush.mock.calls.filter(([address]) => address === RECIPIENT).length).toBeLessThan(
      20
    );
  });
});
