# Interface: TransactionQueueConfig

Configuration for [TransactionQueue](../classes/TransactionQueue.md).

## Properties

### dryRun?

```ts
optional dryRun: boolean;
```

When true, every `run()` call behaves as a dry run (simulate only) unless
the per-call `RunOptions.dryRun` explicitly overrides it.

***

### logger?

```ts
optional logger: RetryLogger;
```

Structured-logging hook invoked on every retry decision. Wire this to a
`ConnectionHealthMonitor.recordRetry` to surface retry telemetry.

***

### maxPollAttempts?

```ts
optional maxPollAttempts: number;
```

Maximum number of poll attempts before timing out (default 30).

***

### networkPassphrase?

```ts
optional networkPassphrase: string;
```

Network passphrase used to parse queued XDR for its source and sequence.

***

### persistence?

```ts
optional persistence: QueuePersistence;
```

Optional persistence hook (issue #1355). When set, queue and retry state
is saved through it at every durable transition so a host-app restart can
resume via [TransactionQueue.resume](../classes/TransactionQueue.md#resume) and reconcile sent-but-
unconfirmed transactions.

***

### pollIntervalMs?

```ts
optional pollIntervalMs: number;
```

How often to poll for confirmation in ms (default 2000).

***

### random()?

```ts
optional random: () => number;
```

Injectable RNG for the backoff jitter (defaults to `Math.random`).

#### Returns

`number`

***

### retry?

```ts
optional retry: Partial<RetryConfig>;
```

Retry / backoff overrides. Any field left unset falls back to the
environment-derived defaults (see [resolveRetryConfig](../functions/resolveRetryConfig.md)).

***

### rpc

```ts
rpc: RpcClient;
```

***

### rpcTimeoutMs?

```ts
optional rpcTimeoutMs: number;
```

Timeout in ms for individual RPC calls (default 10000).

***

### signer

```ts
signer: QueueSigner;
```

***

### stepTimeoutMs?

```ts
optional stepTimeoutMs: number;
```

Maximum wall-clock time in milliseconds to spend on a single step
(signing + simulation + submission + confirmation). When exceeded the step
is failed and rollbacks fire. Default: no timeout.
