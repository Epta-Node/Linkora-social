# Class: LinkoraError

Base class for all Linkora SDK errors.

## Extends

- `Error`

## Extended by

- [`NotFoundError`](NotFoundError.md)
- [`UnauthorizedError`](UnauthorizedError.md)
- [`InsufficientBalanceError`](InsufficientBalanceError.md)
- [`CooldownError`](CooldownError.md)
- [`InvalidManifestError`](InvalidManifestError.md)
- [`SimulationError`](SimulationError.md)
- [`ValidationError`](ValidationError.md)
- [`NetworkError`](NetworkError.md)
- [`SigningError`](SigningError.md)
- [`TimeoutError`](TimeoutError.md)
- [`RetryExhaustedError`](RetryExhaustedError.md)
- [`ContractError`](ContractError.md)
- [`CircuitBreakerError`](CircuitBreakerError.md)
- [`VersionMismatchError`](VersionMismatchError.md)
- [`InvalidSignedTransactionError`](InvalidSignedTransactionError.md)

## Constructors

### new LinkoraError()

```ts
new LinkoraError(
   message, 
   code, 
   details?, 
   originalError?): LinkoraError
```

#### Parameters

##### message

`string`

##### code

`string` = `"LINKORA_ERROR"`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`LinkoraError`](LinkoraError.md)

#### Overrides

```ts
Error.constructor
```

## Properties

### code

```ts
readonly code: string = "LINKORA_ERROR";
```

***

### details?

```ts
readonly optional details: Record<string, unknown>;
```

***

### originalError?

```ts
readonly optional originalError: unknown;
```
