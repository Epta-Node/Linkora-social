# Function: parseEvent()

```ts
function parseEvent(raw, options): null | LinkoraEvent
```

Parse a raw Soroban event into a typed [LinkoraEvent](../type-aliases/LinkoraEvent.md).

## Parameters

### raw

[`SorobanEvent`](../interfaces/SorobanEvent.md)

The raw event from Soroban RPC.

### options

[`EventParserOptions`](../interfaces/EventParserOptions.md) = `{}`

Set `tokenFactoryId` to classify token-factory events in `meta.source`.

## Returns

`null` \| [`LinkoraEvent`](../type-aliases/LinkoraEvent.md)

The typed event, or `null` if it is not a recognized Linkora event.
