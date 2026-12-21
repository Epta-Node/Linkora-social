# Class: InsufficientBalanceError

Thrown when the caller has insufficient funds or insufficient token allowance for operations.

## Extends

- [`LinkoraError`](LinkoraError.md)

## Constructors

### new InsufficientBalanceError()

```ts
new InsufficientBalanceError(
   message, 
   details?, 
   originalError?): InsufficientBalanceError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`InsufficientBalanceError`](InsufficientBalanceError.md)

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
