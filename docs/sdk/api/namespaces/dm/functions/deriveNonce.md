# Function: deriveNonce()

```ts
function deriveNonce(conversationKey, messageIndex): Uint8Array
```

Derive a unique nonce for a message using HKDF.
This prevents nonce reuse while being deterministic.

## Parameters

### conversationKey

`Uint8Array`

### messageIndex

`number`

## Returns

`Uint8Array`
