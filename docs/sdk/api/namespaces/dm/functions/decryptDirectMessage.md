# Function: decryptDirectMessage()

```ts
function decryptDirectMessage(
   myPrivateKey, 
   theirPublicKey, 
   myAddress, 
   theirAddress, 
   ciphertext, 
   messageIndex): string
```

High-level function to decrypt a message between two users.
Handles conversation ID creation and shared secret derivation.

## Parameters

### myPrivateKey

`Uint8Array`

### theirPublicKey

`Uint8Array`

### myAddress

`string`

### theirAddress

`string`

### ciphertext

`Uint8Array`

### messageIndex

`number`

## Returns

`string`
