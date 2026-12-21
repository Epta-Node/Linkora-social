# Function: parseContractEvent()

```ts
function parseContractEvent(raw, tokenFactoryId?): null | LinkoraEvent
```

Parse a raw Soroban event into a strongly-typed LinkoraEvent.

## Parameters

### raw

[`SorobanEvent`](../interfaces/SorobanEvent.md)

The raw event payload from the Soroban RPC.

### tokenFactoryId?

`string`

## Returns

`null` \| [`LinkoraEvent`](../type-aliases/LinkoraEvent.md)

The parsed LinkoraEvent, or null if the event type is unrecognized.

## Example

```ts
const rawEvent = {
  topics: [
    "AAAAAQAAAANwb3N0", // "post"
    "AAAAAQAAAAV1c2VyMQ==",
  ],
  data: "AAAAAQAAAAFjb250ZW50",
  ledger: 1000,
};

const event = parseContractEvent(rawEvent);
if (event?.type === "post_created") {
  console.log(`Post created by: ${event.author}`);
}
```
