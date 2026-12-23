# Function: deriveConversationKey()

```ts
function deriveConversationKey(sharedSecret, conversationId): Uint8Array
```

Derive the conversation-specific encryption key using HKDF.
Conversation ID should be deterministic based on participant addresses.

## Parameters

### sharedSecret

`Uint8Array`

### conversationId

`string`

## Returns

`Uint8Array`
