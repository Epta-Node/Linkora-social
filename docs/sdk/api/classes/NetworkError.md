# Class: NetworkError

Thrown on RPC / network-level failures (connection refused, timeout, non-200
HTTP responses from Soroban RPC, Horizon, or the relay).

## Extends

- [`LinkoraError`](LinkoraError.md)

## Constructors

### new NetworkError()

```ts
new NetworkError(
   message, 
   details?, 
   originalError?): NetworkError
```

#### Parameters

##### message

`string`

##### details?

`Record`\<`string`, `unknown`\>

##### originalError?

`unknown`

#### Returns

[`NetworkError`](NetworkError.md)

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
