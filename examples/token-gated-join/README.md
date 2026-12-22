# Token-gated pool join (pre-check)

This example demonstrates the SDK token-gating helper for gated pool entry.

It reads a user's token balance and compares it against a threshold before
attempting `join_pool`, returning a structured pass/fail result with shortfall.

## Run (from repo root, after build/setup)

```bash
LINKORA_CONTRACT_ID=... \
GATE_TOKEN_CONTRACT_ID=... \
USER_ADDRESS=G... \
GATE_THRESHOLD=10000000 \
node --loader ts-node/esm examples/token-gated-join/index.ts
```

Use the real gate token and threshold configured for the pool.
