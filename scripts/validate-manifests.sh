#!/usr/bin/env bash
# validate-manifests.sh
#
# Validate every linkora-manifest.json found under one or more target paths
# against the published manifest schema.
#
# Usage:
#   scripts/validate-manifests.sh [path...]
#
# Each path may be a directory (searched recursively) or a direct path to a
# linkora-manifest.json file.  When no arguments are given, defaults to
# examples/mini-apps (relative to the repo root).
#
# Exit code: 0 — all manifests valid
#            1 — one or more manifests invalid, or no manifests found

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCHEMA="${REPO_ROOT}/docs/mini-apps/manifest.schema.json"

if [[ ! -f "$SCHEMA" ]]; then
  echo "validate-manifests: schema not found at ${SCHEMA}" >&2
  exit 1
fi

# Default search root when no arguments are supplied
if [[ $# -eq 0 ]]; then
  set -- "${REPO_ROOT}/examples/mini-apps"
fi

# Collect manifest files from the supplied paths
MANIFEST_FILES=()
for target in "$@"; do
  if [[ -f "$target" ]]; then
    MANIFEST_FILES+=("$target")
  elif [[ -d "$target" ]]; then
    while IFS= read -r -d '' file; do
      MANIFEST_FILES+=("$file")
    done < <(find "$target" -name "linkora-manifest.json" -print0)
  else
    echo "validate-manifests: path not found: ${target}" >&2
    exit 1
  fi
done

if [[ ${#MANIFEST_FILES[@]} -eq 0 ]]; then
  echo "validate-manifests: no linkora-manifest.json files found under: $*" >&2
  exit 1
fi

PASS=0
FAIL=0

for manifest in "${MANIFEST_FILES[@]}"; do
  # ajv-cli exits non-zero on invalid; capture output to format it ourselves.
  # The "|| true" prevents set -e from aborting the loop on a failed manifest.
  output="$(npx --yes ajv-cli validate -s "$SCHEMA" -d "$manifest" 2>&1)" || true
  if echo "$output" | grep -q " valid$"; then
    echo "✓  ${manifest}"
    (( PASS++ )) || true
  else
    echo "✗  ${manifest}"
    # Indent the error detail for readability
    echo "$output" | grep -v "^${manifest}" | sed 's/^/     /' || true
    (( FAIL++ )) || true
  fi
done

TOTAL=$(( PASS + FAIL ))
echo ""
echo "${PASS}/${TOTAL} manifest(s) valid${FAIL:+, ${FAIL} failed}."

[[ $FAIL -eq 0 ]]
