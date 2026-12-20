# Function: rotateConversationKey()

```ts
function rotateConversationKey(
   currentPrivateKey, 
   theirPublicKey, 
   myAddress, 
   theirAddress, 
   options): object
```

Perform a first-class DM key rotation.
Generates/accepts a new keypair, re-encrypts pending outbox messages, and returns rotation details.

## Parameters

### currentPrivateKey

`Uint8Array`

### theirPublicKey

`Uint8Array`

### myAddress

`string`

### theirAddress

`string`

### options

[`KeyRotationOptions`](../interfaces/KeyRotationOptions.md) = `{}`

## Returns

`object`

### newKeyPair

```ts
newKeyPair: DmKeyPair;
```

### rotationEvent

```ts
rotationEvent: KeyRotationEvent;
```
