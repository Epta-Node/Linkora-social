# Function: loadRetryConfig()

```ts
function loadRetryConfig(env): RetryConfig
```

Build a [RetryConfig](../interfaces/RetryConfig.md) from environment variables, falling back to
[DEFAULT\_RETRY\_CONFIG](../variables/DEFAULT_RETRY_CONFIG.md) for any that are unset or malformed.

Recognized variables:
- `TX_RETRY_MAX_ATTEMPTS` — Max retry attempts per transaction (default 5)
- `TX_RETRY_BASE_DELAY_MS` — Base delay for backoff (default 1000)
- `TX_RETRY_MAX_DELAY_MS` — Maximum delay cap (default 30000)
- `TX_RETRY_JITTER_FACTOR` — Jitter factor, clamped to [0, 1] (default 0.5)
- `TX_RETRY_CIRCUIT_BREAKER_THRESHOLD` — Consecutive failures before pausing (default 5)

## Parameters

### env

`EnvLike` = `...`

Environment source, defaults to `process.env`.

## Returns

[`RetryConfig`](../interfaces/RetryConfig.md)
