# Type Alias: FollowEvent

```ts
type FollowEvent = BaseLinkoraEvent & Omit<Gen.FollowEvent, "type"> & object;
```

Emitted when `follower` starts following `followee`.

## Type declaration

### type

```ts
type: "follow";
```
