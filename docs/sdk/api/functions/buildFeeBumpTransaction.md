# Function: buildFeeBumpTransaction()

```ts
function buildFeeBumpTransaction(
   innerTx, 
   feePayer, 
   fee, 
   networkPassphrase): FeeBumpTransaction
```

Wraps a signed inner transaction into a fee-bump transaction so it can be
resubmitted with a higher fee when it is stuck (issue #1346).

## Parameters

### innerTx

A SIGNED transaction: a parsed `Transaction` or its base-64
XDR envelope. Fee bumps wrap arbitrary existing operation XDR, so the inner
transaction must already carry its required signatures.

`string` | `Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\>

### feePayer

The `Keypair` (or public key of the account) paying the
higher fee.

`string` | `Keypair`

### fee

`string`

The higher fee in stroops. Must exceed the inner transaction's
fee, otherwise the network rejects the envelope.

### networkPassphrase

`string`

The network the inner transaction targets.

## Returns

`FeeBumpTransaction`

The fee-bump transaction, ready for the fee payer's signature and
submission via `LinkoraClient.submitTransaction`.

## Throws

When the inner transaction carries no
signatures, is itself a fee bump, or the arguments are malformed.
