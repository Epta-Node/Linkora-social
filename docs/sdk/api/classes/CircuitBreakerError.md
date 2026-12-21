# Class: CircuitBreakerError

Thrown when the retry circuit breaker opens after too many consecutive
retryable failures. Signals that the transaction queue has been paused and
the RPC endpoint should be treated as unhealthy until it recovers.

## Extends

- [`LinkoraError`](LinkoraError.md)

## Constructors

### new CircuitBreakerError()

```ts
new CircuitBreakerError(
   message, 
   details?, 
   originalError?): CircuitBreakerError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`CircuitBreakerError`](CircuitBreakerError.md)

#### Overrides

[`LinkoraError`](LinkoraError.md).[`constructor`](LinkoraError.md#constructors)

## Properties

### code

```ts
readonly code: string = "LINKORA_ERROR";
```

#### Inherited from

[`LinkoraError`](LinkoraError.md).[`code`](LinkoraError.md#code-1)

***

### details?

```ts
readonly optional details: Record<string, unknown>;
```

#### Inherited from

[`LinkoraError`](LinkoraError.md).[`details`](LinkoraError.md#details-1)

***

### originalError?

```ts
readonly optional originalError: unknown;
```

#### Inherited from

[`LinkoraError`](LinkoraError.md).[`originalError`](LinkoraError.md#originalerror-1)
