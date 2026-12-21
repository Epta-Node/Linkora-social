# Class: ConnectionHealthMonitor

Manages periodic RPC health checks, emits connected/disconnected events,
and retries with exponential backoff on disconnect.

## Constructors

### new ConnectionHealthMonitor()

```ts
new ConnectionHealthMonitor(
   rpcUrl, 
   config, 
   server?, 
   expectedNetworkPassphrase?): ConnectionHealthMonitor
```

#### Parameters

##### rpcUrl

`string`

##### config

[`HealthCheckConfig`](../interfaces/HealthCheckConfig.md) = `{}`

##### server?

`RpcServer`

##### expectedNetworkPassphrase?

`string` = `"Test SDF Network ; September 2015"`

#### Returns

[`ConnectionHealthMonitor`](ConnectionHealthMonitor.md)

## Methods

### destroy()

```ts
destroy(): void
```

Destroy the monitor, stop all checks, clear listeners, and reset state.

#### Returns

`void`

***

### getHealthResult()

```ts
getHealthResult(): Promise<RpcHealthResult>
```

Check RPC reachability, network identity, and the latest ledger response.

#### Returns

`Promise`\<[`RpcHealthResult`](../interfaces/RpcHealthResult.md)\>

***

### getReconnectAttempts()

```ts
getReconnectAttempts(): number
```

Number of automatic reconnection cycles started so far.

#### Returns

`number`

***

### getRetryMetrics()

```ts
getRetryMetrics(): RetryMetrics
```

Snapshot of the retry telemetry gathered so far.

#### Returns

[`RetryMetrics`](../interfaces/RetryMetrics.md)

***

### healthCheck()

```ts
healthCheck(): Promise<boolean>
```

Perform a single health check ping against the RPC endpoint.

#### Returns

`Promise`\<`boolean`\>

***

### isHealthy()

```ts
isHealthy(): boolean
```

Overall health: connected to the RPC and the retry circuit breaker has not
tripped since the last reset.

#### Returns

`boolean`

***

### onConnectionEvent()

```ts
onConnectionEvent(callback): () => void
```

Subscribe to all emitted events: connected, disconnected, reconnecting.

#### Parameters

##### callback

[`ConnectionEventCallback`](../type-aliases/ConnectionEventCallback.md)

#### Returns

`Function`

##### Returns

`void`

***

### onConnectionStatusChange()

```ts
onConnectionStatusChange(callback): () => void
```

Register a callback invoked whenever connection status changes. Starts the loop if not
already running. Re-registering the same callback reference is a no-op (it will not be
invoked twice per status change), so it is safe to call this repeatedly with a stable
callback — e.g. from a React effect that re-runs on every render.

#### Parameters

##### callback

[`ConnectionStatusCallback`](../type-aliases/ConnectionStatusCallback.md)

#### Returns

`Function`

An unsubscribe function that removes this listener.

##### Returns

`void`

***

### onReconnecting()

```ts
onReconnecting(callback): () => void
```

Register a callback fired whenever automatic reconnection starts — i.e.
after `reconnectAfterFailures` consecutive failed health checks. The
callback receives the 1-based reconnection attempt number.

#### Parameters

##### callback

[`ReconnectingCallback`](../type-aliases/ReconnectingCallback.md)

#### Returns

`Function`

##### Returns

`void`

***

### recordRetry()

```ts
recordRetry(info): void
```

Record a retry decision emitted by a transaction queue's retry loop.

Wire this as the queue's `logger` (or call it from one) to surface retry
telemetry and circuit-breaker health through the monitor.

#### Parameters

##### info

[`RetryAttemptInfo`](../interfaces/RetryAttemptInfo.md)

#### Returns

`void`

***

### resetRetryMetrics()

```ts
resetRetryMetrics(): void
```

Clear retry telemetry and restore retry health to healthy.

#### Returns

`void`

***

### resume()

```ts
resume(): void
```

Alias for start(). Useful for resuming after a sustained outage stops polling.

#### Returns

`void`

***

### start()

```ts
start(): void
```

Start periodic health checks. Idempotent — safe to call multiple times.

#### Returns

`void`

***

### stop()

```ts
stop(): void
```

Stop all periodic checks and clear timers.

#### Returns

`void`

***

### wake()

```ts
wake(): void
```

Alias for start().

#### Returns

`void`
