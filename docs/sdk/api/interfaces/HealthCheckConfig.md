# Interface: HealthCheckConfig

Options for periodic RPC health checks and automatic reconnection.

## Properties

### autoReconnect?

```ts
optional autoReconnect: boolean;
```

Keep retrying (with exponential backoff) instead of permanently stopping
when the backoff cap is reached. Default: true.

***

### backoffMs?

```ts
optional backoffMs: number;
```

Initial backoff in ms for reconnection attempts. Default: 1000

***

### intervalMs?

```ts
optional intervalMs: number;
```

Interval in ms between health checks. Default: 30000

***

### maxBackoffMs?

```ts
optional maxBackoffMs: number;
```

Maximum backoff cap in ms. Default: 30000

***

### pingTimeoutMs?

```ts
optional pingTimeoutMs: number;
```

Timeout in ms for individual health check pings. Default: 10000

***

### reconnectAfterFailures?

```ts
optional reconnectAfterFailures: number;
```

Consecutive failed checks before automatic reconnection starts. Default: 3
