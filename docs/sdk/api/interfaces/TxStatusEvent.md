# Interface: TxStatusEvent

Status update emitted by [TransactionQueue](../classes/TransactionQueue.md) for the step at `index`.

## Properties

### dryRun?

```ts
optional dryRun: boolean;
```

When `true`, the event reflects a dry-run (simulate-only) execution rather
than a real on-chain submission. A dry-run `confirmed` event carries no
`hash`; consumers can use this flag to distinguish simulated success from an
actual broadcast.

***

### error?

```ts
optional error: string;
```

***

### hash?

```ts
optional hash: string;
```

***

### index

```ts
index: number;
```

***

### resourceFee?

```ts
optional resourceFee: string;
```

Resource fee returned by simulation (present when status is "simulated" or later).

***

### status

```ts
status: TxStatus;
```

***

### xdr

```ts
xdr: string;
```
