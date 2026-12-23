# Function: createRpcClientAdapter()

```ts
function createRpcClientAdapter(
   server, 
   networkPassphrase, 
   getAccountSequence?): RpcClient
```

Adapts a raw `@stellar/stellar-sdk` RPC server handle — whose methods take
parsed `Transaction` objects — to the string-XDR [RpcClient](../interfaces/RpcClient.md) shape
`TransactionQueue` expects.

## Parameters

### server

`RpcServer`

### networkPassphrase

`string`

### getAccountSequence?

(`accountId`) => `Promise`\<\{
  `ledger`: `number`;
  `sequence`: `string`;
 \}\>

## Returns

[`RpcClient`](../interfaces/RpcClient.md)
