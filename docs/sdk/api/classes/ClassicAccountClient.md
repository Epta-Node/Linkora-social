# Class: ClassicAccountClient

Documented SDK client surface for Stellar classic-account operations (Horizon API).
Handles account sequence fetching, XLM native balances, and asset trustlines.

## Constructors

### new ClassicAccountClient()

```ts
new ClassicAccountClient(config): ClassicAccountClient
```

#### Parameters

##### config

[`ClassicAccountConfig`](../interfaces/ClassicAccountConfig.md) = `{}`

#### Returns

[`ClassicAccountClient`](ClassicAccountClient.md)

## Methods

### getAccount()

```ts
getAccount(address): Promise<ClassicAccountInfo>
```

Fetch classic account details from Horizon.

#### Parameters

##### address

`string`

Stellar public key of the account.

#### Returns

`Promise`\<[`ClassicAccountInfo`](../interfaces/ClassicAccountInfo.md)\>

***

### getAccountBalances()

```ts
getAccountBalances(address): Promise<ClassicBalance[]>
```

Fetch all balances (native XLM + assets) for an account.

#### Parameters

##### address

`string`

Stellar public key of the account.

#### Returns

`Promise`\<[`ClassicBalance`](../interfaces/ClassicBalance.md)[]\>

***

### getAccountTrustlines()

```ts
getAccountTrustlines(address): Promise<ClassicBalance[]>
```

Fetch non-native asset trustlines for an account.

#### Parameters

##### address

`string`

Stellar public key of the account.

#### Returns

`Promise`\<[`ClassicBalance`](../interfaces/ClassicBalance.md)[]\>

***

### getHorizonUrl()

```ts
getHorizonUrl(): string
```

Get the configured Horizon URL endpoint.

#### Returns

`string`
