# Class: OfflineBroadcastQueue

In-memory queue of signed transactions that is flushed automatically when the browser comes back online.

## Constructors

### new OfflineBroadcastQueue()

```ts
new OfflineBroadcastQueue(): OfflineBroadcastQueue
```

#### Returns

[`OfflineBroadcastQueue`](OfflineBroadcastQueue.md)

## Methods

### flushQueue()

```ts
flushQueue(broadcaster?): Promise<{
  failed: string[];
  successful: string[];
}>
```

#### Parameters

##### broadcaster?

(`signedXdr`) => `Promise`\<\{
  `hash`: `string`;
 \}\>

#### Returns

`Promise`\<\{
  `failed`: `string`[];
  `successful`: `string`[];
 \}\>

***

### getPendingBroadcasts()

```ts
getPendingBroadcasts(): QueuedTransaction[]
```

#### Returns

[`QueuedTransaction`](../interfaces/QueuedTransaction.md)[]

***

### queueTransaction()

```ts
queueTransaction(signedXdr, operationType): QueuedTransaction
```

#### Parameters

##### signedXdr

`string`

##### operationType

`string` = `"contract_call"`

#### Returns

[`QueuedTransaction`](../interfaces/QueuedTransaction.md)

***

### remove()

```ts
remove(id): void
```

#### Parameters

##### id

`string`

#### Returns

`void`
