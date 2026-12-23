# Function: buildBumpSequenceTransaction()

```ts
function buildBumpSequenceTransaction(
   sourceAccount, 
   bumpTo, 
   networkPassphrase, 
   fee): Transaction
```

Builds a standalone `bump_sequence` transaction (issue #1346).

Submit it first with the account as source signer to advance the account's
sequence past a stuck sequence number; the previously built transactions
then fail with `tx_bad_seq` and can be rebuilt at the new sequence.

## Parameters

### sourceAccount

`Account`

The account whose sequence is bumped. Fetch the
up-to-date account via `LinkoraClient.getAccount` before building.

### bumpTo

The sequence number to bump the account to. Must be greater
than the account's current sequence.

`string` | `number` | `bigint`

### networkPassphrase

`string`

The network to target.

### fee

`string` = `"100"`

Transaction fee in stroops (default `"100"`).

## Returns

`Transaction`

The unsigned transaction; sign it with the source account's signer
and submit.

## Throws

When `bumpTo` is negative or not a finite number.
