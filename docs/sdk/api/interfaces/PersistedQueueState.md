# Interface: PersistedQueueState

Snapshot of queue + retry state saved by the persistence adapter.

## Properties

### savedAt

```ts
savedAt: number;
```

Epoch milliseconds when the snapshot was written.

***

### steps

```ts
steps: PersistedQueueStep[];
```
