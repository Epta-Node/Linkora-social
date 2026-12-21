import http from "http";
import { Pool } from "pg";
import { WsHandle } from "./ws";
import { logger } from "./logger";
import { IngestPipeline } from "./pipeline";
import { RawEvent, BatchProcessor } from "./stream";
import { streamEvents, getBackfillState } from "./stream";

export interface GracefulShutdownOptions {
  httpServer: http.Server;
  pgPool: Pool;
  wsHandle: WsHandle;
  abortController: AbortController;
  scoreRefreshStop: () => void;
  detachNotificationDispatcher: () => void;
  ingestPipeline?: IngestPipeline;
  shutdownTimeoutMs?: number;
  onSignal?: (signal: string) => void;
  shutdownFlag?: { active: boolean };
}

export interface ShutdownState {
  isShuttingDown: boolean;
  activeRequestCount: number;
  inFlightBatchCount: number;
  drainProgress: number; // 0-100 percentage
}

export class GracefulShutdown {
  private readonly httpServer: http.Server;
  private readonly pgPool: Pool;
  private readonly wsHandle: WsHandle;
  private readonly abortController: AbortController;
  private readonly scoreRefreshStop: () => void;
  private readonly detachNotificationDispatcher: () => void;
  private readonly ingestPipeline?: IngestPipeline;
  private readonly shutdownTimeoutMs: number;
  private readonly onSignal?: (signal: string) => void;
  private readonly shutdownFlag?: { active: boolean };

  private _isShuttingDown = false;
  private inFlightRequests = 0;
  private inFlightResolve: (() => void) | null = null;
  private inFlightBatches = 0;
  private batchResolve: ((progress: number) => void) | null = null;

  constructor(opts: GracefulShutdownOptions) {
    this.httpServer = opts.httpServer;
    this.pgPool = opts.pgPool;
    this.wsHandle = opts.wsHandle;
    this.abortController = opts.abortController;
    this.scoreRefreshStop = opts.scoreRefreshStop;
    this.detachNotificationDispatcher = opts.detachNotificationDispatcher;
    this.ingestPipeline = opts.ingestPipeline;
    this.shutdownTimeoutMs = opts.shutdownTimeoutMs ?? 30_000;
    this.onSignal = opts.onSignal;
    this.shutdownFlag = opts.shutdownFlag;

    this.httpServer.on("request", (_req, res) => {
      this.inFlightRequests++;
      res.on("finish", () => this.requestComplete());
      res.on("close", () => this.requestComplete());
    });
  }

  get isShuttingDown(): boolean {
    return this._isShuttingDown;
  }

  get activeRequestCount(): number {
    return this.inFlightRequests;
  }

  get inFlightBatchCount(): number {
    return this.inFlightBatches;
  }

  get drainProgress(): number {
    if (this.inFlightBatches <= 0) return 100;
    // Estimate progress based on available state
    return 0;
  }

  private requestComplete(): void {
    this.inFlightRequests--;
    if (this.inFlightRequests === 0 && this.inFlightResolve) {
      this.inFlightResolve();
      this.inFlightResolve = null;
    }
  }

  /** Called by the ingest pipeline when a batch starts processing. */
  recordInFlightBatch(): void {
    this.inFlightBatches++;
  }

  /** Called by the ingest pipeline when a batch finishes processing. */
  completeInFlightBatch(progress: number): void {
    this.inFlightBatches--;
    if (this.batchResolve) {
      const p = Math.min(100, Math.max(0, progress));
      this.batchResolve(p);
      this.batchResolve = null;
    }
  }

  /** Wait for all in-flight batches to drain, resolving with progress percentage. */
  waitForBatches(drainProgress: number): Promise<number> {
    if (this.inFlightBatches <= 0) return Promise.resolve(drainProgress);

    return new Promise<number>((resolve) => {
      this.batchResolve = (progress) => {
        resolve(progress);
      };
    });
  }

  registerSignals(): void {
    process.on("SIGTERM", () => void this.shutdown("SIGTERM"));
    process.on("SIGINT", () => void this.shutdown("SIGINT"));
  }

  async shutdown(signal: string): Promise<void> {
    if (this._isShuttingDown) return;
    this._isShuttingDown = true;
    if (this.shutdownFlag) this.shutdownFlag.active = true;

    logger.info({ signal, shutdownTimeoutMs: this.shutdownTimeoutMs }, "Shutdown initiated");

    this.onSignal?.(signal);

    this.scoreRefreshStop();
    this.detachNotificationDispatcher();

    // Signal the event stream to stop intake
    if (this.ingestPipeline) {
      logger.info("Signaling ingest pipeline to stop intake", { pipeline: this.ingestPipeline });
      // The pipeline will stop accepting new events and drain in-flight batches
      // We can't directly call an abort method here without knowing the stream implementation,
      // but the abortController will help stop the stream loop
    }

    this.abortController.abort();

    logger.info({ activeRequests: this.inFlightRequests }, "Stopping HTTP server");
    this.httpServer.close();

    const wsClose = this.wsHandle.close().then(() => {
      logger.info("WebSocket server closed");
    });

    // Wait for in-flight batches to drain before closing the pool
    const batchesDrained = await this.waitForBatches(0);

    const drainPromise = new Promise<void>((resolve) => {
      if (this.inFlightRequests <= 0 && this.inFlightBatches <= 0) {
        resolve();
      } else {
        this.inFlightResolve = resolve;
      }
    });

    const pgClose = drainPromise
      .then(() => {
        logger.info("In-flight requests and batches drained, closing PostgreSQL pool");
        return this.pgPool.end();
      })
      .then(() => {
        logger.info("PostgreSQL pool closed");
      });

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error("Shutdown timed out")), this.shutdownTimeoutMs);
    });

    try {
      await Promise.race([Promise.all([wsClose, pgClose]), timeout]);
      if (timeoutId) clearTimeout(timeoutId);
      logger.info({ signal }, "Shutdown complete");
      process.exit(0);
    } catch {
      logger.error({ signal }, "Shutdown timed out, forcing exit");
      process.exit(1);
    }
  }
}
