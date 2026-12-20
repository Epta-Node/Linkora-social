# Function: createConversationId()

```ts
function createConversationId(addressA, addressB): string
```

Create a deterministic conversation ID from two Stellar addresses.
Uses lexicographic ordering to ensure the same ID regardless of who initiates.

## Parameters

### addressA

`string`

### addressB

`string`

## Returns

`string`
