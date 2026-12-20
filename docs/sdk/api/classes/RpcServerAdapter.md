# Class: RpcServerAdapter

Adapter that wraps rpc.Server to implement the RpcClient interface.

The Stellar SDK's rpc.Server.simulateTransaction accepts Transaction objects,
while our RpcClient interface expects XDR strings. This adapter converts
between the two formats.

## Implements

- [`RpcClient`](../interfaces/RpcClient.md)

## Constructors

### new RpcServerAdapter()

```ts
new RpcServerAdapter(
   rpcUrl, 
   networkPassphrase, 
   allowHttp): RpcServerAdapter
```

#### Parameters

##### rpcUrl

`string`

##### networkPassphrase

`string`

##### allowHttp

`boolean` = `false`

#### Returns

[`RpcServerAdapter`](RpcServerAdapter.md)

## Properties

### networkPassphrase

```ts
readonly networkPassphrase: string;
```

Network used to parse transaction XDR when sequence guarding is enabled.

#### Implementation of

[`RpcClient`](../interfaces/RpcClient.md).[`networkPassphrase`](../interfaces/RpcClient.md#networkpassphrase)

## Methods

### getTransaction()

```ts
getTransaction(hash): Promise<{
  errorResultXdr: string;
  status: string;
}>
```

Get transaction status by hash.

#### Parameters

##### hash

`string`

#### Returns

`Promise`\<\{
  `errorResultXdr`: `string`;
  `status`: `string`;
 \}\>

#### Implementation of

[`RpcClient`](../interfaces/RpcClient.md).[`getTransaction`](../interfaces/RpcClient.md#gettransaction)

***

### sendTransaction()

```ts
sendTransaction(signedXdr): Promise<{
  errorResultXdr: string;
  hash: string;
  status: string;
}>
```

Send a signed transaction to the network.

#### Parameters

##### signedXdr

`string`

#### Returns

`Promise`\<\{
  `errorResultXdr`: `string`;
  `hash`: `string`;
  `status`: `string`;
 \}\>

#### Implementation of

[`RpcClient`](../interfaces/RpcClient.md).[`sendTransaction`](../interfaces/RpcClient.md#sendtransaction)

***

### simulateTransaction()

```ts
simulateTransaction(xdrString): Promise<SimulationResult>
```

Simulate a transaction from XDR string.

Parses the XDR string into a Transaction object, calls the Stellar SDK's
simulateTransaction, and converts the result back to our SimulationResult format.

#### Parameters

##### xdrString

`string`

#### Returns

`Promise`\<[`SimulationResult`](../interfaces/SimulationResult.md)\>

#### Implementation of

[`RpcClient`](../interfaces/RpcClient.md).[`simulateTransaction`](../interfaces/RpcClient.md#simulatetransaction)
