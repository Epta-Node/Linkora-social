# Function: getRetryAfterMs()

```ts
function getRetryAfterMs(err, nowMs): undefined | number
```

Extract a retry-after delay (ms) from a thrown error, if it carries one.

Recognizes a numeric `retryAfterMs`, a `retryAfter` (seconds), an HTTP
`status`/`statusCode` of 429 with a `headers["retry-after"]`, or a plain
`headers["retry-after"]`.

## Parameters

### err

`unknown`

### nowMs

`number` = `...`

## Returns

`undefined` \| `number`
