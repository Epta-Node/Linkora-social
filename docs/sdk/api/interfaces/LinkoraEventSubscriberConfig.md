# Interface: LinkoraEventSubscriberConfig

Configuration for [LinkoraEventSubscriber](../classes/LinkoraEventSubscriber.md): RPC/contract to watch, cursor storage, polling and optional WebSocket.

## Properties

### contractId

```ts
contractId: string;
```

***

### cursorKeyOrPath?

```ts
optional cursorKeyOrPath: string;
```

***

### cursorStore?

```ts
optional cursorStore: CursorStore;
```

***

### maxPollIntervalMs?

```ts
optional maxPollIntervalMs: number;
```

***

### minPollIntervalMs?

```ts
optional minPollIntervalMs: number;
```

***

### pageLimit?

```ts
optional pageLimit: number;
```

***

### rpcUrl

```ts
rpcUrl: string;
```

***

### startLedger?

```ts
optional startLedger: number;
```

***

### timeoutMs?

```ts
optional timeoutMs: number;
```

Timeout in ms for HTTP requests (default 30 000).

***

### webSocketFactory?

```ts
optional webSocketFactory: WebSocketFactory;
```

***

### webSocketUrl?

```ts
optional webSocketUrl: string;
```
