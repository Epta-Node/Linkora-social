# Function: roundTripSignedTransaction()

```ts
function roundTripSignedTransaction(signedXdrOrTx, networkPassphrase): 
  | Transaction<Memo<MemoType>, Operation[]>
  | FeeBumpTransaction
```

Convenience: export → import round trip in one call, re-serialized as a
string (useful for clipboard / file flows).

## Parameters

### signedXdrOrTx

`string` | `Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\> | `FeeBumpTransaction`

### networkPassphrase

`string`

## Returns

  \| `Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\>
  \| `FeeBumpTransaction`
