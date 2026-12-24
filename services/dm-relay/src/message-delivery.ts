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
 * (#2079), threading request/connection `traceId` values through delivery,
 * queue, and receipt paths (#2084).
 */
export class MessageDelivery {
  /** Tail of each recipient's task chain. */
  private readonly tails = new Map<string, Promise<void>>();
  /** Recipients who reconnected and whose buffer is not drained yet. */
  private readonly needsFlush = new Set<string>();

  constructor(
    private readonly queue: OfflineQueue,
    private readonly maxTtlMs: number = DEFAULT_MAX_TTL_MS,
    private readonly inflight?: InflightCounter,
    private readonly retry: DeliveryRetryOptions = resolveDeliveryRetryOptions()
  ) {}

  private async pushWithRetry(
    recipient: string,
    payload: object,
    messageId: string,
    traceId?: string
  ): Promise<boolean> {
    const sleep = this.retry.sleep ?? deliveryRetrySleep;
    const { maxAttempts } = this.retry;
    const traceFields = traceId ? { traceId } : {};

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (!isOnline(recipient)) return false;
      const accepted = traceId
        ? await pushToAddress(recipient, payload, traceId)
        : await pushToAddress(recipient, payload);
      if (accepted > 0) {
        if (attempt > 1) {
          logger.info(
            { ...traceFields, messageId, recipient, attempt, maxAttempts },
            "Message push recovered within retry budget"
          );
        } else if (traceId) {
          logger.info(
            { traceId, messageId, recipient, attempt },
            "Message pushed to recipient"
          );
        }
        return true;
      }
      if (attempt === maxAttempts) break;

      const retryInMs = backoffDelayMs(attempt, this.retry);
      logger.warn(
        { ...traceFields, messageId, recipient, attempt, maxAttempts, retryInMs },
        "Transient message push failure — retrying with backoff"
      );
      await sleep(retryInMs);
    }

    logger.warn(
      { ...traceFields, messageId, recipient, attempts: maxAttempts },
      "Message push retry budget exhausted — buffering for the next connection"
    );
    return false;
  }

  /** Push to the recipient if online, otherwise buffer. Never rejects. */
  deliver({ ttlSeconds, ...message }: OutgoingMessage): Promise<void> {
    const ttlMs = Math.min(this.maxTtlMs, (ttlSeconds ?? Infinity) * 1000);
    const queued: QueuedMessage = { ...message, expiresAt: Date.now() + ttlMs };
    const traceFields = message.traceId ? { traceId: message.traceId } : {};

    return this.run(
      message.recipient,
      async () => {
        if (this.needsFlush.has(message.recipient)) {
          await this.drain(message.recipient, message.traceId);
        }
        if (await this.pushWithRetry(message.recipient, toFrame(queued), message.id, message.traceId)) {
          return;
        }
        if (queued.expiresAt <= Date.now()) return;

        const evicted = await this.queue.enqueue(queued);
        if (message.traceId) {
          logger.info(
            { traceId: message.traceId, messageId: message.id, recipient: message.recipient },
            "Message buffered in offline queue"
          );
        }
        for (const messageId of evicted) {
          logger.info({ ...traceFields, messageId }, "Offline queue full, oldest message dropped");
          void pushToAddress(
            message.sender,
            {
              type: "message_dropped",
              messageId,
              recipient: message.recipient,
              conversation_id: message.conversationId,
              reason: "offline_queue_full",
            },
            message.traceId
          );
        }
      },
      message.traceId
    );
  }

  /** Send everything buffered for `address`. Call right after it registers. */
  flush(address: string, traceId?: string): Promise<void> {
    this.needsFlush.add(address);
    return this.run(address, () => this.drain(address, traceId), traceId);
  }

  private async drain(address: string, connectionTraceId?: string): Promise<void> {
    if (!this.needsFlush.has(address)) return;
    try {
      while (isOnline(address)) {
        const batch = await this.queue.take(address, FLUSH_BATCH_SIZE);
        if (batch.length === 0) break;

        let stalled = false;
        for (let i = 0; i < batch.length; i++) {
          const { message } = batch[i];
          if (message.expiresAt <= Date.now()) continue;
          const effectiveTraceId = message.traceId ?? connectionTraceId;
          trackPendingMessage(message.id, message.sender, effectiveTraceId);
          if (!(await this.pushWithRetry(address, toFrame(message), message.id, effectiveTraceId))) {
            await this.queue.requeue(address, batch.slice(i));
            stalled = true;
            break;
          }
          if (effectiveTraceId) {
            logger.info(
              { traceId: effectiveTraceId, messageId: message.id, recipient: address },
              "Delivered buffered message on flush"
            );
          }
        }
        if (stalled) return;
      }
      this.needsFlush.delete(address);
    } catch (err) {
      logger.error(
        { err, address, ...(connectionTraceId ? { traceId: connectionTraceId } : {}) },
        "Failed to flush offline messages"
      );
    }
  }

  private run(recipient: string, task: () => Promise<void>, traceId?: string): Promise<void> {
    this.inflight?.increment();
    const tail = (this.tails.get(recipient) ?? Promise.resolve())
      .then(task)
      .catch((err) => {
        logger.error(
          { err, recipient, ...(traceId ? { traceId } : {}) },
          "Message delivery failed; it remains available over REST"
        );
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
