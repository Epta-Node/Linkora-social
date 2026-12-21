#!/usr/bin/env bash
# Measure per-function CPU instruction costs of the core LinkoraContract entry
# points and enforce the budgets recorded in packages/contracts/gas-budgets.json
# (issue #2023).
#
#   1. Builds the release WASM with the stellar CLI (`stellar contract build`),
#      i.e. the exact artifact that would be deployed.
#   2. Runs the metering harness (packages/contracts/contracts/linkora-wasm-tests/
#      tests/gas_budget.rs) against that WASM. It invokes each core function as
#      its own top-level call and records the CPU instructions, memory and
#      ledger entries the Soroban host meters for it.
#   3. Writes a JSON report and exits non-zero if any function exceeds its
#      recorded instruction budget.
#
# Usage:
#   scripts/measure-contract-costs.sh [--update] [--report <path>] [--wasm <path>]
#
#   --update        Rewrite gas-budgets.json from the current measurements
#                   (budget = measured + headroom_percent, rounded up to 1k).
#                   Use after an intentional cost change and commit the file.
#   --report PATH   Where to write the JSON report
#                   (default: packages/contracts/target/gas-report.json).
#   --wasm PATH     Measure an existing WASM instead of building one
#                   (skips the stellar CLI build step).
#
# Requirements: Rust with the wasm32v1-none target and the stellar CLI
# (CI pins the version in .github/workflows/contract-gas-budget.yml).

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTRACTS="$ROOT/packages/contracts"
REPORT="$CONTRACTS/target/gas-report.json"
WASM=""
UPDATE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --update) UPDATE=1 ;;
    --report) REPORT="$2"; shift ;;
    --wasm) WASM="$2"; shift ;;
    -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

if [ -z "$WASM" ]; then
  if ! command -v stellar >/dev/null 2>&1; then
    echo "error: the stellar CLI is required (cargo install --locked stellar-cli)," >&2
    echo "       or pass --wasm <path> to measure an already-built WASM." >&2
    exit 1
  fi
  OUT_DIR="$CONTRACTS/target/gas-wasm"
  mkdir -p "$OUT_DIR"
  echo "==> stellar $(stellar --version | head -n1)"
  echo "==> Building linkora-contracts with the stellar CLI"
  stellar contract build \
    --manifest-path "$CONTRACTS/Cargo.toml" \
    --package linkora-contracts \
    --out-dir "$OUT_DIR"
  WASM="$OUT_DIR/linkora_contracts.wasm"
fi

WASM="$(cd "$(dirname "$WASM")" && pwd)/$(basename "$WASM")"
mkdir -p "$(dirname "$REPORT")"
REPORT="$(cd "$(dirname "$REPORT")" && pwd)/$(basename "$REPORT")"
echo "==> Measuring $WASM ($(wc -c <"$WASM") bytes)"

export LINKORA_WASM="$WASM"
export GAS_REPORT="$REPORT"
export GAS_BUDGET_FILE="$CONTRACTS/gas-budgets.json"
if [ "$UPDATE" = 1 ]; then
  export GAS_BUDGET_UPDATE=1
fi

cd "$CONTRACTS"
cargo test -p linkora-wasm-tests --test gas_budget -- \
  --ignored --nocapture --test-threads=1 measure_core_function_costs
