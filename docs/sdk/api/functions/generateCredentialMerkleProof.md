# Function: ~~generateCredentialMerkleProof()~~

```ts
function generateCredentialMerkleProof(leaves, targetLeafIndex): CredentialMerkleProof
```

Builds a Merkle root and inclusion proof for a 32-byte credential leaf.

Leaves are expected to be sha256(credential_type || credential_value || salt).
Sibling pairs are sorted before hashing so the proof does not need direction
bits and can be verified by the Soroban contract with only Vec<BytesN<32>>.

## Parameters

### leaves

`Uint8Array`\<`ArrayBufferLike`\>[]

### targetLeafIndex

`number`

## Returns

[`CredentialMerkleProof`](../interfaces/CredentialMerkleProof.md)

## Deprecated

This function is not used internally and may be removed in a
  future major release. If you rely on it, please open an issue so we can
  understand the use-case before removal.
