# Function: buildPortableSignedTransaction()

```ts
function buildPortableSignedTransaction(signedXdrOrTx, networkPassphrase): PortableSignedTransaction
```

Build the portable payload for a signed transaction.

## Parameters

### signedXdrOrTx

A base-64 XDR string of a SIGNED transaction envelope,
or an already-parsed `Transaction` / `FeeBumpTransaction`.

`string` | `Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\> | `FeeBumpTransaction`

### networkPassphrase

`string`

The network the transaction targets.

## Returns

[`PortableSignedTransaction`](../interfaces/PortableSignedTransaction.md)

The portable payload (also usable via `JSON.stringify`).
