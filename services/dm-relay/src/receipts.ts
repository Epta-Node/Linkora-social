/**
 * Delivery / read-receipt state (#1754) with correlation tracing (#2084).
 *
 * In-memory map from messageId → sender address + traceId so receipts can be
 * correlated and routed back to the original sender's WebSocket connection(s).
 */

import { logger } from "./logger";
import { pushToAddress } from "./ws-registry";

const RECEIPT_TRACKING_MS = 24 * 60 * 60 * 1000;

const pendingAckSenders = new Map<
  string,
  { sender: string; traceId?: string; timer: NodeJS.Timeout }
>();

/**
 * Route receipts for `messageId` to `sender` for the next 24 h (#1754).
 * Tracking again, when a buffered message is finally delivered, restarts it.
 */
export function trackPendingMessage(
  messageId: string,
  sender: string,
  traceId?: string
): void {
  clearTimeout(pendingAckSenders.get(messageId)?.timer);
  const timer = setTimeout(() => pendingAckSenders.delete(messageId), RECEIPT_TRACKING_MS);
  timer.unref();
  pendingAckSenders.set(messageId, { sender, traceId, timer });
}

/**
 * Route a delivery or read receipt back to the original sender.
 * Silently drops the event if the sender is no longer connected.
 */
export function forwardReceiptToSender(
  messageId: string,
  type: "delivered" | "read",
  extra: Record<string, unknown> = {},
  receiptTraceId?: string
): void {
  const entry = pendingAckSenders.get(messageId);
  if (!entry) return;

  const effectiveTraceId = receiptTraceId ?? entry.traceId;
  logger.info(
    {
      ...(effectiveTraceId ? { traceId: effectiveTraceId } : {}),
      ...(entry.traceId ? { originalTraceId: entry.traceId } : {}),
      messageId,
      sender: entry.sender,
      type,
    },
    "Forwarding receipt to sender"
  );

  void pushToAddress(entry.sender, { type, messageId, ...extra }, effectiveTraceId);
}
