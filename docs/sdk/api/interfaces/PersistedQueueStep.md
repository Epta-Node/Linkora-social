# Interface: PersistedQueueStep

Durable, per-step record persisted by a [QueuePersistence](QueuePersistence.md) adapter
(issue #1355). Rollback callbacks are functions and cannot be serialized;
after a restart the resumed queue therefore reports `lost` / `unconfirmed`
status events instead of replaying rollbacks.

## Properties

### hash?

```ts
optional hash: string;
```

Transaction hash once the step has been submitted.

***

### resourceFee?

```ts
optional resourceFee: string;
```

***

### status

```ts
status: "pending" | "simulated" | "submitted" | "confirmed";
```

Durable status at save time.

***

### stepTimeoutMs?

```ts
optional stepTimeoutMs: number;
```

***

### xdr

```ts
xdr: string;
```
