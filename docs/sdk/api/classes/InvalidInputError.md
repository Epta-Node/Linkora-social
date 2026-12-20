# Class: ~~InvalidInputError~~

## Deprecated

Use ValidationError instead. Kept as an alias for backward compatibility.

## Extends

- [`ValidationError`](ValidationError.md)

## Constructors

### new InvalidInputError()

```ts
new InvalidInputError(
   message, 
   details?, 
   originalError?): InvalidInputError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`InvalidInputError`](InvalidInputError.md)

#### Overrides

[`ValidationError`](ValidationError.md).[`constructor`](ValidationError.md#constructors)

## Properties

### ~~code~~

```ts
readonly code: string = "LINKORA_ERROR";
```

#### Inherited from

[`ValidationError`](ValidationError.md).[`code`](ValidationError.md#code)

***

### ~~details?~~

```ts
readonly optional details: Record<string, unknown>;
```

#### Inherited from

[`ValidationError`](ValidationError.md).[`details`](ValidationError.md#details-1)

***

### ~~originalError?~~

```ts
readonly optional originalError: unknown;
```

#### Inherited from

[`ValidationError`](ValidationError.md).[`originalError`](ValidationError.md#originalerror-1)
