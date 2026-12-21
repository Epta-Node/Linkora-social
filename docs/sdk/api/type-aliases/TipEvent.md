# Type Alias: TipEvent

```ts
type TipEvent = BaseLinkoraEvent & Omit<Gen.TipEvent, "type"> & object;
```

Emitted when a post is tipped; `amount` and `fee` are in the tip token's base units.

## Type declaration

### type

```ts
type: "tip";
```
