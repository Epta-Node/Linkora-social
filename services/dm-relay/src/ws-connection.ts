/**
 * WebSocket connection lifecycle: challenge, verify, bind to an inbox (#2077),
 * and attach a connection-scoped traceId (#2084).
 */

import type http from "http";
import { WebSocket, type RawData } from "ws";
import type { AuthService } from "./auth";
import type { InflightCounter } from "./inflight-counter";
import { logger } from "./logger";
import type { MessageDelivery } from "./message-delivery";
import { isWsAddressRateLimited, isWsIpRateLimited } from "./middleware/rateLimit";
import { registerWsClient } from "./routes";
import { ConnectionMessageLimiter, type WsMessageLimitSettings } from "./ws-message-limits";
import type { PresenceTracker } from "./presence";
import { resolveTraceId } from "./tracing";

export const DEFAULT_WS_AUTH_TIMEOUT_MS = 10_000;
const MAX_CONNECTIONS_PER_ADDRESS = 5;
const CLOSE_POLICY_VIOLATION = 1008;

export interface WsConnectionDeps {
  authService: AuthService;
  delivery: MessageDelivery;
  messageLimits: WsMessageLimitSettings;
  inflightCounter: InflightCounter;
  presence: PresenceTracker;
  maxMessageBytes: number;
  authTimeoutMs?: number;
}

function getClientIp(req: http.IncomingMessage): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string") return xff.split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

function authenticate(
  ws: WebSocket,
  address: string,
  authService: AuthService,
  timeoutMs: number
): Promise<string | null> {
  const { challenge, timestamp } = authService.createWsChallenge(address);

  return new Promise((resolve) => {
    const finish = (failure: string | null): void => {
      clearTimeout(timer);
      ws.off("message", onMessage);
      ws.off("close", onClose);
      resolve(failure);
    };
    const onClose = (): void => finish("Connection closed");
    const onMessage = (data: RawData): void => {
      try {
        const frame = JSON.parse(data.toString());
        if (frame.type !== "auth_response" || typeof frame.signature !== "string") {
          throw new Error("Expected an auth_response frame");
        }
        authService.verifyWsChallenge(address, challenge, timestamp, frame.signature);
        finish(null);
      } catch {
        finish("Authentication failed");
      }
    };
    const timer = setTimeout(() => finish("Authentication timeout"), timeoutMs);

    ws.on("message", onMessage);
    ws.on("close", onClose);
    ws.send(JSON.stringify({ type: "auth_challenge", challenge, expires_in_ms: timeoutMs }));
  });
}

export function createWsConnectionHandler(deps: WsConnectionDeps) {
  const { authService, delivery, messageLimits, inflightCounter, presence, maxMessageBytes } = deps;
  const authTimeoutMs = deps.authTimeoutMs ?? DEFAULT_WS_AUTH_TIMEOUT_MS;
  const connectionCounts = new Map<string, number>();

  async function handle(
    ws: WebSocket,
    req: http.IncomingMessage,
    ip: string,
    traceId: string
  ): Promise<void> {
    if (await isWsIpRateLimited(ip)) {
      logger.warn({ traceId, ip }, "WebSocket rate limit exceeded");
      ws.close(CLOSE_POLICY_VIOLATION, "Rate limit exceeded");
      return;
    }
    if (ws.readyState !== WebSocket.OPEN) return;

    const address = new URL(req.url ?? "/", "http://localhost").searchParams.get("address");
    if (!address) {
      ws.close(CLOSE_POLICY_VIOLATION, "Missing required query param: address");
      return;
    }

    let failure: string | null;
    try {
      failure = await authenticate(ws, address, authService, authTimeoutMs);
    } catch {
      failure = "Invalid address";
    }
    if (failure) {
      logger.warn({ traceId, ip, address, reason: failure }, "WebSocket authentication failed");
      ws.close(CLOSE_POLICY_VIOLATION, failure);
      return;
    }

    if (await isWsAddressRateLimited(address)) {
      logger.warn({ traceId, ip, address }, "WebSocket address reconnect rate limit exceeded");
      ws.close(CLOSE_POLICY_VIOLATION, "Reconnect rate limit exceeded for address");
      return;
    }

    if (ws.readyState !== WebSocket.OPEN) return;
    const count = connectionCounts.get(address) ?? 0;
    if (count >= MAX_CONNECTIONS_PER_ADDRESS) {
      logger.warn({ traceId, address, count }, "WebSocket connection limit reached");
      ws.close(CLOSE_POLICY_VIOLATION, "Maximum connections per address reached");
      return;
    }
    connectionCounts.set(address, count + 1);

    ws.send(JSON.stringify({ type: "auth_ok", address, trace_id: traceId }));
    registerWsClient(
      address,
      ws,
      inflightCounter,
      maxMessageBytes,
      new ConnectionMessageLimiter(messageLimits),
      traceId
    );
    ws.on("close", () => {
      const remaining = (connectionCounts.get(address) ?? 1) - 1;
      if (remaining > 0) connectionCounts.set(address, remaining);
      else connectionCounts.delete(address);
      void presence.disconnected(address);
      logger.info({ traceId, address, ip }, "WebSocket client disconnected");
    });
    void delivery.flush(address, traceId);
    void presence.connected(address);

    logger.info({ traceId, address, ip, connections: count + 1 }, "WebSocket client connected");
  }

  return (ws: WebSocket, req: http.IncomingMessage): void => {
    const ip = getClientIp(req);
    const traceId = resolveTraceId(req.headers["x-trace-id"], req.headers["x-request-id"]);
    ws.on("error", (err) => logger.warn({ traceId, err, ip }, "WebSocket client error"));
    handle(ws, req, ip, traceId).catch((err) => {
      logger.error({ traceId, err, ip }, "WebSocket connection handler failed");
      ws.close(1011, "Internal error");
    });
  };
}
