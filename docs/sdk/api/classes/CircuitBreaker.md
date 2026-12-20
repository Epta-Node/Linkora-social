# Class: CircuitBreaker

A minimal consecutive-failure circuit breaker.

It opens once `threshold` retryable failures occur back-to-back and stays
open until [reset](CircuitBreaker.md#reset) (or a subsequent success) closes it.

## Constructors

### new CircuitBreaker()

```ts
new CircuitBreaker(threshold): CircuitBreaker
```

#### Parameters

##### threshold

`number`

#### Returns

[`CircuitBreaker`](CircuitBreaker.md)

## Accessors

### failures

#### Get Signature

```ts
get failures(): number
```

Number of consecutive failures currently recorded.

##### Returns

`number`

***

### isOpen

#### Get Signature

```ts
get isOpen(): boolean
```

Whether the breaker is currently open (tripped).

##### Returns

`boolean`

## Methods

### recordFailure()

```ts
recordFailure(): void
```

Record a failed operation; opens the breaker once the threshold is reached.

#### Returns

`void`

***

### recordSuccess()

```ts
recordSuccess(): void
```

Record a successful operation, closing the breaker and clearing the count.

#### Returns

`void`

***

### reset()

```ts
reset(): void
```

Force the breaker closed and reset the failure count.

#### Returns

`void`
