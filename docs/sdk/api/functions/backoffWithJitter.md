# Function: backoffWithJitter()

```ts
function backoffWithJitter(
   attempt, 
   baseDelayMs, 
   maxDelayMs, 
   jitterFactor, 
   random): number
```

Compute a backoff delay in ms for a given zero-based attempt index.

The delay grows exponentially (`baseDelayMs * 2^attempt`), is capped at
`maxDelayMs`, and has up to `jitterFactor * delay` of random jitter added on
top to de-synchronize concurrent retriers (avoiding a thundering herd).

## Parameters

### attempt

`number`

Zero-based attempt index (0 for the first retry).

### baseDelayMs

`number`

Base multiplier for the exponential term.

### maxDelayMs

`number`

Upper bound applied to the exponential term before jitter.

### jitterFactor

`number` = `0.5`

Fraction of the delay used as the jitter window, in [0, 1].

### random

() => `number`

Injectable RNG (defaults to `Math.random`) for deterministic tests.

## Returns

`number`
