# Function: parseFollowedEvent()

```ts
function parseFollowedEvent(raw): FollowedEvent
```

Strictly parse a raw follow event, reading fields from the event data and
falling back to positional topics.

## Parameters

### raw

[`SorobanEvent`](../interfaces/SorobanEvent.md)

## Returns

[`FollowedEvent`](../interfaces/FollowedEvent.md)

## Throws

If the event is malformed, has a different topic, or a field is missing/invalid.
