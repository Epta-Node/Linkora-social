# Interface: RpcHealthResult

Result of a single RPC health check, including the network passphrase comparison.

## Properties

### error?

```ts
optional error: string;
```

***

### expectedNetworkPassphrase

```ts
expectedNetworkPassphrase: string;
```

***

### healthy

```ts
healthy: boolean;
```

***

### latestLedgerSequence?

```ts
optional latestLedgerSequence: number;
```

***

### networkPassphrase?

```ts
optional networkPassphrase: string;
```
