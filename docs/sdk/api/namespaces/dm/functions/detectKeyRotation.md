# Function: detectKeyRotation()

```ts
function detectKeyRotation(cachedKey, onChainKey): KeyRotationResult
```

Compare an on-chain X25519 public key against a previously-cached key.

This is a pure comparison helper – it does **not** touch any storage.
The caller is responsible for:
 1. Persisting the on-chain key after a successful comparison.
 2. Invalidating any cached session keys when `rotated` is `true`.
 3. Resetting the sync cursor so messages under the new key are fetched.

## Parameters

### cachedKey

The previously-cached public key, or `null` on first sync.

`null` | `Uint8Array`\<`ArrayBufferLike`\>

### onChainKey

`Uint8Array`

The current key fetched from the contract.

## Returns

[`KeyRotationResult`](../interfaces/KeyRotationResult.md)

A `KeyRotationResult` indicating whether a rotation occurred.
