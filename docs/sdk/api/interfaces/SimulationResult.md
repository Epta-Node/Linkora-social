# Interface: SimulationResult

Outcome of simulating a transaction via [RpcClient.simulateTransaction](RpcClient.md#simulatetransaction).

## Properties

### error?

```ts
optional error: string;
```

Error message when success is false.

***

### resourceFee

```ts
resourceFee: string;
```

Estimated resource fee in stroops as a string.

***

### success

```ts
success: boolean;
```

Whether the simulation succeeded.
