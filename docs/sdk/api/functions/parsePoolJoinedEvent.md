# Function: parsePoolJoinedEvent()

```ts
function parsePoolJoinedEvent(raw): PoolJoinedEvent
```

Strictly parse a raw pool-joined event, reading fields from the event data
and falling back to positional topics.

## Parameters

### raw

[`SorobanEvent`](../interfaces/SorobanEvent.md)

## Returns

[`PoolJoinedEvent`](../interfaces/PoolJoinedEvent.md)

## Throws

If the event is malformed, has a different topic, or a field is missing/invalid.
