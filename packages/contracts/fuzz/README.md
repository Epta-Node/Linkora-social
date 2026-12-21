# cargo-fuzz targets

Coverage-guided fuzzing for the contracts, complementing the stable
`proptest` suites in `contracts/linkora-contracts/tests/` (see
`contracts/linkora-contracts/tests/FUZZING.md`). This crate is detached
from the contracts workspace, so `cargo test` on stable is unaffected.

## Targets

- `tip_amount` — feeds an arbitrary `i128` amount and fee into the real
  `tip` entry point and asserts invalid amounts (zero, negative,
  `i128::MIN`, `i128::MAX`, above `MAX_PROTOCOL_AMOUNT`) are rejected with
  the typed `ContractError::InvalidAmount` instead of a non-descriptive
  panic, and valid amounts conserve balances exactly. Corpus seeds for the
  boundary amounts live in `corpus/tip_amount/`.

## Running

Requires nightly and `cargo-fuzz`:

```sh
cargo install cargo-fuzz
cd packages/contracts
cargo +nightly fuzz run tip_amount -- -max_total_time=60
```

CI runs the same command for 60 seconds on every push/PR
(`.github/workflows/ci.yml`, `fuzz-tip-amount` job) and fails on any crash.
