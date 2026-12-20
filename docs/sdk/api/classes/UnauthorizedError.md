# Class: UnauthorizedError

Thrown when the caller is unauthorized (e.g., trying to modify another user's post,
pool withdraw without being a pool admin, or trying to interact with a blocker).

## Extends

- [`LinkoraError`](LinkoraError.md)

## Constructors

### new UnauthorizedError()

```ts
new UnauthorizedError(
   message, 
   details?, 
   originalError?): UnauthorizedError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`UnauthorizedError`](UnauthorizedError.md)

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
