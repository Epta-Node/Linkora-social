# Interface: SorobanEvent

Raw contract event as returned by Soroban RPC `getEvents` (topics and data are base64 XDR `ScVal`s).

## Properties

### contractId?

```ts
optional contractId: string;
```

***

### data?

```ts
optional data: string;
```

***

### id?

```ts
optional id: string;
```

***

### ledger?

```ts
optional ledger: number;
```

***

### ledgerClosedAt?

```ts
optional ledgerClosedAt: string;
```

***

### pagingToken?

```ts
optional pagingToken: string;
```

***

### topic?

```ts
optional topic: string[];
```

***

### topics?

```ts
optional topics: string[];
```

***

### txHash?

```ts
optional txHash: string;
```

***

### type?

```ts
optional type: string;
```

***

### value?

```ts
optional value: string;
```
