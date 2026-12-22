# Indexer Observability

How to tell whether the indexer is healthy: structured logs you can correlate
across the API and the ingest loop, and Prometheus metrics for ingest
throughput, failures and lag.

## Structured logs (#2041)

Every log line is one JSON object on stdout:

```json
{"level":"info","time":"2026-12-22T10:15:02.113Z","service":"indexer","component":"api","requestId":"5f0c…","method":"GET","path":"/api/feed","statusCode":200,"duration":41,"indexedLedger":51234567,"msg":"Request completed"}
```

| Field       | Always present | Meaning                                                                                       |
| ----------- | -------------- | --------------------------------------------------------------------------------------------- |
| `level`     | yes            | `trace` · `debug` · `info` · `warn` · `error` · `fatal` (a label, not pino's numeric level)   |
| `time`      | yes            | ISO-8601 UTC timestamp                                                                        |
| `service`   | yes            | Always `indexer`                                                                              |
| `component` | yes            | Subsystem: `api`, `ingest`, `db`, … ; `indexer` for process-level lines (boot, shutdown)      |
| `requestId` | in a request   | Present on **every** line emitted while handling one API request or one ingest batch          |
| `msg`       | yes            | Human-readable message                                                                        |

### Request ids

- **API requests** take their id from the `X-Request-ID` header, or the older
  `X-Correlation-ID`, when it is at most 128 characters of `[A-Za-z0-9._:-]`.
  Otherwise a UUID v4 is generated. The id is echoed in both response headers.
- **Ingest batches** each get an id of the form `ingest-<uuid>`. Their lines
  also carry `ledgerFrom` and `ledgerTo`.
- The id travels through an `AsyncLocalStorage` context. Handlers, DB helpers
  and the ingest pipeline get it on every line by using `logger` (or
  `componentLogger("<name>")`) as usual, without passing it around by hand.

### Correlating an API response with ingest

Every `Request completed` line carries `indexedLedger`: the last ledger the
indexer had committed when the response was built. Ingest lines carry
`ledgerFrom`/`ledgerTo`. To find the batch that produced the data behind a
response, search ingest lines with `ledgerTo == indexedLedger`.

```bash
# All lines for one request
jq -c 'select(.requestId == "5f0c…")' indexer.log
# The ingest batch an API response was served from
jq -c 'select(.component == "ingest" and .ledgerTo == 51234567)' indexer.log
```

### Redaction

The values of these keys are replaced with `[REDACTED]` wherever they appear,
at any nesting depth. Matching ignores case:

`authorization`, `cookie`, `set-cookie`, `x-api-key`, `apiKey`, `api_key`,
`password`, `passphrase`, `secret`, `clientSecret`, `client_secret`, `token`,
`accessToken`, `access_token`, `refreshToken`, `refresh_token`, `privateKey`,
`private_key`, `secretKey`, `secret_key`, `seed`, `mnemonic`, `walletKey`,
`wallet_key`, `signature`, `x-stellar-signature`, `vapidPrivateKey`, `p256dh`,
`auth`.

To add more, set `LOG_REDACT_KEYS` to a comma-separated list, for example
`LOG_REDACT_KEYS=sessionNonce,internalNote`.

### Configuration

| Variable          | Default                         | Effect                                                         |
| ----------------- | ------------------------------- | -------------------------------------------------------------- |
| `LOG_LEVEL`       | `info`                          | Minimum level written                                          |
| `LOG_PRETTY`      | `true` outside production/test  | Human-readable output via `pino-pretty` (set `false` for JSON) |
| `LOG_REDACT_KEYS` | —                               | Extra keys to redact                                           |

## Prometheus metrics (#2042)

`GET /metrics` returns Prometheus text exposition format, version 0.0.4. It
needs no authentication, so restrict it at the network edge.

### Ingest health

| Metric                               | Type    | Meaning                                                                          |
| ------------------------------------ | ------- | -------------------------------------------------------------------------------- |
| `indexer_events_ingested_total`      | counter | Events fetched from RPC and handed to the ingest pipeline                        |
| `indexer_events_processed_total`     | counter | Events committed by the pipeline                                                 |
| `indexer_event_parse_failures_total` | counter | Malformed events (unparseable fields), routed to the dead-letter queue           |
| `dead_letter_events_total`           | counter | Events successfully written to the dead-letter table                             |
| `indexer_cursor_ledger`              | gauge   | Highest ledger fully processed and committed                                     |
| `indexer_tip_ledger`                 | gauge   | Latest ledger reported by the Stellar RPC                                        |
| `indexer_ingest_lag_ledgers`         | gauge   | `tip - cursor`, never negative; 0 until both sides are known                     |
| `indexer_stream_open`                | gauge   | 1 while the event stream loop runs                                               |
| `indexer_batch_error_rate`           | gauge   | Fraction of stream batches that failed with a persistent error                   |
| `stream_circuit_trips_total`         | counter | Times the stream circuit breaker opened                                          |

The tip is updated from every RPC page, and the cursor after every committed
batch or gap backfill. A gauge never moves backwards: a stale tip from an RPC
node behind a load balancer is ignored.

Other metrics already exported include `indexer_pipeline_lag_ms`,
`indexer_db_pool_size`, `indexer_ws_connections`, `serialization_retries_total`,
`score_refresh_deferred_total`, `notification_push_*`,
`follow_count_drift_total`, `notifications_pruned_total`,
`indexer_raw_events_backlog`, and the per-event-type
`processing_lag_ms_<event_type>` (names are sanitized to `[a-zA-Z0-9_:]`).

### Suggested alerts

Stellar closes a ledger roughly every 5–6 seconds, so 60 ledgers is about
5–6 minutes.

```yaml
groups:
  - name: linkora-indexer
    rules:
      - alert: IndexerIngestLagHigh
        expr: indexer_ingest_lag_ledgers > 60
        for: 10m
        labels: { severity: warning }
        annotations:
          summary: "Indexer is {{ $value }} ledgers behind the RPC tip"

      - alert: IndexerIngestStalled
        # Tip keeps moving but the cursor does not.
        expr: delta(indexer_tip_ledger[15m]) > 0 and delta(indexer_cursor_ledger[15m]) == 0
        for: 5m
        labels: { severity: critical }

      - alert: IndexerParseFailures
        expr: increase(indexer_event_parse_failures_total[15m]) > 0
        labels: { severity: warning }
        annotations:
          summary: "Malformed contract events are being dead-lettered — check the DLQ"

      - alert: IndexerParseFailureRatio
        expr: >
          rate(indexer_event_parse_failures_total[15m])
            / clamp_min(rate(indexer_events_ingested_total[15m]), 1e-9) > 0.01
        for: 15m
        labels: { severity: critical }

      - alert: IndexerStreamDown
        expr: indexer_stream_open == 0
        for: 2m
        labels: { severity: critical }

      - alert: IndexerCircuitBreakerOpen
        expr: increase(stream_circuit_trips_total[10m]) > 0
        labels: { severity: warning }
```
