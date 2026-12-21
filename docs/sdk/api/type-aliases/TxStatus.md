# Type Alias: TxStatus

```ts
type TxStatus = 
  | "pending"
  | "simulated"
  | "submitted"
  | "confirmed"
  | "failed"
  | "unconfirmed"
  | "lost";
```

Status of a queued transaction step, emitted at each state transition.
