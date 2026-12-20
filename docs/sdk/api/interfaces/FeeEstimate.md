# Interface: FeeEstimate

Fee Estimation Module

Simulates transactions against Stellar/Soroban RPC to provide accurate upfront fee estimates,
including base network fees and Soroban resource fees, converted to XLM and USD with a 30s cache.

## Properties

### baseFee

```ts
baseFee: string;
```

***

### cachedAt

```ts
cachedAt: number;
```

***

### feeUsd

```ts
feeUsd: string;
```

***

### feeXlm

```ts
feeXlm: string;
```

***

### sorobanResourceFee

```ts
sorobanResourceFee: string;
```

***

### totalFee

```ts
totalFee: string;
```
