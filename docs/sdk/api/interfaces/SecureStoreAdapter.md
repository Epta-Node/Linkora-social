# Interface: SecureStoreAdapter

Minimal async key-value interface compatible with Expo SecureStore.

## Methods

### deleteItemAsync()

```ts
deleteItemAsync(key): Promise<void>
```

#### Parameters

##### key

`string`

#### Returns

`Promise`\<`void`\>

***

### getItemAsync()

```ts
getItemAsync(key): Promise<null | string>
```

#### Parameters

##### key

`string`

#### Returns

`Promise`\<`null` \| `string`\>

***

### setItemAsync()

```ts
setItemAsync(key, value): Promise<void>
```

#### Parameters

##### key

`string`

##### value

`string`

#### Returns

`Promise`\<`void`\>
