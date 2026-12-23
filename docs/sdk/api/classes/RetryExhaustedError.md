# Class: RetryExhaustedError

Raised when every bounded retry attempt for an idempotent request has
failed (issue #1363). Carries the number of attempts made and the final
transport error as `originalError`.

## Extends

- [`LinkoraError`](LinkoraError.md)

## Constructors

### new RetryExhaustedError()

```ts
new RetryExhaustedError(
   message, 
   details?, 
   originalError?): RetryExhaustedError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`RetryExhaustedError`](RetryExhaustedError.md)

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
