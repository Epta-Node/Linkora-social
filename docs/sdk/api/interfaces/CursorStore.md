# Interface: CursorStore

Persistent storage for the last processed event cursor (paging token).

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
