# Function: eventSource()

```ts
function eventSource(raw, tokenFactoryId?): EventSource
```

Classify the contract that emitted a raw event.

## Parameters

### raw

[`SorobanEvent`](../interfaces/SorobanEvent.md)

The raw Soroban event.

### tokenFactoryId?

`string`

Contract ID of the token factory, if known.

## Returns

[`EventSource`](../interfaces/EventSource.md)

`token-factory` when the event came from `tokenFactoryId`, `unknown` when the
  event has no `contractId`, otherwise `linkora`.
