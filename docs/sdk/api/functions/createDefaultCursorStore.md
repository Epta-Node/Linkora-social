# Function: createDefaultCursorStore()

```ts
function createDefaultCursorStore(keyOrPath?): CursorStore
```

Create an appropriate default CursorStore based on the environment.
Uses LocalStorage in browsers, SecureStore in React Native/Expo,
File-based storage in Node.js, and falls back to Memory storage.

## Parameters

### keyOrPath?

`string`

Optional key or file path for the storage.

## Returns

[`CursorStore`](../interfaces/CursorStore.md)

A platform-appropriate CursorStore implementation.

## Example

```ts
const store = createDefaultCursorStore();
await store.set("12345-1");
```
