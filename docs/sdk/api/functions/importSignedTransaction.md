# Function: importSignedTransaction()

```ts
function importSignedTransaction(portable, opts?): 
  | Transaction<Memo<MemoType>, Operation[]>
  | FeeBumpTransaction
```

Parse and validate a portable signed transaction payload for submission.

Rejects, with clear errors:
- malformed JSON or unknown payload shape,
- a digest that no longer matches the envelope (tampered in transit),
- an envelope that does not parse on the expected network,
- an envelope carrying no signatures (not actually signed).

## Parameters

### portable

The payload previously produced by
[exportSignedTransaction](exportSignedTransaction.md) / [buildPortableSignedTransaction](buildPortableSignedTransaction.md).

`string` | [`PortableSignedTransaction`](../interfaces/PortableSignedTransaction.md)

### opts?

Options: `networkPassphrase` to assert the imported
transaction targets the expected network.

#### networkPassphrase?

`string`

## Returns

  \| `Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\>
  \| `FeeBumpTransaction`

The parsed transaction, ready for
`LinkoraClient.submitTransaction(...)`.
