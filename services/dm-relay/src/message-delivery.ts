import type { InflightCounter } from "./inflight-counter";
import { logger } from "./logger";
import type { OfflineQueue, QueuedMessage } from "./offline-queue";
import { trackPendingMessage } from "./receipts";
import { isOnline, pushToAddress } from "./ws-registry";
import {
  backoffDelayMs,
  deliveryRetrySleep,
  resolveDeliveryRetryOptions,
  type DeliveryRetryOptions,
} from "./delivery-retry";

const DEFAULT_MAX_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FLUSH_BATCH_SIZE = 50;

export type OutgoingMessage = Omit<QueuedMessage, "expiresAt"> & { ttlSeconds?: number };

/**
 * Delivers stored messages in real time, with bounded retries for transient
 * recipient failures (#2083), or buffers them until the recipient reconnects
 * (#2079).
 *
 * Work for one recipient runs strictly one task at a time. Without that, a
 * message sent while the buffer is being flushed would overtake older ones.
 */
export class MessageDelivery {
  /** Tail of each recipient's task chain. */
  private readonly tails = new Map<string, Promise<void>>();
  /** Recipients who reconnected and whose buffer is not drained yet. */
  private readonly needsFlush = new Set<string>();

  /**
   * @param maxTtlMs Upper bound on how long a message is buffered, normally the
   *   retention period. A shorter per-message `ttl_seconds` wins.
   * @param retry Backoff bounds for transient recipient failures (#2083).
   *   Defaults resolve from the environment, so `loadConfig()` validates them
   *   once at startup for deployments that construct this directly.
   */
  constructor(
    private readonly queue: OfflineQueue,
    private readonly maxTtlMs: number = DEFAULT_MAX_TTL_MS,
    private readonly inflight?: InflightCounter,
    private readonly retry: DeliveryRetryOptions = resolveDeliveryRetryOptions()
  ) {}

  /**
   * Push one frame with bounded exponential-backoff retries (#2083).
   *
   * An offline recipient is not a transient failure: `isOnline` gates the loop,
   * so buffering (#2079) happens immediately instead of burning the retry
   * budget on sleeps. A recipient whose socket is open but fails the write
   * retries up to `maxAttempts` with doubling backoff. Every retry-path log
   * carries the message id and the attempt count, and the caller receives
   * `false` when the budget is exhausted so it can buffer the message.
   */
  private async pushWithRetry(
    recipient: string,
    payload: object,
    messageId: string
  ): Promise<boolean> {
    const sleep = this.retry.sleep ?? deliveryRetrySleep;
    const { maxAttempts } = this.retry;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (!isOnline(recipient)) return false;
      if ((await pushToAddress(recipient, payload)) > 0) {
        if (attempt > 1) {
          logger.info(
            { messageId, recipient, attempt, maxAttempts },
            "Message push recovered within retry budget"
          );
        }
        return true;
      }
      if (attempt === maxAttempts) break;

      const retryInMs = backoffDelayMs(attempt, this.retry);
      logger.warn(
        { messageId, recipient, attempt, maxAttempts, retryInMs },
        "Transient message push failure — retrying with backoff"
      );
      await sleep(retryInMs);
    }

    logger.warn(
      { messageId, recipient, attempts: maxAttempts },
      "Message push retry budget exhausted — buffering for the next connection"
    );
    return false;
  }

  /** Push to the recipient if online, otherwise buffer. Never rejects. */
  deliver({ ttlSeconds, ...message }: OutgoingMessage): Promise<void> {
    const ttlMs = Math.min(this.maxTtlMs, (ttlSeconds ?? Infinity) * 1000);
    const queued: QueuedMessage = { ...message, expiresAt: Date.now() + ttlMs };

    return this.run(message.recipient, async () => {
      if (this.needsFlush.has(message.recipient)) await this.drain(message.recipient);
      if (await this.pushWithRetry(message.recipient, toFrame(queued), message.id)) return;
      if (queued.expiresAt <= Date.now()) return;

      const evicted = await this.queue.enqueue(queued);
      for (const messageId of evicted) {
        logger.info({ messageId }, "Offline queue full, oldest message dropped");
        // Not awaited: the sender's socket must not hold up this recipient.
        void pushToAddress(message.sender, {
          type: "message_dropped",
          messageId,
          recipient: message.recipient,
          conversation_id: message.conversationId,
          reason: "offline_queue_full",
        });
      }
    });
  }

  /** Send everything buffered for `address`. Call right after it registers. */
  flush(address: string): Promise<void> {
    this.needsFlush.add(address);
    return this.run(address, () => this.drain(address));
  }

  private async drain(address: string): Promise<void> {
    if (!this.needsFlush.has(address)) return;
    try {
      while (isOnline(address)) {
        const batch = await this.queue.take(address, FLUSH_BATCH_SIZE);
        if (batch.length === 0) break;

        let stalled = false;
        for (let i = 0; i < batch.length; i++) {
          const { message } = batch[i];
          if (message.expiresAt <= Date.now()) continue;
          // Tracked again so receipts still reach the sender after a long wait.
          trackPendingMessage(message.id, message.sender);
          if (!(await this.pushWithRetry(address, toFrame(message), message.id))) {
            await this.queue.requeue(address, batch.slice(i));
            stalled = true;
            break;
          }
        }
        // Retrying the requeued batch in the same breath would spin — the next
        // take returns the same messages and fails the same way. Return with
        // the flush marker still set, so the recipient's next deliver() or
        // flush() retries the remaining buffer.
        if (stalled) return;
      }
      this.needsFlush.delete(address);
    } catch (err) {
      // Stay marked, so the next message for this recipient tries again.
      logger.error({ err, address }, "Failed to flush offline messages");
    }
  }

  private run(recipient: string, task: () => Promise<void>): Promise<void> {
    this.inflight?.increment();
    const tail = (this.tails.get(recipient) ?? Promise.resolve())
      .then(task)
      .catch((err) => {
        logger.error({ err, recipient }, "Message delivery failed; it remains available over REST");
      })
      .finally(() => {
        this.inflight?.decrement();
        if (this.tails.get(recipient) === tail) this.tails.delete(recipient);
      });
    this.tails.set(recipient, tail);
    return tail;
  }
}

function toFrame(message: QueuedMessage): object {
  return {
    type: "new_message",
    id: message.id,
    sender: message.sender,
    ciphertext_b64: message.ciphertextB64,
    message_index: message.messageIndex,
    timestamp: message.timestamp,
  };
}
