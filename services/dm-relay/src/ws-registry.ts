import { WebSocket } from "ws";
import { logger } from "./logger";

/**
 * How long a socket may take to accept one frame. A peer that cannot take a
 * write for this long is treated as gone, so it cannot stall later deliveries.
 */
export const SEND_TIMEOUT_MS = 10_000;

/** Open, authenticated sockets by Stellar address. Process-local. */
const clients = new Map<string, Set<WebSocket>>();

export function addClient(address: string, ws: WebSocket): void {
  const sockets = clients.get(address) ?? new Set<WebSocket>();
  sockets.add(ws);
  clients.set(address, sockets);
}

export function removeClient(address: string, ws: WebSocket): void {
  const sockets = clients.get(address);
  if (!sockets) return;
  sockets.delete(ws);
  if (sockets.size === 0) clients.delete(address);
}

function openSockets(address: string): WebSocket[] {
  return [...(clients.get(address) ?? [])].filter((ws) => ws.readyState === WebSocket.OPEN);
}

export function isOnline(address: string): boolean {
  return openSockets(address).length > 0;
}

/** Send one JSON frame. Resolves to whether the socket accepted it; never rejects. */
export function sendFrame(ws: WebSocket, payload: object): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (ws.readyState !== WebSocket.OPEN) {
      resolve(false);
      return;
    }

    const timer = setTimeout(() => {
      logger.warn("WebSocket send timed out, terminating socket");
      ws.terminate();
      resolve(false);
    }, SEND_TIMEOUT_MS);
    timer.unref();

    try {
      ws.send(JSON.stringify(payload), (err) => {
        clearTimeout(timer);
        if (err) logger.warn({ err }, "WebSocket send error");
        resolve(!err);
      });
    } catch (err) {
      clearTimeout(timer);
      logger.warn({ err }, "Synchronous WebSocket send error");
      resolve(false);
    }
  });
}

/** Send to every open socket of `address`. Resolves to how many accepted the frame. */
export async function pushToAddress(address: string, payload: object): Promise<number> {
  const results = await Promise.all(openSockets(address).map((ws) => sendFrame(ws, payload)));
  return results.filter(Boolean).length;
}
