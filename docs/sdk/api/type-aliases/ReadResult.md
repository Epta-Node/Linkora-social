# Type Alias: ReadResult\<T\>

```ts
type ReadResult<T> = 
  | {
  absent: false;
  ok: true;
  value: T;
 }
  | {
  absent: true;
  ok: true;
  value: null;
 }
  | {
  error: LinkoraError;
  ok: false;
};
```

Discriminated result type for on-chain read operations.
Callers can explicitly distinguish valid data, genuinely empty/absent data, and errors.

## Type Parameters

• **T**
