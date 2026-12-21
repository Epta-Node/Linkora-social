# Interface: RetryMetrics

Aggregate retry telemetry recorded from a [TransactionQueue](../classes/TransactionQueue.md)'s retry loop.

## Properties

### circuitOpenEvents

```ts
circuitOpenEvents: number;
```

Number of times the circuit breaker has opened.

***

### exhaustedEvents

```ts
exhaustedEvents: number;
```

Number of submissions that exhausted all attempts.

***

### healthy

```ts
healthy: boolean;
```

False once the circuit breaker has opened; restored by [ConnectionHealthMonitor.resetRetryMetrics](../classes/ConnectionHealthMonitor.md#resetretrymetrics).

***

### lastDelayMs?

```ts
optional lastDelayMs: number;
```

Delay in ms scheduled for the most recent retry, if any.

***

### lastReason?

```ts
optional lastReason: RetryReason;
```

Reason for the most recent retry decision, if any.

***

### rateLimitedRetries

```ts
rateLimitedRetries: number;
```

Retries triggered by a rate-limit (`Retry-After` / 429) response.

***

### totalRetries

```ts
totalRetries: number;
```

Total retry attempts observed (excludes the initial try and terminal outcomes).
