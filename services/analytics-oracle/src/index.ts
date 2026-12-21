import { Pool } from "pg";
import { Keypair, rpc as StellarRpc } from "@stellar/stellar-sdk";
import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha512";
import { encodeReport } from "./codec.js";
import { Signer } from "./signer.js";
import { fetchCreatorStats } from "./db.js";
import { submitAttestation } from "./submitter.js";
import { AnalyticsReport, SignedAttestation } from "./types.js";
import { logger } from "./logger.js";
import { initRateLimiter } from "./middleware/rate-limiter.js";
import { loadRateLimitConfig, dbPoolConfig } from "./config.js";
import { attachPoolMonitoring } from "./db-pool-monitor.js";
import { AttestationCache } from "./attestation-cache.js";
import { createKeystore, Keystore } from "./secrets.js";
import { createOracleApp } from "./app.js";

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env: ${name}`);
  return v;
}

// Validate the rate-limiting environment before anything else binds a port:
// this throws when NODE_ENV=production and no shared Redis store is
// configured, so a scaled deployment can never boot with per-replica limits.
loadRateLimitConfig();

const DATABASE_URL = requireEnv("DATABASE_URL");
const SOROBAN_RPC_URL = requireEnv("SOROBAN_RPC_URL");
const CONTRACT_ID = requireEnv("CONTRACT_ID");
const ORACLE_NAME = process.env["ORACLE_NAME"] ?? "default";
const WINDOW_LEDGERS = BigInt(process.env["WINDOW_LEDGERS"] ?? "1000");
const PORT = parseInt(process.env["PORT"] ?? "4000", 10);
const NETWORK_PASSPHRASE = process.env["NETWORK_PASSPHRASE"] ?? "Test SDF Network ; September 2015";
const ATTESTATION_CACHE_MAX_SIZE = (() => {
  const val = parseInt(process.env["ATTESTATION_CACHE_MAX_SIZE"] ?? "10000", 10);
  if (isNaN(val)) throw new Error("ATTESTATION_CACHE_MAX_SIZE must be a valid number");
  return val;
})();
const ATTESTATION_CACHE_TTL_MS = (() => {
  const val = parseInt(process.env["ATTESTATION_CACHE_TTL_MS"] ?? "3600000", 10);
  if (isNaN(val)) throw new Error("ATTESTATION_CACHE_TTL_MS must be a valid number");
  return val;
})();
const ATTESTATION_CACHE_STATS_INTERVAL_MS = (() => {
  const val = parseInt(process.env["ATTESTATION_CACHE_STATS_INTERVAL_MS"] ?? "300000", 10);
  if (isNaN(val)) throw new Error("ATTESTATION_CACHE_STATS_INTERVAL_MS must be a valid number");
  return val;
})();
const SHUTDOWN_DRAIN_TIMEOUT_MS = parseInt(process.env["SHUTDOWN_DRAIN_TIMEOUT_MS"] ?? "30000", 10);

// Load the signing key from the configured secrets backend (a mounted secret
// file, or — for local dev only — an env var). The raw bytes are handed to the
// Signer and immediately zeroed on the heap, so they do not persist in memory.
const keystore: Keystore = createKeystore();
const oracleSeed = keystore.loadSeed();
const oracleSigner = new Signer(oracleSeed);
keystore.zeroise();

const db = new Pool({
  connectionString: DATABASE_URL,
  max: dbPoolConfig.max,
  idleTimeoutMillis: dbPoolConfig.idleTimeoutMillis,
  connectionTimeoutMillis: dbPoolConfig.connectionTimeoutMillis,
});
// pool.on('error') is required: pg.Pool emits it when an idle client dies,
// and an 'error' event with no listener crashes the process (issue #888).
attachPoolMonitoring(db, {
  logger,
  serviceName: "analytics-oracle",
  statsIntervalMs: dbPoolConfig.statsIntervalMs,
});

/** Shared rpc.Server instance — created once at startup and reused for all
 *  Soroban RPC calls (ledger polling + attestation submission). */
const rpcServer = new StellarRpc.Server(SOROBAN_RPC_URL);

const attestationCache = new AttestationCache<SignedAttestation>({
  maxSize: ATTESTATION_CACHE_MAX_SIZE,
  ttlMs: ATTESTATION_CACHE_TTL_MS,
  statsIntervalMs: ATTESTATION_CACHE_STATS_INTERVAL_MS,
});

// Bind the cache to the current signer key. If the key rotates (reload of the
// signing key), calling setSignerId again with the new fingerprint clears every
// cached signature produced under the previous key.
const signerId = oracleSigner.fingerprint();
attestationCache.setSignerId(signerId);
oracleSigner.onRotate((fingerprint) => {
  attestationCache.setSignerId(fingerprint);
});

let lastWindowEnd = BigInt(0);

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
    }
  }
}

async function runWindow(windowStart: bigint, windowEnd: bigint): Promise<void> {
  logger.info(
    { windowStart: windowStart.toString(), windowEnd: windowEnd.toString() },
    "Computing analytics for ledger window"
  );

  const stats = await fetchCreatorStats(db, windowStart, windowEnd);
  if (stats.length === 0) {
    logger.info(
      { windowStart: windowStart.toString(), windowEnd: windowEnd.toString() },
      "No active creators in window, skipping"
    );
    return;
  }

  // Creators whose submission failed. A window that could not be fully
  // attested is NOT treated as processed: runWindow rethrows at the end so
  // scheduleLoop retries the window instead of advancing lastWindowEnd past a
  // creator that was never confirmed on chain (#1536).
  const failedCreators: string[] = [];

  for (const s of stats) {
    try {
      let creatorBytes: Uint8Array;
      try {
        creatorBytes = Keypair.fromPublicKey(s.creatorAddress).rawPublicKey();
      } catch {
        logger.warn({ creatorAddress: s.creatorAddress }, "Skipping invalid address");
        continue;
      }

      const report: AnalyticsReport = {
        version: 1,
        creator: creatorBytes,
        windowStart,
        windowEnd,
        totalTips: s.totalTips,
        postCount: s.postCount,
        followerDelta: s.followerDelta,
        uniqueTippers: s.uniqueTippers,
      };

      const reportCbor = encodeReport(report);
      const { signature, reportHash } = oracleSigner.signReport(reportCbor);

      // Audit log: every signing includes the public-key fingerprint and the
      // ledger window, never the private key material.
      logger.info(
        {
          fingerprint: oracleSigner.fingerprint(),
          creatorAddress: s.creatorAddress,
          windowStart: windowStart.toString(),
          windowEnd: windowEnd.toString(),
          reportHash: reportHash.toString("hex"),
        },
        "Attestation signed"
      );

      let txHash: string;
      try {
        txHash = await submitAttestation(
          rpcServer,
          NETWORK_PASSPHRASE,
          CONTRACT_ID,
          ORACLE_NAME,
          reportCbor,
          signature,
          oracleSigner.keypair(),
          s.creatorAddress,
          windowStart,
          windowEnd
        );
        logger.info({ creatorAddress: s.creatorAddress, txHash }, "Creator attested");
      } catch (err) {
        logger.error({ creatorAddress: s.creatorAddress, err }, "Attestation submission failed");
        failedCreators.push(s.creatorAddress);
        continue;
      }

      attestationCache.set(s.creatorAddress, {
        oracleName: ORACLE_NAME,
        signerKey: oracleSigner.fingerprint(),
        keyVersion: oracleSigner.keyVersion,
        rotationEpoch: oracleSigner.rotationEpoch,
        reportCbor,
        reportHash: reportHash.toString("hex"),
        signature,
        txHash,
        report,
        submittedAt: Date.now(),
      });
    } catch (err) {
      logger.error({ creatorAddress: s.creatorAddress, err }, "Error processing creator stats");
      failedCreators.push(s.creatorAddress);
      continue;
    }
  }

  if (failedCreators.length > 0) {
    throw new Error(
      `Window ${windowStart.toString()}..${windowEnd.toString()}: ${failedCreators.length} creator(s) failed to submit a confirmed attestation: ${failedCreators.join(", ")}`
    );
  }
}

async function submitManualAttestation(
  creatorAddress: string,
  windowStart: bigint,
  windowEnd: bigint
): Promise<string> {
  const stats = await fetchCreatorStats(db, windowStart, windowEnd);
  const creatorStats = stats.find((row) => row.creatorAddress === creatorAddress);
  if (!creatorStats) {
    throw Object.assign(new Error("Creator has no analytics in the requested window"), {
      code: "CREATOR_NOT_FOUND",
    });
  }

  const report: AnalyticsReport = {
    version: 1,
    creator: Keypair.fromPublicKey(creatorAddress).rawPublicKey(),
    windowStart,
    windowEnd,
    totalTips: creatorStats.totalTips,
    postCount: creatorStats.postCount,
    followerDelta: creatorStats.followerDelta,
    uniqueTippers: creatorStats.uniqueTippers,
  };
  const reportCbor = encodeReport(report);
  const { signature, reportHash } = oracleSigner.signReport(reportCbor);
  const txHash = await submitAttestation(
    rpcServer,
    NETWORK_PASSPHRASE,
    CONTRACT_ID,
    ORACLE_NAME,
    reportCbor,
    signature,
    oracleSigner.keypair(),
    creatorAddress,
    windowStart,
    windowEnd
  );

  attestationCache.set(creatorAddress, {
    oracleName: ORACLE_NAME,
    signerKey: oracleSigner.fingerprint(),
    keyVersion: oracleSigner.keyVersion,
    rotationEpoch: oracleSigner.rotationEpoch,
    reportCbor,
    reportHash: reportHash.toString("hex"),
    signature,
    txHash,
    report,
    submittedAt: Date.now(),
  });
  logger.info(
    {
      creatorAddress,
      windowStart: windowStart.toString(),
      windowEnd: windowEnd.toString(),
      txHash,
    },
    "Manual creator attestation submitted"
  );
  return txHash;
}

async function scheduleLoop(currentLedger: bigint): Promise<void> {
  const windowStart =
    lastWindowEnd === BigInt(0) ? currentLedger - WINDOW_LEDGERS : lastWindowEnd + BigInt(1);
  const windowEnd = currentLedger;

  if (windowEnd <= windowStart) {
    return;
  }

  const MAX_RETRIES = 3;
  let attempt = 0;
  let success = false;
  let lastError: unknown;

  while (attempt < MAX_RETRIES && !success) {
    attempt++;
    try {
      // Window-start invalidation: cached attestations reference the *previous*
      // report window, which is now closed. Drop them so a stale attestation is
      // never served once the oracle begins covering the new window.
      attestationCache.beginWindow(windowStart, windowEnd);
      await runWindow(windowStart, windowEnd);
      success = true;
    } catch (err) {
      lastError = err;
      logger.warn(
        {
          attempt,
          maxRetries: MAX_RETRIES,
          windowStart: windowStart.toString(),
          windowEnd: windowEnd.toString(),
          err,
        },
        "Window processing failed, retrying"
      );
      if (attempt < MAX_RETRIES) {
        const backoffMs = Math.pow(2, attempt - 1) * 100;
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }

  if (success) {
    lastWindowEnd = windowEnd;
  } else {
    logger.error(
      { windowStart: windowStart.toString(), windowEnd: windowEnd.toString(), err: lastError },
      "Window processing failed after retries; lastWindowEnd not advanced"
    );
    throw lastError;
  }
}

const startTime = Date.now();

let started = false;
let startedAt: string | null = null;
let shuttingDown = false;

function markStarted(): void {
  if (started) return;
  started = true;
  startedAt = new Date().toISOString();
}

const app = createOracleApp({
  db,
  rpcUrl: SOROBAN_RPC_URL,
  startTime,
  isStarted: () => started,
  startedAt: () => startedAt,
  isShuttingDown: () => shuttingDown,
  attestationCache,
  signer: oracleSigner,
  keystore,
  submitManualAttestation,
});

async function main(): Promise<void> {
  const stellarAddress = oracleSigner.stellarPublicKey();
  logger.info(
    {
      pubkeyHex: oracleSigner.fingerprint(),
      stellarAddress,
      contractId: CONTRACT_ID,
      windowLedgers: WINDOW_LEDGERS.toString(),
      cacheMaxSize: ATTESTATION_CACHE_MAX_SIZE,
      cacheTtlMs: ATTESTATION_CACHE_TTL_MS,
      keySource: keystore.source,
    },
    "Oracle starting"
  );

  // Initialise rate limiter (upgrades to Redis store when REDIS_URL is set).
  await initRateLimiter();

  const httpServer = app.listen(PORT, () => {
    logger.info({ port: PORT }, "Oracle API listening");
    markStarted();
  });

  let pollInterval: ReturnType<typeof setInterval> | null = null;
  // Promise for the window tick currently in flight, so shutdown can wait for
  // in-progress attestation submissions to complete before closing resources.
  let currentTick: Promise<void> = Promise.resolve();

  async function gracefulShutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(
      { signal, drainTimeoutMs: SHUTDOWN_DRAIN_TIMEOUT_MS },
      "Oracle shutting down — failing readiness probe"
    );

    // Force-exit if draining takes longer than the configured timeout.
    const forceExitTimer = setTimeout(() => {
      logger.error(
        { drainTimeoutMs: SHUTDOWN_DRAIN_TIMEOUT_MS },
        "Drain timeout exceeded — forcing exit"
      );
      process.exit(1);
    }, SHUTDOWN_DRAIN_TIMEOUT_MS);
    forceExitTimer.unref();

    try {
      // 1. Stop scheduling new window ticks and cache stats logging.
      attestationCache.stopStatsLogging();
      if (pollInterval !== null) {
        clearInterval(pollInterval);
        pollInterval = null;
      }

      // 2. Stop accepting new HTTP connections and drain existing ones.
      const httpClosed = new Promise<void>((resolve) => {
        httpServer.close((err) => {
          if (err) logger.warn({ err }, "Error while closing HTTP server");
          resolve();
        });
      });

      // 3. Wait for the in-flight window tick (attestation submissions) to
      //    finish. tick() handles its own errors, but guard anyway.
      await currentTick.catch(() => undefined);
      logger.info("In-flight window tick completed");

      await httpClosed;
      logger.info("HTTP server closed");

      // 4. Close the PostgreSQL pool once nothing can issue new queries.
      await db.end();
      logger.info("PostgreSQL pool closed");

      // 5. Zero the private key off the heap before exiting.
      oracleSigner.dispose();
      keystore.zeroise();

      clearTimeout(forceExitTimer);
      logger.info({ signal }, "Graceful shutdown complete");
      process.exit(0);
    } catch (err) {
      logger.error({ err }, "Error during graceful shutdown");
      process.exit(1);
    }
  }
  process.on("SIGTERM", () => void gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => void gracefulShutdown("SIGINT"));

  const pollMs = Number(WINDOW_LEDGERS) * 5_000;
  logger.info({ pollIntervalMs: pollMs }, "Oracle polling interval set");

  // Periodically sweep stale TTL entries so memory is reclaimed even for
  // creators that are never queried again after their attestation is stored.
  // Run every quarter of the TTL (minimum every 5 minutes).
  const purgeIntervalMs = Math.max(ATTESTATION_CACHE_TTL_MS / 4, 5 * 60 * 1000);
  setInterval(() => {
    const evicted = attestationCache.purgeExpired();
    if (evicted > 0) {
      logger.info({ evicted, ...attestationCache.getStats() }, "Attestation cache TTL sweep");
    }
  }, purgeIntervalMs).unref(); // unref so the timer does not prevent clean shutdown

  const tick = async () => {
    try {
      const info = await rpcServer.getLatestLedger();
      await scheduleLoop(BigInt(info.sequence));
    } catch (err) {
      logger.error({ err }, "Oracle tick error");
    }
  };

  // Track the running tick so gracefulShutdown can await its completion.
  const runTick = (): Promise<void> => {
    if (shuttingDown) return currentTick;
    currentTick = tick();
    return currentTick;
  };

  await runTick();
  pollInterval = setInterval(() => void runTick(), pollMs);
}

main().catch((err) => {
  logger.error({ err }, "Oracle fatal error");
  keystore.zeroise();
  oracleSigner.dispose();
  process.exit(1);
});

// ── Daily creator stats job ───────────────────────────────────────────────
//
// Runs once per day (configurable cron schedule, default 00:00 UTC) to
// aggregate tips from the past 24 hours per creator and submit a
// Soroban `update_creator_stats` transaction.
//
// Environment variables:
//   DAILY_STATS_CRON — cron expression (e.g. "0 0 * * *") or "off" to disable.
//   DAILY_STATS_INTERVAL_MS — polling interval in ms when not using cron.

function isCronEnabled(): boolean {
  const cron = process.env["DAILY_STATS_CRON"] ?? "0 0 * * *";
  return cron !== "off";
}

function getCronExpression(): string {
  return process.env["DAILY_STATS_CRON"] ?? "0 0 * * *";
}

async function runDailyStatsJob(): Promise<void> {
  const cron = getCronExpression();
  if (cron === "off") {
    logger.info("Daily stats job is disabled via DAILY_STATS_CRON=off");
    return;
  }
  logger.info({ cron }, "Running daily creator stats job");

  try {
    // Fetch all creators from the posts table
    const { rows: allCreators } = await db.query<
      { author: string; post_count: number }
    >(`SELECT DISTINCT author FROM posts WHERE deleted_at IS NULL`);

  const creatorAddresses: string[] = allCreators.map((r) => r.author);

  // For each creator, aggregate tips from the past 24 hours
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const creatorUpdates: Array<{
    creatorAddress: string;
    tipsReceived: string;
    tipCount: number;
  }> = [];

  for (const creatorAddress of creatorAddresses) {
    const { rows } = await db.query<
      { total: string; count: string }
    >(
      `SELECT
         COALESCE(SUM(t.amount), 0) AS total,
         COUNT(t.id) AS count
       FROM tips t
       JOIN posts p ON p.id = t.post_id
       WHERE p.author = $1
         AND p.deleted_at IS NULL
         AND t.created_at >= $2`,
      [creatorAddress, twentyFourHoursAgo]
    );

    const totalTips = rows[0]?.total ?? "0";
    const tipCount = Number(rows[0]?.count ?? "0");

    creatorUpdates.push({
      creatorAddress,
      tipsReceived: totalTips,
      tipCount,
    });
  }

  // Submit daily stats for each creator via Soroban
  for (const update of creatorUpdates) {
    try {
      const windowEndMs = BigInt(Date.now());
      const windowStartMs = BigInt(twentyFourHoursAgo.getTime());
      const report: AnalyticsReport = {
        version: 1,
        creator: Keypair.fromPublicKey(update.creatorAddress).rawPublicKey(),
        windowStart: windowStartMs,
        windowEnd: windowEndMs,
        totalTips: BigInt(update.tipsReceived),
        postCount: BigInt(0),
        followerDelta: BigInt(0),
        uniqueTippers: update.tipCount,
      };

      const reportCbor = encodeReport(report);
      const { signature } = oracleSigner.signReport(reportCbor);

      const txHash = await submitAttestation(
        rpcServer,
        NETWORK_PASSPHRASE,
        CONTRACT_ID,
        ORACLE_NAME,
        reportCbor,
        signature,
        oracleSigner.keypair(),
        update.creatorAddress,
        windowStartMs,
        windowEndMs
      );

      logger.info(
        {
          creatorAddress: update.creatorAddress,
          txHash,
          tipsReceived: update.tipsReceived,
        },
        "Daily creator stats attestation submitted"
      );
    } catch (err) {
      logger.error(
        {
          creatorAddress: update.creatorAddress,
          err,
        },
        "Daily creator stats attestation submission failed"
      );
    }
  }

  logger.info("Daily creator stats job completed");
  } catch (err) {
    logger.error({ err }, "Daily creator stats job failed");
  }
}

// ── Start daily stats job on server boot ──────────────────────────────────
if (isCronEnabled()) {
  const cron = getCronExpression();
  logger.info({ cron }, "Daily stats job enabled; will run on schedule");

  // Simple polling-based scheduler when cron is used as an expression for
  // next-run calculation (full cron libraries would require additional deps).
  // For now, run immediately then re-queue based on the cron expression.
  void runDailyStatsJob();

  // Set up interval: 24h in ms, adjusted if a specific cron is provided.
  // A proper cron parser would go here; 24h is the fallback.
  const intervalMs = parseInt(
    process.env["DAILY_STATS_INTERVAL_MS"] ?? String(24 * 60 * 60 * 1000),
    10
  );
  setInterval(() => {
    void runDailyStatsJob().catch((innerErr) => {
      logger.error({ err: innerErr }, "Daily stats job iteration failed");
    });
  }, intervalMs).unref();
} else {
  logger.info("Daily stats job disabled (DAILY_STATS_CRON not set or set to 'off')");
}
