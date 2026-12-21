# Function: parsePostCreatedEvent()

```ts
function parsePostCreatedEvent(raw): PostCreatedEvent
```

Strictly parse a raw post-created event, reading fields from the event data
and falling back to positional topics.

## Parameters

### raw

[`SorobanEvent`](../interfaces/SorobanEvent.md)

## Returns

[`PostCreatedEvent`](../interfaces/PostCreatedEvent.md)

## Throws

If the event is malformed, has a different topic, or a field is missing/invalid.
