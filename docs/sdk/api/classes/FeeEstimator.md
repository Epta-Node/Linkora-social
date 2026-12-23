# Class: FeeEstimator

Returns fee estimates (fixed default stroop amounts converted to XLM and USD), cached for 30 seconds.

## Constructors

### new FeeEstimator()

```ts
new FeeEstimator(rpcUrl): FeeEstimator
```

#### Parameters

##### rpcUrl

`string` = `"https://soroban-testnet.stellar.org"`

#### Returns

[`FeeEstimator`](FeeEstimator.md)

## Methods

### clearCache()

```ts
clearCache(): void
```

#### Returns

`void`

***

### estimateFee()

```ts
estimateFee(options): Promise<FeeEstimate>
```

#### Parameters

##### options

[`EstimateFeeOptions`](../interfaces/EstimateFeeOptions.md)

#### Returns

`Promise`\<[`FeeEstimate`](../interfaces/FeeEstimate.md)\>
