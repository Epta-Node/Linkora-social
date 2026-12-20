# Interface: QueuedTransaction

Offline Transaction Broadcast Queue

Implements offline transaction building, local keypair signing, and queued deferred broadcast
with persistent local storage and automatic queue flushing upon network reconnection.

## Properties

### attempts

```ts
attempts: number;
```

***

### createdAt

```ts
createdAt: number;
```

***

### id

```ts
id: string;
```

***

### lastError?

```ts
optional lastError: string;
```

***

### operationType

```ts
operationType: string;
```

***

### sequenceNumber?

```ts
optional sequenceNumber: string;
```

***

### signedXdr

```ts
signedXdr: string;
```
