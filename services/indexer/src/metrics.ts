/**
 * Small dependency-free metrics primitives used by the indexer.
 *
 * The service intentionally avoids a runtime metrics dependency in the core
 * pipeline. These counters and gauges expose Prometheus text while keeping
 * unit tests deterministic and lightweight.
 */

export class Counter {
  private value = 0;

  constructor(
    readonly name: string,
    readonly help: string
  ) {}

  inc(amount = 1): void {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error("Counter increments must be finite and non-negative");
    }
    this.value += amount;
  }

  getValue(): number {
    return this.value;
  }

  reset(): void {
    this.value = 0;
  }

  toPrometheus(): string {
    return [
      `# HELP ${this.name} ${this.help}`,
      `# TYPE ${this.name} counter`,
      `${this.name} ${this.value}`,
      "",
    ].join("\n");
  }
}

export class Gauge {
  private value = 0;

  constructor(
    readonly name: string,
    readonly help: string
  ) {}

  set(value: number): void {
    if (!Number.isFinite(value)) {
      throw new Error("Gauge value must be finite");
    }
    this.value = value;
  }

  inc(amount = 1): void {
    if (!Number.isFinite(amount)) {
      throw new Error("Gauge increment must be finite");
    }
    this.value += amount;
  }

  dec(amount = 1): void {
    if (!Number.isFinite(amount)) {
      throw new Error("Gauge decrement must be finite");
    }
    this.value = Math.max(0, this.value - amount);
  }

  getValue(): number {
    return this.value;
  }

  reset(): void {
    this.value = 0;
  }

  toPrometheus(): string {
    return [
      `# HELP ${this.name} ${this.help}`,
      `# TYPE ${this.name} gauge`,
      `${this.name} ${this.value}`,
      "",
    ].join("\n");
  }
}

export const eventsProcessedTotal = new Counter(
  "indexer_events_processed_total",
  "Total number of events processed by the indexer pipeline"
);

export const eventsFailedTotal = new Counter(
  "indexer_events_failed_total",
  "Total number of events that failed processing in the indexer pipeline"
);

export const pipelineLagMs = new Gauge(
  "indexer_pipeline_lag_ms",
  "Current indexer pipeline processing lag in milliseconds"
);

export const dbPoolSize = new Gauge(
  "indexer_db_pool_size",
  "Current total number of clients in the PostgreSQL connection pool"
);

export const wsConnections = new Gauge(
  "indexer_ws_connections",
  "Current number of active WebSocket connections"
);

export const serializationRetriesTotal = new Counter(
  "serialization_retries_total",
  "Number of PostgreSQL serialization or deadlock retries"
);

export const scoreRefreshDeferredTotal = new Counter(
  "score_refresh_deferred_total",
  "Number of post_scores materialized-view refreshes deferred (active concurrent refresh or lock contention)"
);

export const streamCircuitTripsTotal = new Counter(
  "stream_circuit_trips_total",
  "Number of times the event stream circuit breaker opened"
);
export const notificationPushFailuresTotal = new Counter(
  "notification_push_failures_total",
  "Number of failed push delivery attempts"
);
export const notificationPushRetriesTotal = new Counter(
  "notification_push_retries_total",
  "Number of push delivery retries"
);
export const followCountDriftTotal = new Counter(
  "follow_count_drift_total",
  "Number of profiles whose indexed follow count differs from follows"
);

export const notificationsPrunedTotal = new Counter(
  "notifications_pruned_total",
  "Number of sent_notification rows deleted by the retention job"
);

export const deadLetterEventsTotal = new Counter(
  "dead_letter_events_total",
  "Number of events routed to the dead-letter queue"
);

// ── Ingest health (issue #2042) ───────────────────────────────────────────────

export const eventsIngestedTotal = new Counter(
  "indexer_events_ingested_total",
  "Total number of contract events fetched from RPC and handed to the ingest pipeline"
);

export const eventParseFailuresTotal = new Counter(
  "indexer_event_parse_failures_total",
  "Total number of contract events that could not be parsed (malformed payloads routed to the dead-letter queue)"
);

export const cursorLedger = new Gauge(
  "indexer_cursor_ledger",
  "Highest ledger sequence the indexer has fully processed and committed"
);

export const tipLedger = new Gauge(
  "indexer_tip_ledger",
  "Latest ledger sequence reported by the Stellar RPC (network tip)"
);

export const ingestLagLedgers = new Gauge(
  "indexer_ingest_lag_ledgers",
  "Ledgers between the RPC tip and the committed cursor (tip - cursor, floored at 0)"
);

/**
 * Record ingest progress and recompute the cursor-vs-tip lag gauge.
 *
 * Either side may be reported on its own: the stream loop learns the tip from
 * every RPC page and the cursor only after a batch commits. Values that would
 * move a gauge backwards are ignored (an RPC node behind a load balancer can
 * briefly report an older tip), and lag is only computed once both sides are
 * known so a fresh process does not report a spurious multi-million lag.
 */
export function recordLedgerProgress(progress: { cursor?: number; tip?: number }): void {
  const { cursor, tip } = progress;
  if (typeof cursor === "number" && Number.isFinite(cursor) && cursor > cursorLedger.getValue()) {
    cursorLedger.set(cursor);
    streamHealth.lastIngestedLedger = cursor;
  }
  if (typeof tip === "number" && Number.isFinite(tip) && tip > tipLedger.getValue()) {
    tipLedger.set(tip);
  }
  const knownCursor = cursorLedger.getValue();
  const knownTip = tipLedger.getValue();
  if (knownCursor > 0 && knownTip > 0) {
    ingestLagLedgers.set(Math.max(0, knownTip - knownCursor));
  }
}

/** Reset the ingest-progress gauges (tests and process restarts). */
export function resetLedgerProgress(): void {
  cursorLedger.reset();
  tipLedger.reset();
  ingestLagLedgers.reset();
}

export const processingLagMs = new Map<string, { total: number; count: number }>();

export function recordProcessingLag(eventType: string, lagMs: number): void {
  if (!processingLagMs.has(eventType)) {
    processingLagMs.set(eventType, { total: 0, count: 0 });
  }
  const stats = processingLagMs.get(eventType)!;
  stats.total += lagMs;
  stats.count += 1;
  pipelineLagMs.set(lagMs);
}

export const streamHealth = {
  started: false,
  open: false,
  circuitOpen: false,
  lastIngestedLedger: 0,
  lastBatchErrorAt: 0,
  batchErrors: 0,
  batches: 0,
  rawEventsBacklog: 0,
};

export interface MetricsSnapshotOverrides {
  dbPoolSize?: number;
  wsConnections?: number;
}

export function metricsText(overrides?: MetricsSnapshotOverrides): string {
  if (typeof overrides?.dbPoolSize === "number" && Number.isFinite(overrides.dbPoolSize)) {
    dbPoolSize.set(overrides.dbPoolSize);
  }
  if (typeof overrides?.wsConnections === "number" && Number.isFinite(overrides.wsConnections)) {
    wsConnections.set(overrides.wsConnections);
  }

  const lines = [
    eventsProcessedTotal,
    eventsFailedTotal,
    pipelineLagMs,
    dbPoolSize,
    wsConnections,
    serializationRetriesTotal,
    scoreRefreshDeferredTotal,
    streamCircuitTripsTotal,
    notificationPushFailuresTotal,
    notificationPushRetriesTotal,
    followCountDriftTotal,
    notificationsPrunedTotal,
    deadLetterEventsTotal,
    eventsIngestedTotal,
    eventParseFailuresTotal,
    cursorLedger,
    tipLedger,
    ingestLagLedgers,
  ].map((metric) => metric.toPrometheus());

  for (const [eventType, stats] of processingLagMs.entries()) {
    const avgLag = stats.count > 0 ? stats.total / stats.count : 0;
    const name = `processing_lag_ms_${sanitizeMetricName(eventType)}`;
    lines.push(
      `# HELP ${name} Average processing lag for ${escapeHelp(eventType)} events\n`,
      `# TYPE ${name} gauge\n`,
      `${name} ${avgLag}\n`
    );
  }

  lines.push(
    gaugeLine("indexer_stream_open", "1 while the event stream loop is running", streamHealth.open ? 1 : 0),
    gaugeLine(
      "indexer_last_ingested_ledger",
      "Last ledger committed by the ingest pipeline (same as indexer_cursor_ledger)",
      streamHealth.lastIngestedLedger
    ),
    gaugeLine(
      "indexer_raw_events_backlog",
      "Raw events awaiting domain processing",
      streamHealth.rawEventsBacklog
    ),
    gaugeLine(
      "indexer_batch_error_rate",
      "Fraction of stream batches that failed with a persistent error",
      streamHealth.batches ? streamHealth.batchErrors / streamHealth.batches : 0
    )
  );

  return lines.join("");
}

/**
 * Prometheus metric names must match `[a-zA-Z_:][a-zA-Z0-9_:]*`. Event types
 * come from contract topics, so anything else is folded to `_`.
 */
export function sanitizeMetricName(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_:]/g, "_");
  return /^[a-zA-Z_:]/.test(cleaned) ? cleaned : `_${cleaned}`;
}

function escapeHelp(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\n/g, "\\n");
}

function gaugeLine(name: string, help: string, value: number): string {
  return `# HELP ${name} ${help}\n# TYPE ${name} gauge\n${name} ${value}\n`;
}
