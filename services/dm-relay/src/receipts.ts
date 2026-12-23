/**
 * Delivery / read-receipt state (#1754).
 *
 * In-memory map from messageId → sender address so receipts can be routed back
 * to the original sender's WebSocket connection(s). Intentionally lightweight
 * and process-scoped: multi-replica deployments would need a shared channel.
 */

import { pushToAddress } from "./ws-registry";

const RECEIPT_TRACKING_MS = 24 * 60 * 60 * 1000;

const pendingAckSenders = new Map<string, { sender: string; timer: NodeJS.Timeout }>();

/**
 * Route receipts for `messageId` to `sender` for the next 24 h (#1754).
 * Tracking again, when a buffered message is finally delivered, restarts it.
 */
export function trackPendingMessage(messageId: string, sender: string): void {
  clearTimeout(pendingAckSenders.get(messageId)?.timer);
  const timer = setTimeout(() => pendingAckSenders.delete(messageId), RECEIPT_TRACKING_MS);
  timer.unref();
  pendingAckSenders.set(messageId, { sender, timer });
}

/**
 * Route a delivery or read receipt back to the original sender.
 * Silently drops the event if the sender is no longer connected.
 */
export function forwardReceiptToSender(
  messageId: string,
  type: "delivered" | "read",
  extra: Record<string, unknown> = {}
): void {
  const entry = pendingAckSenders.get(messageId);
  if (entry) void pushToAddress(entry.sender, { type, messageId, ...extra });
}
