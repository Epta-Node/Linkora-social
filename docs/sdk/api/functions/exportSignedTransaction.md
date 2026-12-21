# Function: exportSignedTransaction()

```ts
function exportSignedTransaction(signedXdrOrTx, networkPassphrase): string
```

Serialize a signed transaction to a portable JSON string suitable for
offline (air-gapped) transfer.

## Parameters

### signedXdrOrTx

`string` | `Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\> | `FeeBumpTransaction`

### networkPassphrase

`string`

## Returns

`string`
