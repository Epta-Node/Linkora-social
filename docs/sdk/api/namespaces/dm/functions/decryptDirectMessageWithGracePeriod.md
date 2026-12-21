# Function: decryptDirectMessageWithGracePeriod()

```ts
function decryptDirectMessageWithGracePeriod(
   myPrivateKeyMap, 
   theirPublicKeyMap, 
   myAddress, 
   theirAddress, 
   ciphertext, 
   messageIndex): string
```

Decrypt a message attempting the current key first, falling back to historical keys during grace period.

## Parameters

### myPrivateKeyMap

[`KeyMap`](../interfaces/KeyMap.md)

### theirPublicKeyMap

[`KeyMap`](../interfaces/KeyMap.md)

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
