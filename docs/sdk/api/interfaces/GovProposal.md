# Interface: GovProposal

A governance proposal to change a protocol [GovParameter](../enumerations/GovParameter.md), with its vote tallies.

## Properties

### created\_ledger

```ts
created_ledger: number;
```

***

### id

```ts
id: bigint;
```

***

### new\_address

```ts
new_address: null | string;
```

***

### new\_value

```ts
new_value: bigint;
```

***

### parameter

```ts
parameter: GovParameter;
```

***

### proposer

```ts
proposer: string;
```

***

### status

```ts
status: GovStatus;
```

***

### votes\_against

```ts
votes_against: number;
```

***

### votes\_for

```ts
votes_for: number;
```
