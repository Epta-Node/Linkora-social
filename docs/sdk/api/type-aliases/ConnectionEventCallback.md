# Type Alias: ConnectionEventCallback()

```ts
type ConnectionEventCallback = (event, attempt?) => void;
```

Listener for every [ConnectionEvent](ConnectionEvent.md); `attempt` is set for reconnection events.

## Parameters

### event

[`ConnectionEvent`](ConnectionEvent.md)

### attempt?

`number`

## Returns

`void`
