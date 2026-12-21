# Class: ContractError

Thrown when an on-chain contract invocation fails (simulation error, contract
FAILED status, or a diagnostic trap returned by Soroban).

## Extends

- [`LinkoraError`](LinkoraError.md)

## Constructors

### new ContractError()

```ts
new ContractError(
   message, 
   details?, 
   originalError?): ContractError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`ContractError`](ContractError.md)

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
