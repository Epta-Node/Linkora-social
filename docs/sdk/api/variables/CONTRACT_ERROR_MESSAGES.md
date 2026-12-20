# Variable: CONTRACT\_ERROR\_MESSAGES

```ts
const CONTRACT_ERROR_MESSAGES: Readonly<Record<ContractErrorCode, string>>;
```

Human-readable message for every [ContractErrorCode](../enumerations/ContractErrorCode.md), mirroring
`ContractError::message()` in the contract and the error table in
`docs/CONTRACT_API.md`.
