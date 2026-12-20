# Function: parseRetryAfter()

```ts
function parseRetryAfter(value, nowMs): undefined | number
```

Parse a `Retry-After` header value into milliseconds.

Supports both delta-seconds (e.g. `"120"`) and an HTTP date
(e.g. `"Wed, 21 Oct 2015 07:28:00 GMT"`). Returns `undefined` for missing or
unparseable input.

## Parameters

### value

Raw header value (string or number of seconds).

`undefined` | `null` | `string` | `number`

### nowMs

`number` = `...`

Reference "now" in ms for HTTP-date math (defaults to `Date.now()`).

## Returns

`undefined` \| `number`
