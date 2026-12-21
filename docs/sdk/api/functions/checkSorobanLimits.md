# Function: checkSorobanLimits()

```ts
function checkSorobanLimits(
   xdrOrLength, 
   opCount, 
   simulationData?): SorobanLimitReport
```

Advisory check to report transaction footprint and budget metrics against Soroban network limits.

## Parameters

### xdrOrLength

`string` | `number`

### opCount

`number` = `1`

### simulationData?

#### footprintEntries?

`number`

#### instructions?

`number`

## Returns

[`SorobanLimitReport`](../interfaces/SorobanLimitReport.md)
