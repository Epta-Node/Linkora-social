# Interface: QueueStep

A single transaction step in a [TransactionQueue](../classes/TransactionQueue.md).

## Properties

### rollback()?

```ts
optional rollback: () => void | Promise<void>;
```

Called (in reverse order) if a subsequent step fails.

#### Returns

`void` \| `Promise`\<`void`\>

***

### stepTimeoutMs?

```ts
optional stepTimeoutMs: number;
```

Per-step timeout override in milliseconds. When set, supersedes the
queue-level `stepTimeoutMs` for this step only.

***

### xdr

```ts
xdr: string;
```

Base-64 XDR of the unsigned transaction envelope.
