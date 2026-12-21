# Class: FreighterSigner

Freighter signer implementation for browser extension.
Works with the Freighter Stellar wallet browser extension.

## Implements

- `Signer`

## Constructors

### new FreighterSigner()

```ts
new FreighterSigner(config): FreighterSigner
```

#### Parameters

##### config

[`FreighterSignerConfig`](../interfaces/FreighterSignerConfig.md) = `{}`

#### Returns

[`FreighterSigner`](FreighterSigner.md)

## Methods

### getPublicKey()

```ts
getPublicKey(): Promise<string>
```

Get the public key from Freighter

#### Returns

`Promise`\<`string`\>

#### Implementation of

```ts
Signer.getPublicKey
```

***

### signTransaction()

```ts
signTransaction(tx): Promise<string>
```

Sign a transaction using Freighter and return the signed XDR string.

The network passphrase configured on this signer is forwarded to Freighter
so the extension can confirm the user is signing on the intended network.

#### Parameters

##### tx

The transaction to sign — either a base64 XDR string or a
  `TransactionLike` object. When a `TransactionLike` is passed its
  `networkPassphrase` property (if present) must match the signer's
  configured passphrase, otherwise a `SigningError` is thrown.

`string` | `TransactionLike`

#### Returns

`Promise`\<`string`\>

The signed transaction envelope as a base64 XDR string.

#### Implementation of

```ts
Signer.signTransaction
```
