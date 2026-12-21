# Interface: Page\<T\>

One page of list results plus the cursor for the next page.

## Type Parameters

• **T**

## Properties

### items

```ts
items: T[];
```

***

### nextCursor?

```ts
optional nextCursor: string;
```

Opaque cursor pointing at the next page. Absent when the list is
exhausted. Never expose or interpret its internal value.
