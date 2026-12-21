# Type Alias: LikeEvent

```ts
type LikeEvent = BaseLinkoraEvent & Omit<Gen.LikePostEvent, "type"> & object;
```

Emitted when `user` likes the post `post_id` (re-exported from the package root as `LikeEvent`).

## Type declaration

### type

```ts
type: "like";
```
