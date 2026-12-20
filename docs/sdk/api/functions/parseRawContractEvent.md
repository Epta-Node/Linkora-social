# Function: parseRawContractEvent()

```ts
function parseRawContractEvent(event): null | RawLinkoraEvent
```

Parse a Soroban contract event into a typed RawLinkoraEvent.
The event name in topics[0] is matched against known event types.
Topic fields are read from topics[1..N], and data fields from the event value.

NOTE: For most consumers, prefer `parseContractEvent` from `events/types.ts`
which accepts a plain `SorobanEvent` object and returns the canonical
`LinkoraEvent` type with rich metadata.

## Parameters

### event

`EventResponse`

## Returns

`null` \| [`RawLinkoraEvent`](../type-aliases/RawLinkoraEvent.md)
