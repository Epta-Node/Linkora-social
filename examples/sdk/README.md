# SDK examples

Runnable examples for [`linkora-sdk`](../../packages/sdk/README.md).

## Files

- [`node-example.ts`](./node-example.ts) — Node.js runtime example: initializing `LinkoraClient`, reading profile/post data, and preparing a write transaction.
- [`browser-example.html`](./browser-example.html) — browser example for loading and using the SDK.
- [`pagination-example.ts`](./pagination-example.ts) — walks two consecutive cursor-paginated pages using `fetchPageWithCursor`, printing page boundaries and the terminal cursor. Defaults to Stellar testnet so it runs without edits.

## Running the pagination example

```bash
node --loader ts-node/esm examples/sdk/pagination-example.ts
```

Optional overrides: `STELLAR_RPC_URL`, `STELLAR_NETWORK_PASSPHRASE`, `LINKORA_CONTRACT_ID`, and `USER_ADDRESS`.
