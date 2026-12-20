# Interface: FreighterSignerConfig

Configuration for [FreighterSigner](../classes/FreighterSigner.md).

## Properties

### allowCustomNetwork?

```ts
optional allowCustomNetwork: boolean;
```

When `true`, arbitrary network passphrases are accepted without validation.
Use for private / custom networks. Defaults to `false`.

***

### network?

```ts
optional network: string;
```

The Stellar network passphrase this signer is bound to.

Accepts a well-known name (`"mainnet"` | `"testnet"` | `"futurenet"`) or a
raw passphrase string. When provided, it is validated against the set of
known passphrases (unless `allowCustomNetwork` is `true`) and forwarded to
the Freighter extension on every `signTransaction` call.

Defaults to the mainnet passphrase when omitted.
