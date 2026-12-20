# Interface: RetryConfig

Tunables for exponential-backoff-with-jitter transaction retries.

## Properties

### baseDelayMs

```ts
baseDelayMs: number;
```

Base delay in ms used as the multiplier for exponential backoff.

***

### circuitBreakerThreshold

```ts
circuitBreakerThreshold: number;
```

Consecutive retryable failures tolerated before the circuit breaker opens.

***

### jitterFactor

```ts
jitterFactor: number;
```

Jitter factor in the range [0, 1]; controls the random spread added to each delay.

***

### maxAttempts

```ts
maxAttempts: number;
```

Maximum number of attempts (including the first) per transaction submission.

***

### maxDelayMs

```ts
maxDelayMs: number;
```

Upper bound in ms for a single backoff delay.
