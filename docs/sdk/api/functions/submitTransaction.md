# Function: submitTransaction()

```ts
function submitTransaction(
   client, 
   xdrOrTx, 
   signer, 
opts?): Promise<string>
```

Convenience helper to sign and submit a single transaction.
Internally sets up a TransactionQueue, enqueues the transaction, and runs it.

## Parameters

### client

[`LinkoraClient`](../classes/LinkoraClient.md)

The LinkoraClient instance used for RPC communication.

### xdrOrTx

The transaction to submit (base64 XDR string or Transaction object).

`string` | `Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\>

### signer

[`QueueSigner`](../interfaces/QueueSigner.md)

The wallet signer (e.g. FreighterSigner or LedgerSigner).

### opts?

[`RunOptions`](../interfaces/RunOptions.md)

Optional RunOptions for the queue.

## Returns

`Promise`\<`string`\>

The hash of the submitted transaction.
