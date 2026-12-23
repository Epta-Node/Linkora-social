# Function: fetchPageWithCursor()

```ts
function fetchPageWithCursor<T>(opts): Promise<Page<T>>
```

Fetch ONE page through the opaque-cursor contract (issue #1358).

`fetchPage` receives the decoded offset and page size and returns the
items at that window. The next cursor is present when the page came back
full (indicating more items may exist) and absent otherwise.

## Type Parameters

• **T**

## Parameters

### opts

#### cursor?

`string`

Opaque cursor from a previous page; omit for the first page.

#### fetchPage

(`offset`, `limit`) => `Promise`\<`T`[]\>

Offset+limit page fetcher (one SDK list method).

#### pageSize?

`number`

Items per page (default 100).

## Returns

`Promise`\<[`Page`](../interfaces/Page.md)\<`T`\>\>
