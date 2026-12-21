# Function: buildBatchTransaction()

```ts
function buildBatchTransaction(options): Transaction
```

An unsigned, unsimulated transaction holding the batch. Simulate it (e.g.
`rpc.Server#prepareTransaction`) to attach the footprint and the
authorization entries before signing.

## Parameters

### options

#### caller

`string`

#### calls

readonly [`BatchCall`](../interfaces/BatchCall.md)[]

#### fee?

`string`

#### multicallContractId

`string`

#### networkPassphrase

`string`

#### source

`Account`

#### timeoutSeconds?

`number`

## Returns

`Transaction`
