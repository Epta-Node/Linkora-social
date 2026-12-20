# Function: parseTipSentEvent()

```ts
function parseTipSentEvent(raw): TipSentEvent
```

Strictly parse a raw tip event, reading fields from the event data and
falling back to positional topics. `fee` defaults to `0n` when absent.

## Parameters

### raw

[`SorobanEvent`](../interfaces/SorobanEvent.md)

## Returns

[`TipSentEvent`](../interfaces/TipSentEvent.md)

## Throws

If the event is malformed, has a different topic, or a field is missing/invalid.
