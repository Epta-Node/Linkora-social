# Class: CooldownError

Thrown when the tipping cooldown window is active.

## Extends

- [`LinkoraError`](LinkoraError.md)

## Constructors

### new CooldownError()

```ts
new CooldownError(
   message, 
   details?, 
   originalError?): CooldownError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`CooldownError`](CooldownError.md)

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
