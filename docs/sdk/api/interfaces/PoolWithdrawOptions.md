# Interface: PoolWithdrawOptions

Slippage protection options for pool withdrawals.

- `minOut`: minimum amount the recipient must receive. The withdrawal
  reverts when the pool would deliver less than this.
- `deadline`: Unix timestamp after which the withdrawal is no longer valid.

## Properties

### deadline?

```ts
optional deadline: number | bigint;
```

***

### minOut?

```ts
optional minOut: number | bigint;
```
