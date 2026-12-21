# Interface: QueuePersistence

Optional storage adapter (issue #1355) that lets a host app survive a
restart: queue and retry state is written through `save` at every durable
transition, and [TransactionQueue.resume](../classes/TransactionQueue.md#resume) reloads it to reconcile
sent-but-unconfirmed transactions.

## Methods

### clear()

```ts
clear(): Promise<void>
```

#### Returns

`Promise`\<`void`\>

***

### load()

```ts
load(): Promise<undefined | PersistedQueueState>
```

#### Returns

`Promise`\<`undefined` \| [`PersistedQueueState`](PersistedQueueState.md)\>

***

### save()

```ts
save(state): Promise<void>
```

#### Parameters

##### state

[`PersistedQueueState`](PersistedQueueState.md)

#### Returns

`Promise`\<`void`\>
