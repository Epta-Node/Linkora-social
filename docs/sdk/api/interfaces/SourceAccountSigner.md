# Interface: SourceAccountSigner

Signer that can optionally report its public key, used to check the transaction source.

## Properties

### getPublicKey()?

```ts
optional getPublicKey: () => string | Promise<string>;
```

#### Returns

`string` \| `Promise`\<`string`\>
