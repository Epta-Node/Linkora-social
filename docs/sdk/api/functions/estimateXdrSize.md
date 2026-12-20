# Function: estimateXdrSize()

```ts
function estimateXdrSize(data, options): number
```

Estimate the ScVal/XDR byte overhead of passing raw binary or string data to a Soroban contract call.
Soroban ScVal Bytes encoding includes a 4-byte discriminant + 4-byte length prefix + byte payload + padding to 4-byte alignment.

## Parameters

### data

`string` | `Uint8Array`\<`ArrayBufferLike`\>

### options

#### isBase64?

`boolean`

## Returns

`number`
