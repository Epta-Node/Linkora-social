# Interface: PaginationOptions

Options controlling cursor-based list pagination.

## Properties

### cursor?

```ts
optional cursor: string;
```

Opaque cursor token returned by a previous page. When provided, iteration
resumes from the position encoded in the cursor rather than the start.

***

### maxPages?

```ts
optional maxPages: number;
```

Hard cap on the number of pages walked (safety guard, default 100).

***

### pageSize?

```ts
optional pageSize: number;
```

Items per page (default 100).
