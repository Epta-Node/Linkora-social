# Function: encryptDirectMessage()

```ts
function encryptDirectMessage(
   myPrivateKey, 
   theirPublicKey, 
   myAddress, 
   theirAddress, 
   plaintext, 
   messageIndex): Uint8Array
```

High-level function to encrypt a message between two users.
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

### plaintext

`string`

### messageIndex

`number`

## Returns

`Uint8Array`
