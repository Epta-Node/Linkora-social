# Interface: WithRetryOptions

Options controlling [withRetry](../functions/withRetry.md).

## Properties

### circuitBreaker?

```ts
optional circuitBreaker: CircuitBreaker;
```

Shared circuit breaker; created from `config.circuitBreakerThreshold` if omitted.

***

### config

```ts
config: RetryConfig;
```

Backoff / circuit-breaker tunables.

***

### isRetryable()?

```ts
optional isRetryable: (err) => boolean;
```

Classifier for whether an error is worth retrying (default: always).

#### Parameters

##### err

`unknown`

#### Returns

`boolean`

***

### now()?

```ts
optional now: () => number;
```

Injectable clock for `Retry-After` HTTP-date math.

#### Returns

`number`

***

### onRetry?

```ts
optional onRetry: RetryLogger;
```

Structured-logging hook, invoked once per retry/terminal decision.

***

### random()?

```ts
optional random: () => number;
```

Injectable RNG passed to the backoff calculation.

#### Returns

`number`

***

### sleep()?

```ts
optional sleep: (ms) => Promise<void>;
```

Injectable sleep (default: real `setTimeout`).

#### Parameters

##### ms

`number`

#### Returns

`Promise`\<`void`\>
