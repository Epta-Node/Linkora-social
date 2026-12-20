# Function: paginateList()

```ts
function paginateList<T>(opts): AsyncGenerator<T, void, unknown>
```

Iterate every item of an offset-paged list behind an opaque cursor
(issue #1358).

```ts
for await (const follower of paginateList({
  pageSize: 100,
  fetchPage: (offset, limit) => client.getFollowers(user, offset, limit),
})) {
  console.log(follower);
}
```

## Type Parameters

• **T**

## Parameters

### opts

[`PaginationOptions`](../interfaces/PaginationOptions.md) & `object`

## Returns

`AsyncGenerator`\<`T`, `void`, `unknown`\>
