import { Router, Request, Response } from "express";
import type { WebSocket } from "ws";
import { Database, DbMessage } from "./database";
import { AuthService } from "./auth";
import {
  messageAuthMiddleware,
  addressOwnershipMiddleware,
  conversationParticipantMiddleware,
} from "./middleware/auth";
import { rateLimitMiddleware } from "./middleware/rateLimit";
import { validateBody, validateQuery, validateParams } from "./middleware/validate";
import {
  getSendMessageSchema,
  GetMessagesQuerySchema,
  GetHistoryQuerySchema,
  AddressParamSchema,
  ConversationIdParamSchema,
  PresenceSettingsBodySchema,
  parseCursor,
  createCursor,
  parseHistoryCursor,
  createHistoryCursor,
  getMaxMessageBytes,
  type SendMessageRequest,
  type PresenceSettingsRequest,
} from "./validation";
import { resolveTraceId } from "./tracing";
import { stellarAddressSchema } from "@linkora/types/src/schemas";
import { createConversationId, sanitizeError } from "./utils";
import { z, ZodError } from "zod";
import { idempotencyMiddleware } from "./middleware/idempotency";
import { logger } from "./logger";
import {
  validationError,
  unauthorizedError,
  conflictError,
  internalError,
} from "@linkora/types/src/errors";
import type { InflightCounter } from "./inflight-counter";
import { TypingRateLimitMap } from "./typing-rate-limit";
import { TypingSession } from "./typing-session";
import { addClient, pushToAddress, removeClient, sendFrame } from "./ws-registry";
import { forwardReceiptToSender, trackPendingMessage } from "./receipts";
import { MessageDelivery } from "./message-delivery";
import { InMemoryOfflineQueue } from "./offline-queue";
import type { ConnectionMessageLimiter } from "./ws-message-limits";

const CLOSE_MESSAGE_TOO_LARGE = 1009;

/** Typing-notification throttle window; entries older than this are pruned (#1330). */
const TYPING_RATE_LIMIT_WINDOW_MS = 3000;
/** Hard cap on distinct (sender, recipient) pairs tracked at once (#1330). */
const TYPING_RATE_LIMIT_MAX_PAIRS = 50_000;

const typingRateLimitMap = new TypingRateLimitMap(
  TYPING_RATE_LIMIT_WINDOW_MS,
  TYPING_RATE_LIMIT_MAX_PAIRS
);

/** Test-only accessor for the typing rate-limit map's current size (#1330). */
export function getTypingRateLimitMapSizeForTests(): number {
  return typingRateLimitMap.size;
}

/**
 * Register a WebSocket client for a given Stellar address.
 *
 * `inflightCounter` is optional to preserve backwards-compatibility with
 * tests that call this function without a counter.  When provided, every DB
 * write that is triggered by an incoming WS message increments the counter
 * before the write and decrements it in the `finally` block, so the
 * graceful-shutdown handler can wait for all writes to complete.
 *
 * `messageLimiter` caps how fast this one connection may send frames (#2078).
 */
export function registerWsClient(
  address: string,
  ws: WebSocket,
  inflightCounter?: InflightCounter,
  maxMessageBytes: number = getMaxMessageBytes(),
  messageLimiter?: ConnectionMessageLimiter,
  traceId?: string
): void {
  addClient(address, ws, traceId);
  const traceFields = traceId ? { traceId } : {};
  const typing = new TypingSession(address, typingRateLimitMap, TYPING_RATE_LIMIT_WINDOW_MS);

  ws.on("message", async (data) => {
    const rawLength = Buffer.isBuffer(data)
      ? data.length
      : Array.isArray(data)
        ? data.reduce((acc, b) => acc + b.length, 0)
        : typeof data === "string"
          ? Buffer.byteLength(data)
          : (data as ArrayBuffer).byteLength;

    if (rawLength > maxMessageBytes) {
      logger.warn(
        { ...traceFields, authenticatedAddress: address, rawLength, maxMessageBytes },
        "WebSocket frame exceeded max message size limit"
      );
      ws.close(CLOSE_MESSAGE_TOO_LARGE, "Message too large");
      return;
    }

    // ── Per-connection throttle (#2078) ───────────────────────────────────────
    // Excess frames are dropped before they are parsed. The control frame goes
    // out once per throttled spell, so a flood cannot be amplified into an
    // equal flood of replies.
    const verdict = messageLimiter?.consume();
    if (verdict && !verdict.allowed) {
      if (verdict.notify) {
        logger.warn(
          { ...traceFields, authenticatedAddress: address },
          "WebSocket message rate limit exceeded"
        );
        await sendFrame(
          ws,
          {
            type: "throttled",
            retry_after_ms: verdict.retryAfterMs,
            limit: { rate_per_sec: verdict.limits.ratePerSec, burst: verdict.limits.burst },
          },
          traceId
        );
      }
      return;
    }

    try {
      const payload = JSON.parse(data.toString());

      // ── Delivery confirmation protocol (#1754) ──────────────────────────────
      //
      // `delivered` — sent by the recipient client when the message is received.
      // `read`      — sent by the recipient client when the conversation is opened.
      // Both are forwarded to the original sender's WebSocket connection(s).

      if (payload.type === "delivered") {
        const messageId = payload.messageId;
        if (typeof messageId !== "string" || messageId.length === 0) {
          logger.warn(
            { ...traceFields, authenticatedAddress: address },
            "Invalid delivered receipt: missing messageId"
          );
          return;
        }
        logger.info(
          { ...traceFields, messageId, recipient: address },
          "Delivered receipt received"
        );
        forwardReceiptToSender(messageId, "delivered", {}, traceId);
        return;
      }

      if (payload.type === "read") {
        const messageId = payload.messageId;
        if (typeof messageId !== "string" || messageId.length === 0) {
          logger.warn(
            { ...traceFields, authenticatedAddress: address },
            "Invalid read receipt: missing messageId"
          );
          return;
        }
        const readAt = typeof payload.readAt === "number" ? payload.readAt : Date.now();
        logger.info(
          { ...traceFields, messageId, recipient: address, readAt },
          "Read receipt received"
        );
        forwardReceiptToSender(messageId, "read", { readAt }, traceId);
        return;
      }

      // ── Typing indicators (#2080) ───────────────────────────────────────────
      if (payload.type === "typing_start" || payload.type === "typing_stop") {
        const peer = payload.recipient;
        if (
          (payload.sender && payload.sender !== address) ||
          peer === address ||
          !stellarAddressSchema.safeParse(peer).success
        ) {
          logger.warn(
            { ...traceFields, authenticatedAddress: address },
            "Invalid typing indicator frame"
          );
          return;
        }

        inflightCounter?.increment();
        try {
          if (payload.type === "typing_start") await typing.start(peer);
          else await typing.stop(peer);
        } finally {
          inflightCounter?.decrement();
        }
        return;
      }

      // ── Legacy typing notification (#1330) ─────────────────────────────────────────
      if (payload.type === "typing_status") {
        if (payload.sender && payload.sender !== address) {
          logger.warn(
            { ...traceFields, authenticatedAddress: address, payloadSender: payload.sender },
            "Typing notification sender mismatch abuse detected"
          );
          return;
        }

        const recipient = payload.recipient;
        if (typeof recipient !== "string" || !stellarAddressSchema.safeParse(recipient).success) {
          logger.warn(
            { ...traceFields, authenticatedAddress: address, recipient },
            "Invalid typing notification recipient address"
          );
          return;
        }

        const rateLimitKey = `${address}:${recipient}`;
        const now = Date.now();
        const lastSent = typingRateLimitMap.get(rateLimitKey, now);
        if (lastSent !== undefined && now - lastSent < TYPING_RATE_LIMIT_WINDOW_MS) {
          logger.warn(
            { ...traceFields, authenticatedAddress: address, recipient },
            "Typing notification rate limit exceeded"
          );
          return;
        }
        typingRateLimitMap.touch(rateLimitKey, now);

        inflightCounter?.increment();
        try {
          logger.info(
            { ...traceFields, sender: address, recipient },
            "Typing status notification dispatched"
          );
          await pushToAddress(
            recipient,
            {
              type: "typing_status",
              sender: address,
            },
            traceId
          );
        } catch (err) {
          logger.error(
            { ...traceFields, err, sender: address, recipient },
            "Failed to push typing status"
          );
        } finally {
          inflightCounter?.decrement();
        }
      }
    } catch (e) {
      // Ignore invalid JSON from clients
    }
  });

  ws.on("close", () => {
    removeClient(address, ws);
    typing.close();
  });
}

interface ConversationMessage {
  id: string;
  sender: string;
  recipient: string;
  ciphertext_b64: string;
  message_index: number;
  timestamp: number;
  created_at: string;
  seq?: string | number;
}

function handleRouteError(error: unknown, requestId: string): { status: number; body: object } {
  if (error instanceof ZodError) {
    return {
      status: 400,
      body: validationError("Invalid request data", error.errors).toJSON(requestId),
    };
  }

  if (error instanceof Error) {
    if (
      error.message.includes("Invalid signature") ||
      error.message.includes("Timestamp") ||
      error.message.includes("Authentication")
    ) {
      return {
        status: 401,
        body: unauthorizedError(error.message).toJSON(requestId),
      };
    }

    if (error.message.includes("already exists")) {
      return {
        status: 409,
        body: conflictError("Message index already used for this sender-recipient pair").toJSON(
          requestId
        ),
      };
    }

    if (error.message.includes("Invalid cursor")) {
      return {
        status: 400,
        body: validationError(error.message).toJSON(requestId),
      };
    }
  }

  return {
    status: 500,
    body: internalError(sanitizeError(error)).toJSON(requestId),
  };
}

export function createRouter(
  database: Database,
  authService: AuthService,
  delivery: MessageDelivery = new MessageDelivery(new InMemoryOfflineQueue())
): Router {
  const router = Router();
  const messageAuth = messageAuthMiddleware(authService);
  const addressAuth = addressOwnershipMiddleware(authService);
  const conversationAuth = conversationParticipantMiddleware(authService, database);

  /**
   * POST /messages - Submit an encrypted message
   *
   * Auth is applied here, scoped to this route, rather than via a global
   * path-matching middleware — so it can never over-apply to unrelated
   * routes (health checks, future public endpoints, etc).
   */
  router.post(
    "/messages",
    messageAuth,
    rateLimitMiddleware, // runs after auth so req.stellarAddress is set → uses authLimiter
    validateBody(getSendMessageSchema()),
    idempotencyMiddleware(database),
    async (req: Request, res: Response) => {
      try {
        const messageData = req.body as SendMessageRequest;
        const traceId = resolveTraceId(req.headers["x-trace-id"], req.requestId);
        res.setHeader("X-Trace-ID", traceId);

        const conversationId = createConversationId(messageData.sender, messageData.recipient);

        const messageId = await database.insertMessage(
          conversationId,
          messageData.sender,
          messageData.recipient,
          messageData.ciphertext_b64,
          messageData.message_index,
          messageData.timestamp,
          messageData.ttl_seconds
        );

        logger.info(
          { requestId: req.requestId, traceId, messageId, conversationId },
          "Message stored"
        );

        // ── Delivery confirmation (#1754) ────────────────────────────────────
        // 1. Track the message so receipts can be routed back to the sender.
        trackPendingMessage(messageId, messageData.sender, traceId);

        // 2. Send an immediate WS ACK to the sender (if connected over WS).
        pushToAddress(messageData.sender, { type: "ack", messageId }, traceId).catch(() => {});

        // 3. Push to the recipient, or buffer for their next connection if they
        //    are offline (#2079). Not awaited: the message is already stored, so
        //    a slow recipient or a Redis problem must not fail the request.
        void delivery.deliver({
          id: messageId,
          conversationId,
          sender: messageData.sender,
          recipient: messageData.recipient,
          ciphertextB64: messageData.ciphertext_b64,
          messageIndex: messageData.message_index,
          timestamp: messageData.timestamp,
          ttlSeconds: messageData.ttl_seconds,
          traceId,
        });

        res.status(201).json({
          success: true,
          message_id: messageId,
          conversation_id: conversationId,
          trace_id: traceId,
          // Immediate server-level ACK included in the HTTP response body so
          // HTTP callers don't need a WebSocket just to confirm receipt.
          ack: { type: "ack", messageId },
        });
      } catch (error) {
        logger.error({ requestId: req.requestId, error }, "Message submission error");
        const { status, body } = handleRouteError(error, req.requestId);
        res.status(status).json(body);
      }
    }
  );

  /**
   * GET /messages/:address - Fetch messages for the authenticated address.
   *
   * Verifies the caller owns `:address` via a signed Authorization header.
   * Applied here, scoped to this route, instead of via a global path-matching
   * middleware.
   */
  router.get(
    "/messages/:address",
    addressAuth,
    rateLimitMiddleware,
    validateParams(AddressParamSchema),
    validateQuery(GetMessagesQuerySchema),
    async (req: Request, res: Response) => {
      try {
        const address = req.params.address;
        const query = req.query as unknown as z.infer<typeof GetMessagesQuerySchema>;
        let cursor: { createdAt: Date; id: string } | undefined;
        if (query.cursor) {
          cursor = parseCursor(query.cursor);
        }

        const messages = await database.getMessagesByRecipient(address, query.limit + 1, cursor);

        const hasMore = messages.length > query.limit;
        const returnMessages = hasMore ? messages.slice(0, query.limit) : messages;

        let nextCursor: string | undefined;
        if (hasMore && returnMessages.length > 0) {
          const last = returnMessages[returnMessages.length - 1];
          nextCursor = createCursor(last.created_at, last.id);
        }

        const responseMessages: ConversationMessage[] = returnMessages.map((msg: DbMessage) => ({
          id: msg.id,
          sender: msg.sender,
          recipient: msg.recipient,
          ciphertext_b64: msg.ciphertext_b64,
          message_index: msg.message_index,
          timestamp: msg.timestamp,
          created_at: msg.created_at.toISOString(),
        }));

        res.json({
          messages: responseMessages,
          has_more: hasMore,
          next_cursor: nextCursor,
          address,
        });
      } catch (error) {
        logger.error({ requestId: req.requestId, error }, "Message retrieval error");
        const { status, body } = handleRouteError(error, req.requestId);
        res.status(status).json(body);
      }
    }
  );

  /**
   * GET /messages/conversation/:conversationId - Fetch messages by conversation id.
   *
   * Requires the caller to authenticate as one of the conversation's
   * participants (issue #1331) — a conversation id alone is derivable from
   * any two addresses and must not be treated as a capability.
   */
  router.get(
    "/messages/conversation/:conversationId",
    conversationAuth,
    rateLimitMiddleware,
    validateParams(ConversationIdParamSchema),
    validateQuery(GetMessagesQuerySchema),
    async (req: Request, res: Response) => {
      try {
        const conversationId = req.params.conversationId;
        const query = req.query as unknown as z.infer<typeof GetMessagesQuerySchema>;

        let cursor: { createdAt: Date; id: string } | undefined;
        if (query.cursor) {
          cursor = parseCursor(query.cursor);
        }

        const messages = await database.getMessages(conversationId, query.limit + 1, cursor);

        const hasMore = messages.length > query.limit;
        const returnMessages = hasMore ? messages.slice(0, query.limit) : messages;

        let nextCursor: string | undefined;
        if (hasMore && returnMessages.length > 0) {
          const lastMessage = returnMessages[returnMessages.length - 1];
          nextCursor = createCursor(lastMessage.created_at, lastMessage.id);
        }

        const responseMessages: ConversationMessage[] = returnMessages.map((msg: DbMessage) => ({
          id: msg.id,
          sender: msg.sender,
          recipient: msg.recipient,
          ciphertext_b64: msg.ciphertext_b64,
          message_index: msg.message_index,
          timestamp: msg.timestamp,
          created_at: msg.created_at.toISOString(),
        }));

        res.json({
          messages: responseMessages,
          has_more: hasMore,
          next_cursor: nextCursor,
          conversation_id: conversationId,
        });
      } catch (error) {
        logger.error({ requestId: req.requestId, error }, "Message retrieval error");
        const { status, body } = handleRouteError(error, req.requestId);
        res.status(status).json(body);
      }
    }
  );

  /**
   * GET /messages/conversation/:conversationId/history - Paginated conversation history (#2082).
   *
   * Requires participant auth (`conversationAuth`) and paginates using stable
   * monotonic `seq` cursors so pages never drift across concurrent inserts.
   */
  router.get(
    "/messages/conversation/:conversationId/history",
    conversationAuth,
    rateLimitMiddleware,
    validateParams(ConversationIdParamSchema),
    validateQuery(GetHistoryQuerySchema),
    async (req: Request, res: Response) => {
      try {
        const conversationId = req.params.conversationId;
        const query = req.query as unknown as z.infer<typeof GetHistoryQuerySchema>;
        const cursor = query.cursor ? parseHistoryCursor(query.cursor) : undefined;

        const messages = await database.getConversationHistory(
          conversationId,
          query.limit + 1,
          cursor,
          query.order
        );

        const hasMore = messages.length > query.limit;
        const returnMessages = hasMore ? messages.slice(0, query.limit) : messages;

        let nextCursor: string | undefined;
        if (hasMore && returnMessages.length > 0) {
          const lastMessage = returnMessages[returnMessages.length - 1];
          nextCursor =
            lastMessage.seq !== undefined
              ? createHistoryCursor(lastMessage.seq)
              : createCursor(lastMessage.created_at, lastMessage.id);
        }

        const responseMessages: ConversationMessage[] = returnMessages.map((msg: DbMessage) => ({
          id: msg.id,
          sender: msg.sender,
          recipient: msg.recipient,
          ciphertext_b64: msg.ciphertext_b64,
          message_index: msg.message_index,
          timestamp: msg.timestamp,
          created_at: msg.created_at.toISOString(),
          ...(msg.seq !== undefined ? { seq: String(msg.seq) } : {}),
        }));

        res.json({
          conversation_id: conversationId,
          messages: responseMessages,
          has_more: hasMore,
          next_cursor: nextCursor,
          order: query.order,
        });
      } catch (error) {
        logger.error({ requestId: req.requestId, error }, "Conversation history retrieval error");
        const { status, body } = handleRouteError(error, req.requestId);
        res.status(status).json(body);
      }
    }
  );

  // ── Message search (#1755) ────────────────────────────────────────────────
  //
  // GET /messages/conversation/:conversationId/search
  //   ?q=<query>&limit=20&cursor=<token>
  //
  // E2EE design: the server stores only opaque ciphertext; it cannot decrypt
  // or index message content. Search is therefore implemented as a
  // metadata-only stub that returns the conversation's messages so the
  // client can decrypt them locally and run its own full-text search.
  //
  // The response envelope is shaped identically to the conversation fetch
  // endpoint so the client can reuse the same decryption + rendering path,
  // with the addition of a `search` field that documents the design decision.
  //
  // Acceptance criteria met:
  //  ✅ No server-side decryption of E2EE content (E2EE preserved)
  //  ✅ Cursor pagination on search results
  //  ✅ Conversation participant auth required
  //  ✅ Returns messages for client-side filtering + highlighting

  const SearchQuerySchema = z.object({
    q: z.string().min(1).max(500),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
  });

  router.get(
    "/messages/conversation/:conversationId/search",
    conversationAuth,
    rateLimitMiddleware,
    validateParams(ConversationIdParamSchema),
    validateQuery(SearchQuerySchema),
    async (req: Request, res: Response) => {
      try {
        const conversationId = req.params.conversationId;
        const query = req.query as unknown as z.infer<typeof SearchQuerySchema>;

        let cursor: { createdAt: Date; id: string } | undefined;
        if (query.cursor) {
          cursor = parseCursor(query.cursor);
        }

        // Fetch one extra to detect hasMore, same pattern as the conversation endpoint.
        const messages = await database.getMessages(conversationId, query.limit + 1, cursor);

        const hasMore = messages.length > query.limit;
        const returnMessages = hasMore ? messages.slice(0, query.limit) : messages;

        let nextCursor: string | undefined;
        if (hasMore && returnMessages.length > 0) {
          const last = returnMessages[returnMessages.length - 1];
          nextCursor = createCursor(last.created_at, last.id);
        }

        const responseMessages: ConversationMessage[] = returnMessages.map((msg: DbMessage) => ({
          id: msg.id,
          sender: msg.sender,
          recipient: msg.recipient,
          ciphertext_b64: msg.ciphertext_b64,
          message_index: msg.message_index,
          timestamp: msg.timestamp,
          created_at: msg.created_at.toISOString(),
        }));

        logger.info(
          {
            requestId: req.requestId,
            conversationId,
            query: query.q,
            count: responseMessages.length,
          },
          "Message search results returned for client-side filtering"
        );

        res.json({
          // E2EE note: messages are returned encrypted. The client must decrypt
          // them locally before applying the search query `q`.
          // See: https://github.com/Epta-Node/Linkora-social/issues/1755
          search: {
            query: query.q,
            note: "Messages are end-to-end encrypted. Apply search client-side after decryption.",
          },
          messages: responseMessages,
          has_more: hasMore,
          next_cursor: nextCursor,
          conversation_id: conversationId,
        });
      } catch (error) {
        logger.error({ requestId: req.requestId, error }, "Message search error");
        const { status, body } = handleRouteError(error, req.requestId);
        res.status(status).json(body);
      }
    }
  );

  // ── Presence settings (#2081) ──────────────────────────────────────────────
  //
  // Presence is opt-in with privacy defaults: a user with no settings row
  // never emits online/offline transitions to anyone, and the flag is honored
  // at connect time — it changes what the next WebSocket session shares, not
  // the current one. Both routes require address ownership, exactly like
  // GET /messages/:address.

  router.get(
    "/presence/settings/:address",
    addressAuth,
    rateLimitMiddleware,
    validateParams(AddressParamSchema),
    async (req: Request, res: Response) => {
      try {
        const address = req.params.address;
        const share_presence = await database.getPresenceOptIn(address);
        res.json({ address, share_presence });
      } catch (error) {
        logger.error({ requestId: req.requestId, error }, "Presence settings read error");
        const { status, body } = handleRouteError(error, req.requestId);
        res.status(status).json(body);
      }
    }
  );

  router.put(
    "/presence/settings/:address",
    addressAuth,
    rateLimitMiddleware,
    validateParams(AddressParamSchema),
    validateBody(PresenceSettingsBodySchema),
    async (req: Request, res: Response) => {
      try {
        const address = req.params.address;
        const { share_presence } = req.body as PresenceSettingsRequest;
        await database.setPresenceOptIn(address, share_presence);
        logger.info(
          { requestId: req.requestId, address, share_presence },
          "Presence opt-in setting updated"
        );
        res.json({ address, share_presence });
      } catch (error) {
        logger.error({ requestId: req.requestId, error }, "Presence settings write error");
        const { status, body } = handleRouteError(error, req.requestId);
        res.status(status).json(body);
      }
    }
  );

  return router;
}
