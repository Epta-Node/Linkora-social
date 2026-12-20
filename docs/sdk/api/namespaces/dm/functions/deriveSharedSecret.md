# Function: deriveSharedSecret()

```ts
function deriveSharedSecret(myPrivateKey, theirPublicKey): Uint8Array
```

Derive a shared secret from local private key and remote public key using X25519.
Then use HKDF to derive a symmetric encryption key for the conversation.

## Parameters

### myPrivateKey

`Uint8Array`

### theirPublicKey

`Uint8Array`

## Returns

`Uint8Array`
