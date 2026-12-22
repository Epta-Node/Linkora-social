#!/usr/bin/env bash

# Linkora-socials Release Script
# Automates SDK version bumping, changelog generation, and git tagging.
# Usage:
#   ./scripts/release.sh sdk            # derive next SDK version from conventional commits
#   ./scripts/release.sh sdk 1.2.3      # explicit SDK version
#   ./scripts/release.sh                # legacy interactive repo release

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

print_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
print_warning() { echo -e "${YELLOW}[WARNING]${NC} $1"; }
print_error() { echo -e "${RED}[ERROR]${NC} $1"; }

tag_exists() { git rev-parse "$1" >/dev/null 2>&1; }

get_current_version() {
  grep -m 1 "^version = " packages/contracts/contracts/linkora-contracts/Cargo.toml | sed 's/version = "\(.*\)"/\1/'
}

get_root_version() {
  grep -m 1 '"version":' package.json | sed 's/.*"version": "\(.*\)".*/\1/'
}

get_sdk_version() {
  node -p "require('./packages/sdk/package.json').version"
}

update_contract_version() {
  local new_version=$1
  sed -i.bak "s/^version = .*/version = \"$new_version\"/" packages/contracts/contracts/linkora-contracts/Cargo.toml
  rm packages/contracts/contracts/linkora-contracts/Cargo.toml.bak
  print_info "Updated contract version to $new_version"
}

update_root_version() {
  local new_version=$1
  sed -i.bak "s/\"version\": \".*\"/\"version\": \"$new_version\"/" package.json
  rm package.json.bak
  print_info "Updated root package.json version to $new_version"
}

update_sdk_version() {
  local new_version=$1
  node - <<'NODE' "$new_version"
const fs = require('fs');
const version = process.argv[2];
const p = 'packages/sdk/package.json';
const pkg = JSON.parse(fs.readFileSync(p, 'utf8'));
pkg.version = version;
fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + '\n');
NODE
  print_info "Updated packages/sdk/package.json version to $new_version"
}

add_changelog_entry() {
  local version=$1
  local date
  date=$(date +%Y-%m-%d)
  local temp_file
  temp_file=$(mktemp)
  cat > "$temp_file" << EOF

## [$version] - $date

### Added
- 

### Changed
- 

### Fixed
- 

EOF

  local header_end
  header_end=$(grep -n "^## \[" CHANGELOG.md | tail -1 | cut -d: -f1 || true)
  if [ -z "$header_end" ]; then
    header_end=$(grep -n "^and this project follows" CHANGELOG.md | cut -d: -f1)
  fi

  head -n "$header_end" CHANGELOG.md > "${temp_file}.new"
  cat "$temp_file" >> "${temp_file}.new"
  tail -n +$((header_end + 1)) CHANGELOG.md >> "${temp_file}.new"

  mv "${temp_file}.new" CHANGELOG.md
  rm "$temp_file"

  print_info "Added changelog entry for version $version"
  print_warning "Please edit CHANGELOG.md to add the actual changes"
}

refresh_sdk_reference() {
  if ! command -v pnpm >/dev/null 2>&1; then
    print_error "pnpm is required to regenerate the SDK API reference"
    exit 1
  fi
  print_info "Regenerating SDK API reference (docs/sdk/api)"
  pnpm --filter linkora-sdk docs
  print_info "SDK API reference refreshed"
}

create_git_tag() {
  local version=$1
  git add -A
  git commit -m "Release $version"
  git tag -a "v$version" -m "Release $version"
  print_info "Created git tag v$version"
}

# --- SDK release (conventional commits) --------------------------------------

last_sdk_tag() {
  git tag --list 'sdk-v*' --sort=-version:refname | head -n 1
}

collect_sdk_commits() {
  local since_tag=$1
  local range=""
  if [ -n "$since_tag" ]; then
    range="${since_tag}..HEAD"
  else
    range="HEAD"
  fi
  # Conventional commits for the sdk scope, or any commit touching packages/sdk.
  git log --no-merges --pretty=format:'%s%n%b---END---' $range -- packages/sdk
}

derive_bump_from_commits() {
  local commits=$1
  local bump="patch"
  if [ -z "$(echo "$commits" | tr -d '[:space:]')" ]; then
    echo "none"
    return
  fi
  if echo "$commits" | grep -Eq '(^|[[:space:]])(feat|fix|refactor|perf|docs|test|chore|build|ci)(\(sdk\))?!:|BREAKING CHANGE:'; then
    echo "major"
    return
  fi
  if echo "$commits" | grep -Eq '^feat(\(sdk\))?:'; then
    echo "minor"
    return
  fi
  echo "patch"
}

bump_version() {
  local version=$1
  local bump=$2
  IFS='.' read -r major minor patch <<< "$version"
  case "$bump" in
    major) major=$((major + 1)); minor=0; patch=0 ;;
    minor) minor=$((minor + 1)); patch=0 ;;
    patch) patch=$((patch + 1)) ;;
    *) print_error "Unknown bump type: $bump"; exit 1 ;;
  esac
  echo "${major}.${minor}.${patch}"
}

generate_sdk_changelog() {
  local version=$1
  local since_tag=$2
  local date
  date=$(date +%Y-%m-%d)
  local range=""
  if [ -n "$since_tag" ]; then
    range="${since_tag}..HEAD"
  else
    range="HEAD"
  fi

  local commits
  commits=$(git log --no-merges --pretty=format:'%s' $range -- packages/sdk)

  local added changed fixed
  added=$(echo "$commits" | grep -E '^feat(\(sdk\))?:' | sed -E 's/^[a-z]+(\([^)]+\))?!?:[[:space:]]*/- /' || true)
  fixed=$(echo "$commits" | grep -E '^fix(\(sdk\))?:' | sed -E 's/^[a-z]+(\([^)]+\))?!?:[[:space:]]*/- /' || true)
  changed=$(echo "$commits" | grep -E '^(refactor|perf|docs|test|chore|build|ci)(\(sdk\))?:' | sed -E 's/^[a-z]+(\([^)]+\))?!?:[[:space:]]*/- /' || true)

  local entry_file
  entry_file=$(mktemp)
  {
    echo "## [$version] - $date"
    echo
    echo "### Added"
    if [ -n "$added" ]; then echo "$added"; else echo "- No added changes."; fi
    echo
    echo "### Changed"
    if [ -n "$changed" ]; then echo "$changed"; else echo "- No changed changes."; fi
    echo
    echo "### Fixed"
    if [ -n "$fixed" ]; then echo "$fixed"; else echo "- No fixed changes."; fi
    echo
  } > "$entry_file"

  local changelog="packages/sdk/CHANGELOG.md"
  if [ ! -f "$changelog" ]; then
    cat > "$changelog" <<'HDR'
# Changelog

All notable changes to `linkora-sdk` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

HDR
  fi

  local tmp
  tmp=$(mktemp)
  # Insert after header (before first release entry, or at end).
  if grep -n "^## \[" "$changelog" | head -1 >/dev/null; then
    local line
    line=$(grep -n "^## \[" "$changelog" | head -1 | cut -d: -f1)
    head -n $((line - 1)) "$changelog" > "$tmp"
    cat "$entry_file" >> "$tmp"
    tail -n +"$line" "$changelog" >> "$tmp"
  else
    cat "$changelog" > "$tmp"
    echo >> "$tmp"
    cat "$entry_file" >> "$tmp"
  fi
  mv "$tmp" "$changelog"
  rm "$entry_file"
  print_info "Generated packages/sdk/CHANGELOG.md entry for $version"
}

release_sdk() {
  local requested_version=${1:-}
  print_info "Linkora SDK release"
  print_info "==================="

  if [ -n "$(git status --porcelain)" ]; then
    print_error "Working directory is not clean. Please commit or stash changes first."
    exit 1
  fi

  local current_version
  current_version=$(get_sdk_version)
  local last_tag
  last_tag=$(last_sdk_tag)
  print_info "Current SDK version: $current_version"
  print_info "Last SDK tag: ${last_tag:-<none>}"

  local commits
  commits=$(collect_sdk_commits "$last_tag")
  local bump
  bump=$(derive_bump_from_commits "$commits")
  if [ "$bump" = "none" ] && [ -z "$requested_version" ]; then
    print_error "No SDK changes found since ${last_tag:-the beginning}. Pass an explicit version to force a release."
    exit 1
  fi

  local new_version
  if [ -n "$requested_version" ]; then
    new_version="$requested_version"
  else
    new_version=$(bump_version "$current_version" "$bump")
    print_info "Derived bump from conventional commits: $bump -> $new_version"
  fi

  if ! [[ "$new_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    print_error "Invalid version format. Use semantic versioning (e.g., 0.1.0)"
    exit 1
  fi

  local tag="sdk-v${new_version}"
  if tag_exists "$tag"; then
    print_error "Tag $tag already exists"
    exit 1
  fi
  if [ "$new_version" = "$current_version" ]; then
    print_error "New version is the same as current version"
    exit 1
  fi

  update_sdk_version "$new_version"
  generate_sdk_changelog "$new_version" "$last_tag"
  refresh_sdk_reference

  git add packages/sdk/package.json packages/sdk/CHANGELOG.md docs/sdk/api 2>/dev/null || true
  git add -A
  git commit -m "chore(sdk): release v${new_version}"
  git tag -a "$tag" -m "linkora-sdk v${new_version}"
  print_info "Created git tag $tag (matches package version $new_version)"
  print_info "Next steps:"
  print_info "1. Review the changes with 'git show --stat'"
  print_info "2. Push with: git push && git push --tags"
}

main() {
  if [ "${1:-}" = "sdk" ]; then
    release_sdk "${2:-}"
    return
  fi

  print_info "Linkora-socials Release Script"
  print_info "=============================="

  if ! git rev-parse --git-dir > /dev/null 2>&1; then
    print_error "Not in a git repository"
    exit 1
  fi

  if [ -n "$(git status --porcelain)" ]; then
    print_error "Working directory is not clean. Please commit or stash changes first."
    exit 1
  fi

  local current_contract_version
  local current_root_version
  current_contract_version=$(get_current_version)
  current_root_version=$(get_root_version)

  print_info "Current contract version: $current_contract_version"
  print_info "Current root version: $current_root_version"

  if [ "$current_contract_version" != "$current_root_version" ]; then
    print_warning "Contract and root versions are not in sync"
  fi

  echo -n "Enter new version (current: $current_contract_version): "
  read -r new_version

  if [ -z "$new_version" ]; then
    print_error "Version cannot be empty"
    exit 1
  fi

  if ! [[ "$new_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    print_error "Invalid version format. Use semantic versioning (e.g., 0.1.0)"
    exit 1
  fi

  if tag_exists "v$new_version"; then
    print_error "Tag v$new_version already exists"
    exit 1
  fi

  if [ "$new_version" = "$current_contract_version" ]; then
    print_error "New version is the same as current version"
    exit 1
  fi

  print_info "Preparing release $new_version"
  update_contract_version "$new_version"
  update_root_version "$new_version"
  add_changelog_entry "$new_version"
  refresh_sdk_reference
  create_git_tag "$new_version"

  print_info "Release $new_version prepared successfully!"
  print_info "Next steps:"
  print_info "1. Edit CHANGELOG.md to add the actual changes"
  print_info "2. Review the changes with 'git diff'"
  print_info "3. Push with: git push && git push --tags"
  print_info "4. Create a GitHub release from the tag"
}

if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  main "$@"
fi
