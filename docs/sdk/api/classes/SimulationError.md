# Class: SimulationError

Thrown when transaction simulation fails. Contains the full diagnostic event log.

## Extends

- [`LinkoraError`](LinkoraError.md)

## Constructors

### new SimulationError()

```ts
new SimulationError(
   message, 
   eventLog?, 
   originalError?, 
   error?, 
   hostError?): SimulationError
```

#### Parameters

##### message

`string`

##### eventLog?

`unknown`

##### originalError?

`unknown`

##### error?

`string`

##### hostError?

`string`

#### Returns

[`SimulationError`](SimulationError.md)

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

### error?

```ts
optional error: string;
```

***

### eventLog?

```ts
readonly optional eventLog: unknown;
```

***

### hostError?

```ts
optional hostError: string;
```

***

### originalError?

```ts
readonly optional originalError: unknown;
```

#### Inherited from

[`LinkoraError`](LinkoraError.md).[`originalError`](LinkoraError.md#originalerror-1)
