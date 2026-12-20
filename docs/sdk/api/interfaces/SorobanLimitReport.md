# Interface: SorobanLimitReport

Result of [checkSorobanLimits](../functions/checkSorobanLimits.md): measured metrics, the limits used and any warnings.

## Properties

### limits

```ts
limits: object;
```

#### MAX\_FOOTPRINT\_ENTRIES

```ts
MAX_FOOTPRINT_ENTRIES: number = 40;
```

#### MAX\_INSTRUCTIONS

```ts
MAX_INSTRUCTIONS: number = 100_000_000;
```

#### MAX\_OPERATIONS

```ts
MAX_OPERATIONS: number = 100;
```

#### MAX\_XDR\_SIZE\_BYTES

```ts
MAX_XDR_SIZE_BYTES: number = 130_000;
```

***

### metrics

```ts
metrics: object;
```

#### footprintEntries?

```ts
optional footprintEntries: number;
```

#### instructions?

```ts
optional instructions: number;
```

#### opCount

```ts
opCount: number;
```

#### xdrSizeBytes

```ts
xdrSizeBytes: number;
```

***

### warnings

```ts
warnings: string[];
```

***

### withinLimits

```ts
withinLimits: boolean;
```
