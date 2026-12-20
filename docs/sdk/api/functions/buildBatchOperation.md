# Function: buildBatchOperation()

```ts
function buildBatchOperation(
   multicallContractId, 
   caller, 
   calls): Operation2
```

The single `invokeHostFunction` operation that runs the whole batch.

## Parameters

### multicallContractId

`string`

### caller

`string`

### calls

readonly [`BatchCall`](../interfaces/BatchCall.md)[]

## Returns

`Operation2`
