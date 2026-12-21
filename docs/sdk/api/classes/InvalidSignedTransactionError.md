# Class: InvalidSignedTransactionError

Thrown when importing a portable signed transaction fails: malformed
payload, tampered XDR (digest mismatch), wrong network, unsigned
envelope, or unparseable XDR (issue #1357).

## Extends

- [`LinkoraError`](LinkoraError.md)

## Constructors

### new InvalidSignedTransactionError()

```ts
new InvalidSignedTransactionError(
   message, 
   details?, 
   originalError?): InvalidSignedTransactionError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`InvalidSignedTransactionError`](InvalidSignedTransactionError.md)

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
