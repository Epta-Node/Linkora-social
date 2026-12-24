# DM Relay Request Tracing Guide

Every WebSocket connection and HTTP message submission in `services/dm-relay` carries a correlation `traceId` across authentication, delivery retries, offline queueing, and delivery/read receipts so support and operators can trace a single message end-to-end.

## How Trace IDs Flow

1. **WebSocket connection authentication (`src/ws-connection.ts`)**
   - On `/ws` upgrade, the server reads `X-Trace-ID` / `X-Request-ID` (if valid) or generates a new `tr_<uuid>` trace ID.
   - The trace ID is returned to the authenticated client in `{ "type": "auth_ok", "address": "...", "trace_id": "tr_..." }` and attached to all lifecycle logs (`WebSocket client connected`, receipt frames, typing frames, and `WebSocket client disconnected`).
2. **Message ingestion & delivery (`src/routes.ts`, `src/message-delivery.ts`, `src/offline-queue.ts`)**
   - `POST /api/messages` resolves `traceId` (from `X-Trace-ID` or `req.requestId`), echoes `X-Trace-ID` in the response header, logs `"Message stored"`, and attaches `traceId` to both `trackPendingMessage(...)` and `delivery.deliver(...)`.
   - When the recipient is offline or retry budget is exhausted, `traceId` is persisted inside the queued `QueuedMessage` envelope and reused during `flush()` / `drain()` when the recipient reconnects.
3. **Receipts (`src/receipts.ts`)**
   - Incoming `delivered` and `read` WS frames carry the recipient socket's `traceId` and correlate with the original message's `traceId` when forwarding back to the sender (`originalTraceId` + `traceId`).

## Sample Trace (Support Reference)

Filter structured JSON logs by `traceId` (`jq 'select(.traceId == "tr_8f9d6c2e-3b4a-4e2f-91a0-7b65d43c210f")'`):

```json
{"level":"info","time":"2026-04-01T12:00:00.100Z","service":"dm-relay","traceId":"tr_8f9d6c2e-3b4a-4e2f-91a0-7b65d43c210f","requestId":"req-101","messageId":"msg-901","conversationId":"4f2a...","msg":"Message stored"}
{"level":"warn","time":"2026-04-01T12:00:00.125Z","service":"dm-relay","traceId":"tr_8f9d6c2e-3b4a-4e2f-91a0-7b65d43c210f","messageId":"msg-901","recipient":"GBOB...","attempt":1,"maxAttempts":5,"retryInMs":250,"msg":"Transient message push failure — retrying with backoff"}
{"level":"info","time":"2026-04-01T12:00:00.380Z","service":"dm-relay","traceId":"tr_8f9d6c2e-3b4a-4e2f-91a0-7b65d43c210f","messageId":"msg-901","recipient":"GBOB...","attempt":2,"maxAttempts":5,"msg":"Message push recovered within retry budget"}
{"level":"info","time":"2026-04-01T12:00:00.410Z","service":"dm-relay","traceId":"tr_conn_bob_77","authenticatedAddress":"GBOB...","messageId":"msg-901","recipient":"GBOB...","msg":"Delivered receipt received"}
{"level":"info","time":"2026-04-01T12:00:00.411Z","service":"dm-relay","traceId":"tr_conn_bob_77","originalTraceId":"tr_8f9d6c2e-3b4a-4e2f-91a0-7b65d43c210f","messageId":"msg-901","sender":"GALICE...","type":"delivered","msg":"Forwarding receipt to sender"}
```
