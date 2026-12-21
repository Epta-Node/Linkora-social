# Function: mapError()

```ts
function mapError(err): LinkoraError
```

Normalise any error thrown while simulating, signing or submitting a
Linkora transaction into a typed [LinkoraError](../classes/LinkoraError.md).

Resolution order: an existing [SimulationError](../classes/SimulationError.md) is returned as-is;
a stable contract code (`Error(Contract, #<code>)` or a numeric `code`
property) maps through [ContractErrorCode](../enumerations/ContractErrorCode.md); transport failures become
[NetworkError](../classes/NetworkError.md); anything else falls back to message heuristics.

## Parameters

### err

`unknown`

The raw error (an `Error`, a host error string, or any value).

## Returns

[`LinkoraError`](../classes/LinkoraError.md)

The matching typed SDK error.
