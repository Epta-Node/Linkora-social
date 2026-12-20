# Class: ValidationError

Thrown when input validation fails before any on-chain interaction.
Carries a machine-readable `code` and an optional `details` map
(e.g. `{ field: "username", constraint: "max_length" }`).

## Extends

- [`LinkoraError`](LinkoraError.md)

## Extended by

- [`InvalidInputError`](InvalidInputError.md)

## Constructors

### new ValidationError()

```ts
new ValidationError(
   message, 
   details?, 
   originalError?): ValidationError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`ValidationError`](ValidationError.md)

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
