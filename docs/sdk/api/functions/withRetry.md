# Function: withRetry()

```ts
function withRetry<T>(fn, opts): Promise<T>
```

Run `fn` with exponential-backoff-with-jitter retries, honoring rate-limit
`Retry-After` hints and a consecutive-failure circuit breaker.

Behavior:
- Retries only errors for which `isRetryable` returns true; others rethrow immediately.
- Each retryable failure advances the circuit breaker; when it opens, the queue is
  "paused" by throwing a [CircuitBreakerError](../classes/CircuitBreakerError.md) so callers can report unhealthy.
- A rate-limit `Retry-After` delay takes precedence over the computed backoff.
- Every retry decision is reported to `onRetry` for structured logging.

## Type Parameters

• **T**

## Parameters

### fn

(`attempt`) => `Promise`\<`T`\>

Operation to attempt; receives the zero-based attempt index.

### opts

[`WithRetryOptions`](../interfaces/WithRetryOptions.md)

Retry configuration and injectable dependencies.

## Returns

`Promise`\<`T`\>

The resolved value of the first successful attempt.
