# Function: contractErrorCodeOf()

```ts
function contractErrorCodeOf(err): null | number
```

Extract the contract error code from a host error such as
`HostError: Error(Contract, #143)` (the shape simulation and submission
failures report), or from a numeric `code` property.

## Parameters

### err

`unknown`

## Returns

`null` \| `number`

the numeric code, or `null` when `err` carries no contract error.
