# Function: parsePostRemovedEvent()

```ts
function parsePostRemovedEvent(raw): PostRemovedEvent
```

Strictly parse a raw post-removed (or post-deleted) event, reading fields
from the event data and falling back to positional topics.

## Parameters

### raw

[`SorobanEvent`](../interfaces/SorobanEvent.md)

## Returns

[`PostRemovedEvent`](../interfaces/PostRemovedEvent.md)

## Throws

If the event is malformed, has a different topic, or a field is missing/invalid.
