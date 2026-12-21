# Interface: RetryPolicy

Tunables for automatic transaction retry with exponential back-off.

## Properties

### baseDelayMs

```ts
baseDelayMs: number;
```

Base delay in ms for the exponential backoff calculation.

***

### maxAttempts

```ts
maxAttempts: number;
```

Maximum number of attempts before giving up.

***

### maxDelayMs

```ts
maxDelayMs: number;
```

Maximum delay cap in ms.
