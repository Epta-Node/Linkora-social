# Function: stellarAssetContractId()

```ts
function stellarAssetContractId(balance, networkPassphrase): null | string
```

Contract ID of the Stellar Asset Contract (SAC) that wraps a classic Horizon
balance, i.e. the token address Soroban contracts such as Linkora's `tip`
expect. Native XLM maps to the native SAC. Returns `null` for balances that
have no SAC (liquidity-pool shares) or lack an asset code/issuer.

## Parameters

### balance

`Pick`\<[`ClassicBalance`](../interfaces/ClassicBalance.md), `"asset_type"` \| `"asset_code"` \| `"asset_issuer"`\>

### networkPassphrase

`string` = `DEFAULT_NETWORK`

## Returns

`null` \| `string`
