# Function: validateMediaSize()

```ts
function validateMediaSize(data, maxBytes): object
```

Validates payload size against maximum allowed byte caps up front.

## Parameters

### data

`string` | `Uint8Array`\<`ArrayBufferLike`\>

### maxBytes

`number` = `DEFAULT_MAX_MEDIA_BYTES`

## Returns

`object`

### estimatedSize

```ts
estimatedSize: number;
```

### excessBytes

```ts
excessBytes: number;
```

### maxBytes

```ts
maxBytes: number;
```

### valid

```ts
valid: boolean;
```
