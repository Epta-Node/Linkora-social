# Interface: QueueSigner

Signs base64 XDR transaction envelopes for a [TransactionQueue](../classes/TransactionQueue.md).

## Methods

### getPublicKey()?

```ts
optional getPublicKey(): Promise<string>
```

#### Returns

`Promise`\<`string`\>

***

### signTransaction()

```ts
signTransaction(xdr): Promise<string>
```

#### Parameters

##### xdr

`string`

#### Returns

`Promise`\<`string`\>
