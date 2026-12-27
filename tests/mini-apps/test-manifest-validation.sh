#!/usr/bin/env bash
# tests/mini-apps/test-manifest-validation.sh
#
# Test suite for scripts/validate-manifests.sh
#
# Checks:
#   1. Valid example manifests pass cleanly.
#   2. Each invalid fixture is rejected with a precise path error.
#   3. The script exits non-zero when any manifest is invalid.
#   4. The script exits non-zero when no manifests are found.
#
# No external services or Docker required; runs in well under a minute.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CLI="${REPO_ROOT}/scripts/validate-manifests.sh"
FIXTURES="${REPO_ROOT}/tests/mini-apps/fixtures"

PASS=0
FAIL=0

# ── helpers ────────────────────────────────────────────────────────────────

pass() { echo "  PASS  $1"; (( PASS++ )) || true; }
fail() { echo "  FAIL  $1"; echo "        $2"; (( FAIL++ )) || true; }

assert_exit_zero() {
  local label="$1"; shift
  if "$@" > /dev/null 2>&1; then
    pass "$label"
  else
    fail "$label" "expected exit 0, got non-zero"
  fi
}

assert_exit_nonzero() {
  local label="$1"; shift
  if ! "$@" > /dev/null 2>&1; then
    pass "$label"
  else
    fail "$label" "expected non-zero exit, got 0"
  fi
}

assert_output_contains() {
  local label="$1"
  local pattern="$2"; shift 2
  local output
  # Use a subshell so the non-zero exit from the CLI does not abort the suite
  output="$(set +e; "$@" 2>&1; true)"
  if echo "$output" | grep -qF "$pattern"; then
    pass "$label"
  else
    fail "$label" "expected output to contain: ${pattern}"
    echo "        actual output:"
    echo "$output" | sed 's/^/        /'
  fi
}

# ── 1. Valid fixtures ──────────────────────────────────────────────────────

echo ""
echo "1. Valid fixtures"

assert_exit_zero \
  "valid fixture passes with exit 0" \
  bash "$CLI" "${FIXTURES}/valid"

assert_output_contains \
  "valid fixture prints ✓ for each file" \
  "✓" \
  bash "$CLI" "${FIXTURES}/valid"

# ── 2. Invalid fixtures ────────────────────────────────────────────────────

echo ""
echo "2. Invalid fixtures — per-violation path errors"

# missing required field: version
assert_exit_nonzero \
  "missing 'version' field → non-zero exit" \
  bash "$CLI" "${FIXTURES}/invalid/missing-version"

assert_output_contains \
  "missing 'version' → error mentions 'version'" \
  "version" \
  bash "$CLI" "${FIXTURES}/invalid/missing-version"

# disallowed permission enum values
assert_exit_nonzero \
  "old-style permission names → non-zero exit" \
  bash "$CLI" "${FIXTURES}/invalid/bad-permissions"

assert_output_contains \
  "bad permissions → error mentions '/permissions/0'" \
  "/permissions/0" \
  bash "$CLI" "${FIXTURES}/invalid/bad-permissions"

# extra properties (additionalProperties: false)
assert_exit_nonzero \
  "extra fields → non-zero exit" \
  bash "$CLI" "${FIXTURES}/invalid/extra-fields"

assert_output_contains \
  "extra fields → error mentions additional properties" \
  "additional properties" \
  bash "$CLI" "${FIXTURES}/invalid/extra-fields"

# version not matching semver pattern
assert_exit_nonzero \
  "bad version string → non-zero exit" \
  bash "$CLI" "${FIXTURES}/invalid/bad-version"

assert_output_contains \
  "bad version → error mentions '/version'" \
  "/version" \
  bash "$CLI" "${FIXTURES}/invalid/bad-version"

# ── 3. Mixed directory (some valid, some invalid) ─────────────────────────

echo ""
echo "3. Mixed: any invalid manifest fails the whole run"

assert_exit_nonzero \
  "directory with invalid fixtures exits non-zero" \
  bash "$CLI" "${FIXTURES}/invalid"

# ── 4. Edge cases ─────────────────────────────────────────────────────────

echo ""
echo "4. Edge cases"

assert_exit_nonzero \
  "non-existent path exits non-zero" \
  bash "$CLI" "${FIXTURES}/does-not-exist"

# ── 5. Example apps ───────────────────────────────────────────────────────

echo ""
echo "5. Example mini-app manifests"

assert_exit_zero \
  "examples/mini-apps all pass" \
  bash "$CLI" "${REPO_ROOT}/examples/mini-apps"

# ── summary ───────────────────────────────────────────────────────────────

echo ""
TOTAL=$(( PASS + FAIL ))
echo "${PASS}/${TOTAL} tests passed."

if [[ $FAIL -gt 0 ]]; then
  echo "Some tests failed." >&2
  exit 1
fi
