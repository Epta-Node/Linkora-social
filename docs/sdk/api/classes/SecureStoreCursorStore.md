# Class: SecureStoreCursorStore

[CursorStore](../interfaces/CursorStore.md) backed by a [SecureStoreAdapter](../interfaces/SecureStoreAdapter.md) (React Native / Expo).

## Implements

- [`CursorStore`](../interfaces/CursorStore.md)

## Constructors

### new SecureStoreCursorStore()

```ts
new SecureStoreCursorStore(secureStore, key): SecureStoreCursorStore
```

#### Parameters

##### secureStore

[`SecureStoreAdapter`](../interfaces/SecureStoreAdapter.md)

##### key

`string` = `"linkora:lastEventCursor"`

#### Returns

[`SecureStoreCursorStore`](SecureStoreCursorStore.md)

## Methods

### clear()

```ts
clear(): Promise<void>
```

Clear the stored cursor.

#### Returns

`Promise`\<`void`\>

A promise that resolves when the cursor is cleared.

#### Example

```ts
await store.clear();
console.log("Cursor cleared");
```

#### Implementation of

[`CursorStore`](../interfaces/CursorStore.md).[`clear`](../interfaces/CursorStore.md#clear)

***

### get()

```ts
get(): Promise<undefined | string>
```

Get the current cursor.

#### Returns

`Promise`\<`undefined` \| `string`\>

A promise that resolves to the cursor string, or undefined if none exists.

#### Example

```ts
const cursor = await store.get();
console.log("Current cursor:", cursor);
```

#### Implementation of

[`CursorStore`](../interfaces/CursorStore.md).[`get`](../interfaces/CursorStore.md#get)

***

### set()

```ts
set(cursor): Promise<void>
```

Set a new cursor.

#### Parameters

##### cursor

`string`

The new cursor string (e.g., pagingToken).

#### Returns

`Promise`\<`void`\>

A promise that resolves when the cursor is saved.

#### Example

```ts
await store.set("123456789-1");
console.log("Cursor updated");
```

#### Implementation of

[`CursorStore`](../interfaces/CursorStore.md).[`set`](../interfaces/CursorStore.md#set)
