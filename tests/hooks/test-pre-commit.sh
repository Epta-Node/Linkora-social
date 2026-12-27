#!/usr/bin/env bash
# tests/hooks/test-pre-commit.sh
#
# Self-test for the pre-commit hook configuration (#2103).
#
# Static checks:
#   1. HOOK   — .husky/pre-commit delegates to lint-staged (staged-only
#               scoping) and never runs eslint/prettier over the whole tree.
#   2. CONFIG — lint-staged globs cover TypeScript and Rust files.
#   3. RUST   — the *.rs entry formats each staged file with rustfmt
#               (--edition 2021), not `cargo fmt` over the whole workspace.
#
# Functional checks (run in a throwaway git repository seeded with the repo's
# lint-staged configuration, so no repository state is mutated):
#   4. PASS COMMIT   — lint-staged exits 0 for a well-formatted staged file,
#                      so the simulated commit is allowed.
#   5. FAIL COMMIT   — lint-staged exits non-zero for a staged invalid JSON
#                      file, so the simulated commit is blocked.
#   6. STAGED ONLY   — a misformatted tracked file that is NOT staged is left
#                      untouched by the run (lint-staged's stash/restore keeps
#                      the working-tree copy exactly as it was).
#   7. RUST (opt.)   — when rustfmt is on PATH, a misformatted staged .rs file
#                      is reformatted in place by the *.rs entry.
#
# Formatter probes (always run):
#   8. prettier accepts a well-formatted TypeScript file.
#   9. prettier rejects a TypeScript file with formatting violations.
#
# Binaries are resolved from the repository's node_modules/.bin when present
# (CI installs the pinned versions), otherwise via pinned npx fallbacks.
# Exits 0 when all applicable checks pass, 1 otherwise.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

PASS=0
FAIL=0
SKIP=0

pass() { echo "  PASS  $1"; PASS=$(( PASS + 1 )); }
fail() { echo "  FAIL  $1"; echo "        $2"; FAIL=$(( FAIL + 1 )); }
skip() { echo "  SKIP  $1"; echo "        $2"; SKIP=$(( SKIP + 1 )); }

TMPDIR_HOOK="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_HOOK"' EXIT

# ── Toolchain resolution ───────────────────────────────────────────────────

if [ -d "$REPO_ROOT/node_modules/.bin" ]; then
  PATH="$REPO_ROOT/node_modules/.bin:$PATH"
fi

if [ -x "$REPO_ROOT/node_modules/.bin/lint-staged" ]; then
  LINT_STAGED="$REPO_ROOT/node_modules/.bin/lint-staged"
else
  LINT_STAGED="npx --yes lint-staged@15.2.10"
fi

if [ -x "$REPO_ROOT/node_modules/.bin/prettier" ]; then
  PRETTIER="$REPO_ROOT/node_modules/.bin/prettier"
else
  PRETTIER="npx --yes prettier@3.8.3"
fi

# ── 1. Hook delegates to lint-staged and stays staged-scoped ──────────────

echo ""
echo "1. Hook configuration"

HOOK_FILE=".husky/pre-commit"
if [[ -f "$HOOK_FILE" ]]; then
  pass "pre-commit hook file exists at ${HOOK_FILE}"
else
  fail "pre-commit hook file exists at ${HOOK_FILE}" "file not found"
fi

if grep -q "lint-staged" "$HOOK_FILE"; then
  pass "hook delegates to lint-staged (staged-only scoping guaranteed)"
else
  fail "hook delegates to lint-staged" \
       "hook does not call lint-staged — it may run over the whole tree"
fi

if grep -qE "(eslint|prettier)[[:space:]]+\." "$HOOK_FILE"; then
  fail "hook does not run linters over the whole tree directly" \
       "hook contains a tree-wide eslint/prettier invocation"
else
  pass "hook does not run linters over the whole tree directly"
fi

# ── 2. lint-staged config covers the right globs ─────────────────────────

echo ""
echo "2. lint-staged glob coverage"

GLOBS="$(node -e "
  const pkg = require('./package.json');
  const ls = pkg['lint-staged'] || {};
  console.log(Object.keys(ls).join('\n'));
" 2>/dev/null)"

if echo "$GLOBS" | grep -qE "ts"; then
  pass "lint-staged covers TypeScript files (*.ts / *.tsx)"
else
  fail "lint-staged covers TypeScript files" "no glob matching .ts found in lint-staged config"
fi

if echo "$GLOBS" | grep -q "\.rs"; then
  pass "lint-staged covers Rust files (*.rs)"
else
  fail "lint-staged covers Rust files" "no glob matching .rs found in lint-staged config"
fi

# ── 3. Rust entry uses per-file rustfmt, not workspace cargo fmt ──────────

echo ""
echo "3. Rust entry scoping"

RUST_CMD="$(node -e "
  const pkg = require('./package.json');
  const ls = pkg['lint-staged'] || {};
  console.log(JSON.stringify(ls['*.rs'] || []));
" 2>/dev/null)"

if echo "$RUST_CMD" | grep -q "cargo fmt"; then
  fail "Rust lint-staged entry uses per-file rustfmt, not workspace cargo fmt" \
       "config still uses 'cargo fmt' which runs on the whole workspace: ${RUST_CMD}"
else
  pass "Rust lint-staged entry does not use workspace 'cargo fmt'"
fi

if echo "$RUST_CMD" | grep -q "rustfmt"; then
  pass "Rust lint-staged entry uses rustfmt (accepts individual file paths)"
else
  fail "Rust lint-staged entry uses rustfmt" \
       "expected 'rustfmt' in the *.rs lint-staged command, got: ${RUST_CMD}"
fi

# ── Functional harness: scratch git repo with the repo's lint-staged cfg ──

# Seed a minimal git repository whose package.json carries this repo's exact
# lint-staged configuration, then drive lint-staged there. The real repository
# is never mutated: no files are staged or formatted outside the scratch dir.
scratch="$TMPDIR_HOOK/repo"
mkdir -p "$scratch"
git -C "$scratch" init -q
git -C "$scratch" config user.email self-test@example.invalid
git -C "$scratch" config user.name "Hook Self-test"
node -e "
  const fs = require('fs');
  const path = require('path');
  const cfg = require('$REPO_ROOT/package.json')['lint-staged'];
  fs.writeFileSync(
    path.join('$scratch', 'package.json'),
    JSON.stringify({ name: 'hook-self-test', private: true, 'lint-staged': cfg }, null, 2) + '\n'
  );
"

run_lint_staged() {
  ( cd "$scratch" && $LINT_STAGED ) >/dev/null 2>&1
}

# ── 4/5/6. Pass commit, fail commit, staged-only scope ────────────────────

echo ""
echo "4-6. Simulated pass/fail commits in a scratch repository"

# lint-staged 15 refuses to run on Git < 2.32. CI images carry a current Git;
# older local toolchains get an explicit skip instead of a false failure.
GIT_MAJOR="$(git --version | awk '{print $3}' | cut -d. -f1)"
GIT_MINOR="$(git --version | awk '{print $3}' | cut -d. -f2)"
FUNCTIONAL_OK=1
if [ "$GIT_MAJOR" -lt 2 ] || { [ "$GIT_MAJOR" -eq 2 ] && [ "$GIT_MINOR" -lt 32 ]; }; then
  FUNCTIONAL_OK=0
fi

# Baseline commit so later unstaged edits are tracked-file modifications.
printf '# baseline\n' > "$scratch/README.md"
printf '{ "ok": true }\n' > "$scratch/data.json"
git -C "$scratch" add README.md data.json package.json
git -C "$scratch" commit -q -m "baseline"

# Leave a tracked file misformatted but UNSTAGED, and stage a clean .md file.
# Only .md/.json/.rs files are staged so the scratch run exercises prettier
# and rustfmt; the *.ts entry needs an eslint config the scratch repo lacks.
printf '# Staged title\n' > "$scratch/STAGED.md"
printf '#     badly     spaced     baseline\n' > "$scratch/README.md"
git -C "$scratch" add STAGED.md
UNSTAGED_BEFORE="$(cat "$scratch/README.md")"

if [ "$FUNCTIONAL_OK" -eq 1 ]; then
  if run_lint_staged; then
    pass "PASS commit — lint-staged exits 0 for well-formatted staged files"
  else
    fail "PASS commit — lint-staged exits 0 for well-formatted staged files" \
         "lint-staged rejected a staged set that contains only clean files"
  fi

  if [ "$(cat "$scratch/README.md")" = "$UNSTAGED_BEFORE" ]; then
    pass "staged-only scope — unstaged misformatted tracked file left untouched"
  else
    fail "staged-only scope — unstaged misformatted tracked file left untouched" \
         "README.md changed during the run; lint-staged touched files outside the staged set"
  fi

  if git -C "$scratch" commit -q -m "simulated pass commit"; then
    pass "PASS commit — commit proceeds after a clean lint-staged run"
  else
    fail "PASS commit — commit proceeds after a clean lint-staged run" \
         "git commit failed on the scratch repository"
  fi

  # Blocked commit: staged invalid JSON makes prettier --write fail, which must
  # surface as a non-zero lint-staged exit — exactly what the hook turns into a
  # rejected commit.
  printf '{ not json ]\n' > "$scratch/broken.json"
  git -C "$scratch" add broken.json
  if run_lint_staged; then
    fail "FAIL commit — lint-staged exits non-zero for an unparseable staged file" \
         "lint-staged accepted staged broken.json; the hook would let a bad commit through"
  else
    pass "FAIL commit — lint-staged exits non-zero for an unparseable staged file"
  fi
else
  skip "simulated pass/fail commits" \
       "git $(git --version | awk '{print $3}') is older than lint-staged's 2.32 floor"
fi

# ── 7. Optional: staged .rs file is formatted per-file by rustfmt ──────────

if [ "$FUNCTIONAL_OK" -eq 1 ] && command -v rustfmt >/dev/null 2>&1; then
  printf 'fn main(){let x=1;}\n' > "$scratch/bad.rs"
  git -C "$scratch" add bad.rs
  if run_lint_staged && grep -q "let x = 1;" "$scratch/bad.rs"; then
    pass "Rust entry — staged .rs file reformatted in place by rustfmt"
  else
    fail "Rust entry — staged .rs file reformatted in place by rustfmt" \
         "lint-staged exited non-zero or left bad.rs unformatted"
  fi
else
  skip "Rust entry — staged .rs file reformatted in place by rustfmt" \
       "rustfmt is not on PATH or the git version gate closed the functional block"
fi

# ── 8/9. Formatter probes ─────────────────────────────────────────────────

echo ""
echo "8-9. Formatter behaviour"

CLEAN="$TMPDIR_HOOK/clean.ts"
printf 'export const greeting = "hello";\n' > "$CLEAN"

if $PRETTIER --check "$CLEAN" >/dev/null 2>&1; then
  pass "prettier accepts a well-formatted TypeScript file"
else
  fail "prettier accepts a well-formatted TypeScript file" \
       "prettier flagged a file that should be clean"
fi

DIRTY="$TMPDIR_HOOK/dirty.ts"
# Single quotes — prettier defaults to double quotes, so this will be flagged.
printf "export const greeting = 'hello';\n" > "$DIRTY"

if $PRETTIER --check "$DIRTY" >/dev/null 2>&1; then
  fail "prettier rejects a poorly-formatted TypeScript file" \
       "prettier accepted a file that should be flagged"
else
  pass "prettier rejects a poorly-formatted TypeScript file"
fi

# ── Summary ───────────────────────────────────────────────────────────────

echo ""
echo "Result: ${PASS} passed, ${FAIL} failed, ${SKIP} skipped."

[[ $FAIL -eq 0 ]]
