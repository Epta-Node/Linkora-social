# Function: encryptMessage()

```ts
function encryptMessage(
   sharedSecret, 
   plaintext, 
   conversationId, 
   messageIndex): Uint8Array
```

Encrypt a message using ChaCha20-Poly1305 AEAD.

## Parameters

### sharedSecret

`Uint8Array`

### plaintext

`string`

### conversationId

`string`

### messageIndex

`number`

## Returns

`Uint8Array`
