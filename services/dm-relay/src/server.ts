/**
 * DM Relay Server - Transport-only encrypted message relay for Linkora.
 *
 * This server never has access to plaintext message content. All messages
 * are end-to-end encrypted using X25519 + ChaCha20-Poly1305.
 */

import http from "http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import dotenv from "dotenv";
import { WebSocketServer } from "ws";
import { Database } from "./database";
import { AuthService } from "./auth";
import { CleanupService } from "./cleanup";
import { createRouter } from "./routes";
import { loadConfig } from "./config";
import {
  requestIdMiddleware,
  requestLoggerMiddleware,
  errorHandler,
  notFoundHandler,
  validateContentType,
} from "./middleware";
import { initRateLimiters, closeRateLimiters, getSharedRedisClient } from "./middleware/rateLimit";
import { createHealthRouter } from "./routes/health";
import { logger } from "./logger";
import { InflightCounter } from "./inflight-counter";
import { shutdownWebSocketServer } from "./ws-shutdown";
import { createWsConnectionHandler } from "./ws-connection";
import { WsMessageLimitSettings } from "./ws-message-limits";
import { MessageDelivery } from "./message-delivery";
import { InMemoryOfflineQueue, RedisOfflineQueue } from "./offline-queue";
import { PresenceTracker } from "./presence";

export { InflightCounter };

// Load environment variables
dotenv.config();

const SERVICE_VERSION = process.env.npm_package_version ?? "0.1.0";
const startTime = Date.now();

// Configuration
const config = loadConfig();

let started = false;
let startedAt: string | null = null;
let shuttingDown = false;

/**
 * How long (ms) to wait for in-flight WebSocket DB writes to finish before
 * forcing a pool close.  Defaults to 30 000 ms; override with the
 * SHUTDOWN_DRAIN_TIMEOUT_MS environment variable.
 */
const SHUTDOWN_DRAIN_TIMEOUT_MS = (() => {
  const raw = process.env.SHUTDOWN_DRAIN_TIMEOUT_MS;
  if (!raw) return 30_000;
  const parsed = parseInt(raw, 10);
  return isNaN(parsed) ? 30_000 : parsed;
})();

async function createApp() {
  const app = express();
  app.set("trust proxy", 1); // trust first proxy

  // Security middleware
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );

  // CORS configuration
  app.use(
    cors({
      origin: config.corsOrigin,
      methods: ["GET", "POST"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Idempotency-Key"],
      credentials: false, // No cookies/credentials needed
    })
  );

  // Body parsing
  app.use(express.json({ limit: "1mb" })); // Limit request size

  // Initialize database
  logger.info({ service: "dm-relay" }, "Connecting to database...");
  const database = new Database(config.databaseUrl);
  await database.init();

  // Initialize auth service
  const authService = new AuthService(config.maxTimestampSkew, config.stellarNetwork);

  // Initialize cleanup service
  const cleanupService = new CleanupService(
    database,
    config.messageTtlDays,
    config.idempotencyTtlHours
  );
  cleanupService.start();

  // Initialise rate limiters (upgrades to Redis store when REDIS_URL is set).
  await initRateLimiters();

  // Counter for work that is currently executing on behalf of a WebSocket
  // connection or a real-time delivery. The shutdown handler drains this before
  // closing the pool and Redis so nothing is abandoned mid-flight.
  const inflightCounter = new InflightCounter();

  // Buffer for offline recipients (#2079). Shares the limiters' Redis client.
  const retentionMs = config.messageTtlDays * 24 * 60 * 60 * 1000;
  const redis = getSharedRedisClient();
  const offlineQueue = redis
    ? new RedisOfflineQueue(redis, config.offlineQueueMaxPerConversation, retentionMs)
    : new InMemoryOfflineQueue(config.offlineQueueMaxPerConversation);
  const delivery = new MessageDelivery(
    offlineQueue,
    retentionMs,
    inflightCounter,
    config.deliveryRetry
  );

  const messageLimits = new WsMessageLimitSettings(
    config.wsMessageLimits,
    config.wsMessageLimitsFile
  );
  messageLimits.start();

  // Opt-in presence with privacy defaults (#2081). Backed by the same
  // database: the opt-in flag and the conversation-peer list both live in
  // Postgres, while online/offline state stays in memory and resets on
  // restart.
  const presence = new PresenceTracker(database);

  // Custom middleware
  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware);

  app.use(validateContentType);

  // API routes. Auth (message-signature for POST /messages, address-ownership
  // for GET /messages/:address) is applied per-route inside createRouter,
  // scoped to exactly the routes that need it — not via a global path-matching
  // middleware that could over-apply to unrelated routes such as health checks.
  app.use("/api", createRouter(database, authService, delivery));

  // ── Health endpoints ───────────────────────────────────────────────────────
  // Liveness / readiness / startup probes — see routes/health.ts for details.

  app.use(
    createHealthRouter({
      db: database,
      startTime,
      isStarted: () => started,
      startedAt: () => startedAt,
      isShuttingDown: () => shuttingDown,
    })
  );

  // Root info
  app.get("/", (_req, res) => {
    res.json({ service: "linkora-dm-relay", version: SERVICE_VERSION, status: "running" });
  });

  // Error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  // WebSocket server for real-time push to online recipients
  // Clients connect with ?address=<STELLAR_ADDRESS> and must sign a nonce
  // challenge before they are bound to that inbox — see ws-connection.ts.
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws",
    maxPayload: config.maxMessageBytes,
  });

  wss.on("error", (err: Error) => {
    logger.error({ err }, "WebSocket server error");
  });

  wss.on(
    "connection",
    createWsConnectionHandler({
      authService,
      delivery,
      messageLimits,
      inflightCounter,
      presence,
      maxMessageBytes: config.maxMessageBytes,
      authTimeoutMs: config.wsAuthTimeoutMs,
    })
  );

  // ── Graceful shutdown ──────────────────────────────────────────────────────
  //
  // Shutdown sequence:
  //   1. Stop accepting new HTTP requests (httpServer.close).
  //   2. Drain any in-flight DB writes that were already in progress when
  //      shutdown was triggered (bounded by SHUTDOWN_DRAIN_TIMEOUT_MS).
  //   3. Send every connected WebSocket client a 1001 close frame, then wait
  //      for wss.close(). `wss.close()` on its own never closes established
  //      sockets, so this step is what actually lets the callback fire.
  //   4. Tear down ancillary services and close the DB pool.
  //
  // A hard-kill timer (drain timeout + 5 s buffer) is armed immediately so
  // the process always exits even if something hangs.
  const gracefulShutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, "Starting graceful shutdown...");
    shuttingDown = true;

    // Hard-kill safety net — fires after drain window + 5 s buffer.
    const forceExitTimer = setTimeout(() => {
      logger.error(
        { drainTimeoutMs: SHUTDOWN_DRAIN_TIMEOUT_MS },
        "Shutdown timed out, forcing exit"
      );
      process.exit(1);
    }, SHUTDOWN_DRAIN_TIMEOUT_MS + 5_000);
    // Do not let this timer keep the event loop alive if everything drains
    // cleanly before it fires.
    forceExitTimer.unref();

    // 1. Stop accepting new HTTP requests.
    httpServer.close();

    // 2. Wait for any DB operations that were already in flight to finish,
    //    capped by the drain timeout. This runs before we wait on sockets so
    //    the drain window is spent productively rather than racing it against
    //    client disconnects.
    if (inflightCounter.value > 0) {
      logger.info(
        { inflight: inflightCounter.value },
        "Waiting for in-flight DB operations to complete..."
      );
      await Promise.race([
        inflightCounter.drain(),
        new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_DRAIN_TIMEOUT_MS)),
      ]);
      if (inflightCounter.value > 0) {
        logger.warn(
          { inflight: inflightCounter.value },
          "Drain timeout reached; some in-flight writes may have been abandoned"
        );
      } else {
        logger.info("All in-flight DB operations completed");
      }
    }

    // 3. Stop accepting new WebSocket connections and close the live ones so
    //    the close callback can actually fire.
    const connectedClients = wss.clients.size;
    if (connectedClients > 0) {
      logger.info({ connectedClients }, "Closing live WebSocket connections...");
    }
    await shutdownWebSocketServer(wss);
    logger.info("WebSocket server drained");

    // 4. Tear down ancillary services, then close the pool.
    cleanupService.stop();
    messageLimits.stop();
    await closeRateLimiters();
    await database.close();

    logger.info("Graceful shutdown completed");
    process.exit(0);
  };

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));

  return { app: httpServer, database, cleanupService, inflightCounter };
}

async function startServer() {
  try {
    const { app: httpServer } = await createApp();

    const server = httpServer.listen(config.port, () => {
      logger.info(
        { port: config.port, env: config.nodeEnv, ttlDays: config.messageTtlDays },
        "DM Relay service started"
      );
      started = true;
      startedAt = new Date().toISOString();
    });

    return server;
  } catch (error) {
    logger.error({ err: error }, "Failed to start server");
    process.exit(1);
  }
}

// Start server if this file is run directly
if (require.main === module) {
  startServer();
}

export { createApp, startServer };
