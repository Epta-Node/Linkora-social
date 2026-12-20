# Interface: PortableSignedTransaction

A portable, tamper-evident representation of a signed transaction.

## Properties

### digest

```ts
digest: string;
```

SHA-256 hex digest of `envelope` — verified on import.

***

### envelope

```ts
envelope: string;
```

Base-64 XDR of the signed transaction envelope.

***

### format

```ts
format: "linkora-sdk/signed-transaction";
```

***

### networkPassphrase

```ts
networkPassphrase: string;
```

Network the transaction targets (e.g. `Test SDF Network ; September 2015`).

***

### version

```ts
version: number;
```
