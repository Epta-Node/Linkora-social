# Interface: KeyRotationResult

## Properties

### currentKey

```ts
currentKey: Uint8Array;
```

The current on-chain key (always present when `onChainKey` was provided).

***

### rotated

```ts
rotated: boolean;
```

`true` when the on-chain key differs from the cached key.
