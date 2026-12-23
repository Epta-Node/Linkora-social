/**
 * WebSocket connection lifecycle: challenge, verify, then bind to an inbox (#2077).
 *
 *   client → connect /ws?address=G...
 *   server → { type: "auth_challenge", challenge, expires_in_ms }
 *   client → { type: "auth_response", signature }
 *   server → { type: "auth_ok", address }
 *
 * The nonce in the challenge belongs to one connection and is spent by the
 * first frame that answers it, right or wrong, so a captured response is
 * useless on any other connection.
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

/**
 * Challenge the client and wait for its answer. Resolves to null when the
 * signature is valid, otherwise to the reason to close the connection with.
 */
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

  async function handle(ws: WebSocket, req: http.IncomingMessage, ip: string): Promise<void> {
    // Rate limit per IP. Backed by the same Redis store as the HTTP limiters,
    // so the cap applies to the deployment as a whole rather than per replica.
    if (await isWsIpRateLimited(ip)) {
      logger.warn({ ip }, "WebSocket rate limit exceeded");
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
      logger.warn({ ip, address, reason: failure }, "WebSocket authentication failed");
      ws.close(CLOSE_POLICY_VIOLATION, failure);
      return;
    }

    // Checked only after the signature: otherwise anyone could use up an
    // address's reconnect budget and lock its owner out.
    if (await isWsAddressRateLimited(address)) {
      logger.warn({ ip, address }, "WebSocket address reconnect rate limit exceeded");
      ws.close(CLOSE_POLICY_VIOLATION, "Reconnect rate limit exceeded for address");
      return;
    }

    // No awaits from here to the "close" listener, so the count stays exact.
    if (ws.readyState !== WebSocket.OPEN) return;
    const count = connectionCounts.get(address) ?? 0;
    if (count >= MAX_CONNECTIONS_PER_ADDRESS) {
      logger.warn({ address, count }, "WebSocket connection limit reached");
      ws.close(CLOSE_POLICY_VIOLATION, "Maximum connections per address reached");
      return;
    }
    connectionCounts.set(address, count + 1);

    ws.send(JSON.stringify({ type: "auth_ok", address }));
    registerWsClient(
      address,
      ws,
      inflightCounter,
      maxMessageBytes,
      new ConnectionMessageLimiter(messageLimits)
    );
    ws.on("close", () => {
      const remaining = (connectionCounts.get(address) ?? 1) - 1;
      if (remaining > 0) connectionCounts.set(address, remaining);
      else connectionCounts.delete(address);
      // Emits the offline transition only when this was the address's last
      // socket and presence was opted in (#2081).
      void presence.disconnected(address);
      logger.info({ address, ip }, "WebSocket client disconnected");
    });
    void delivery.flush(address);
    // Emits the online transition only for the address's first socket and
    // only when presence is opted in (#2081).
    void presence.connected(address);

    logger.info({ address, ip, connections: count + 1 }, "WebSocket client connected");
  }

  return (ws: WebSocket, req: http.IncomingMessage): void => {
    const ip = getClientIp(req);
    // Without a listener, a protocol error (such as an oversized frame) from
    // any client, authenticated or not, would crash the process.
    ws.on("error", (err) => logger.warn({ err, ip }, "WebSocket client error"));
    handle(ws, req, ip).catch((err) => {
      logger.error({ err, ip }, "WebSocket connection handler failed");
      ws.close(1011, "Internal error");
    });
  };
}
