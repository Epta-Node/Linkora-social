# Interface: RetryAttemptInfo

Structured record describing a single retry decision.

## Properties

### attempt

```ts
attempt: number;
```

1-based attempt number that just failed.

***

### delayMs

```ts
delayMs: number;
```

Delay in ms before the next attempt (0 for terminal outcomes).

***

### error

```ts
error: unknown;
```

The underlying error.

***

### maxAttempts

```ts
maxAttempts: number;
```

Configured maximum attempts.

***

### reason

```ts
reason: RetryReason;
```

Why the retry/decision happened.
