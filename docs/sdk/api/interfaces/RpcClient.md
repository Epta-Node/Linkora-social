# Interface: RpcClient

String-XDR RPC interface used by [TransactionQueue](../classes/TransactionQueue.md) to simulate, submit and poll transactions.

## Properties

### networkPassphrase?

```ts
optional networkPassphrase: string;
```

Network used to parse transaction XDR when sequence guarding is enabled.

## Methods

### getAccountSequence()?

```ts
optional getAccountSequence(accountId): Promise<{
  ledger: number;
  sequence: string;
}>
```

Latest Horizon account sequence used to reject stale or overlapping submissions.

#### Parameters

##### accountId

`string`

#### Returns

`Promise`\<\{
  `ledger`: `number`;
  `sequence`: `string`;
 \}\>

***

### getTransaction()

```ts
getTransaction(hash): Promise<{
  errorResultXdr: string;
  status: string;
}>
```

#### Parameters

##### hash

`string`

#### Returns

`Promise`\<\{
  `errorResultXdr`: `string`;
  `status`: `string`;
 \}\>

***

### sendTransaction()

```ts
sendTransaction(signedXdr): Promise<{
  errorResultXdr: string;
  hash: string;
  status: string;
}>
```

#### Parameters

##### signedXdr

`string`

#### Returns

`Promise`\<\{
  `errorResultXdr`: `string`;
  `hash`: `string`;
  `status`: `string`;
 \}\>

***

### simulateTransaction()

```ts
simulateTransaction(xdr): Promise<SimulationResult>
```

Simulate a transaction without submitting it.

Returns the estimated resource fee and whether the simulation succeeded.
Called before every `sendTransaction` unless `skipSimulation` is set.

#### Parameters

##### xdr

`string`

#### Returns

`Promise`\<[`SimulationResult`](SimulationResult.md)\>
