# Function: decryptMessage()

```ts
function decryptMessage(
   sharedSecret, 
   ciphertext, 
   conversationId, 
   messageIndex): string
```

Decrypt a message using ChaCha20-Poly1305 AEAD.
Throws DecryptionError if authentication fails.

## Parameters

### sharedSecret

`Uint8Array`

### ciphertext

`Uint8Array`

### conversationId

`string`

### messageIndex

`number`

## Returns

`string`
