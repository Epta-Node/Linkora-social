# Interface: RelayClientConfig

## Properties

### baseUrl

```ts
baseUrl: string;
```

Base URL of the relay service.

***

### maxReconnectAttempts?

```ts
optional maxReconnectAttempts: number;
```

Maximum number of WebSocket reconnect attempts (default: Infinity).

***

### timeoutMs?

```ts
optional timeoutMs: number;
```

Timeout in ms for HTTP requests (default 30 000).
