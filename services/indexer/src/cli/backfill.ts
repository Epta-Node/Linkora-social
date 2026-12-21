#!/usr/bin/env ts-node
/**
 * backfill CLI
 *
 * Ingests a range of historical ledgers using the event stream pipeline,
 * with resumable checkpoints every N ledgers and progress logging.
 *
 * Usage:
 *   ts-node src/cli/backfill.ts --from-ledger 1000 --to-ledger 2000
 *   ts-node src/cli/backfill.ts --from-ledger 1000 --to-ledger 2000 --checkpoint-interval 500
 *
 * The command will:
 *   1. Start from the given fromLedger and fetch events up to toLedger
 *   2. Process batches with the ingest pipeline
 *   3. Save checkpoints every checkpointInterval ledgers
 *   4. Log progress with estimated completion time
 *
 * The checkpoints are stored in the indexer_cursor table, so a re-run will
 * resume from the last committed cursor rather than starting over.
 */

import { Pool as PgPool } from "pg";
import { streamEvents, RawEvent, BatchProcessor } from "./stream";
import { IngestPipeline, IngestEvent } from "./pipeline";
import { GracefulShutdown } from "./graceful-shutdown";
import { loadConfig } from "./config";
import { logger } from "./logger";
import { InstrumentedPool } from "./instrumented-pool";
import { BackfillCoordinator } from "./services/backfill-coordinator";
import { BACKFILL_BATCH_SIZE, BACKFILL_RATE_LIMIT_MS, BACKFILL_MAX_DEPTH_LEDGERS, BACKFILL_ALERT_THRESHOLD, BACKFILL_CIRCUIT_BREAKER_MAX_FAILURES } from "./constants";

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}

function parseArgs(argv: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key?.startsWith("--") && argv[i + 1] && !argv[i + 1].startsWith("--")) {
      result[key.slice(2)] = argv[++i] ?? "";
    }
  }
  return result;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const fromLedger = args["from-ledger"] ? parseInt(args["from-ledger"], 10) : NaN;
  const toLedger = args["to-ledger"] ? parseInt(args["to-ledger"], 10) : NaN;
  const checkpointInterval = args["checkpoint-interval"] ? parseInt(args["checkpoint-interval"], 10) : 100;

  if (isNaN(fromLedger) || isNaN(toLedger)) {
    console.error("Usage: backfill --from-ledger <N> --to-ledger <M> [--checkpoint-interval <N>]");
    process.exit(1);
  }

  if (fromLedger > toLedger) {
    console.error("Error: --from-ledger must be less than or equal to --to-ledger");
    process.exit(1);
  }

  const cfg = loadConfig();

  const pgPool = new InstrumentedPool(5000, {
    connectionString: requireEnv("DATABASE_URL"),
    max: 20,
    min: 5,
    connectionTimeoutMillis: 20000,
    idleTimeoutMillis: 30000,
    statement_timeout: 60000,
    lock_timeout: 10000,
  });

  logger.info({ fromLedger, toLedger, checkpointInterval }, "Starting backfill operation");

  // Read the last committed cursor
  const pipeline = new IngestPipeline(pgPool, {
    streamId: cfg.contractId,
    bus: new (await import("./bus")).EventBus(),
    domainProcessor: await import("./domain-processor").then((m) => m.createDomainProcessor()),
    transactionIsolation: "read committed",
    serializationRetryAttempts: 3,
    sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    gracefulShutdown: new GracefulShutdown({
      httpServer: {} as any,
      pgPool: pgPool,
      wsHandle: {} as any,
      abortController: { abort: () => {} },
      scoreRefreshStop: () => {},
      detachNotificationDispatcher: () => {},
      shutdownTimeoutMs: 30000,
    }),
  });

  // Read the last cursor to determine the resume point
  const lastCursor = await pipeline.readCursor();
  const resumeLedger = Math.max(fromLedger, lastCursor + 1);

  if (resumeLedger > toLedger) {
    logger.info({ lastCursor, resumeLedger, toLedger }, "No ledgers to backfill — already up to date");
    console.log(`No ledgers to backfill — indexer is already up to date (last processed: ${lastCursor})`);
    process.exit(0);
  }

  logger.info({ resumeLedger, toLedger, checkpointInterval }, "Resuming backfill from last cursor");

  const totalLedgers = toLedger - resumeLedger + 1;
  let processedLedgers = 0;
  let startTime = Date.now();
  let lastCheckpoint = resumeLedger - checkpointInterval;

  // Create a signal for the stream
  const abortController = { abort: false };
  const signal = { aborted: false };
  const originalAbort = abortController.abort;
  abortController.abort = () => {
    abortController.abort = originalAbort;
    signal.aborted = true;
  };

  // Process ledgers in batches with checkpoints
  let currentLedger = resumeLedger;

  while (currentLedger <= toLedger && !signal.aborted) {
    const batchTo = Math.min(currentLedger + checkpointInterval - 1, toLedger);
    const batchSize = batchTo - currentLedger + 1;

    logger.info({ currentLedger, batchTo, batchSize, processedLedgers, totalLedgers }, "Fetching and processing batch");

    // Fetch events for the batch range
    const { events, latestLedger } = await streamEvents(
      {
        rpcUrl: requireEnv("STELLAR_RPC_URL"),
        contractId: cfg.contractId,
        startLedger: currentLedger,
        initialCursor: undefined,
        minPollMs: 100,
        maxPollMs: 5000,
        ratePerSec: 10,
        maxRetries: 5,
        backoffBaseMs: 250,
        backoffMaxMs: 10000,
        circuitBreakerThreshold: 10,
        circuitBreakerProbeIntervalMs: 30000,
        initialCursor: undefined,
        domain: undefined,
        domainCursorStore: undefined,
        backfillConfig: {
          maxDepthLedgers: BACKFILL_MAX_DEPTH_LEDGERS,
          alertThreshold: BACKFILL_ALERT_THRESHOLD,
          gapConfirmationLedgers: 100,
        },
        backfillCoordinator: new BackfillCoordinator(
          {
            maxDepthLedgers: BACKFILL_MAX_DEPTH_LEDGERS,
            alertThreshold: BACKFILL_ALERT_THRESHOLD,
            batchSize: checkpointInterval,
            rateLimitMs: BACKFILL_RATE_LIMIT_MS,
            circuitBreakerMaxFailures: BACKFILL_CIRCUIT_BREAKER_MAX_FAILURES,
          },
          async (from: number, to: number, processBatch: BatchProcessor, signal: AbortSignal) => {
            // Process events using the pipeline
            const events = await processBatch(from, to);
            // This is a simplified handler - in production would use the full pipeline
            return events.length;
          }
        ),
      },
      async (events: RawEvent[]): Promise<number> => {
        // Process the batch using the ingest pipeline
        if (events.length === 0) {
          return latestLedger;
        }
        const result = await pipeline.processBatch(events);
        return result.cursor;
      },
      {}
    );

    processedLedgers += events.length;
    const justCompleted = latestLedger - currentLedger + 1;
    currentLedger = latestLedger + 1;

    // Checkpoint: save progress and log
    if (currentLedger - lastCheckpoint >= checkpointInterval) {
      await pipeline.readCursor(); // Ensure cursor is updated
      const elapsed = Date.now() - startTime;
      const estimatedTotal = (elapsed / processedLedgers) * totalLedgers;
      const eta = new Date(Date.now() + estimatedTotal - elapsed).toISOString();

      logger.info({
        currentLedger,
        processedLedgers,
        totalLedgers,
        elapsedMs: elapsed,
        eta,
        checkpoint: currentLedger,
      }, "Backfill checkpoint progress");

      // Print progress to console
      const progressPct = Math.round((processedLedgers / totalLedgers) * 100);
      console.log(`Backfill progress: ${progressPct}% (${processedLedgers}/${totalLedgers} ledgers, ETA: ${eta})`);

      lastCheckpoint = currentLedger;
    }
  }

  // Final cursor read and summary
  const finalCursor = await pipeline.readCursor();
  const finalElapsed = Date.now() - startTime;
  const progressPct = Math.round((finalCursor - resumeLedger + 1) / totalLedgers * 100) || 100;

  logger.info({ finalCursor, progressPct, finalElapsed }, "Backfill complete");

  console.log(`\nBackfill complete!`);
  console.log(`  Processed: ${progressPct}% (${finalCursor - resumeLedger + 1}/${totalLedgers} ledgers)`);
  console.log(`  Final cursor: ${finalCursor}`);
  console.log(`  Elapsed time: ${Math.round(finalElapsed / 1000)} seconds`);

  await pgPool.end();

  if (progressPct >= 100) {
    process.exit(0);
  } else {
    console.error("Backfill did not complete fully");
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((err) => {
    logger.error({ error: err }, "Backfill failed");
    console.error("Backfill failed:", err);
    process.exit(1);
  });
}