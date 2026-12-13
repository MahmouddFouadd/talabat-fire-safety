#!/usr/bin/env bash
set -euo pipefail

MAX_VERSION_CODE=2100000000
PR_BASE=100000000
MAIN_BASE=300000000
CHANNEL_LIMIT=199999999
RELEASE_BASE=1000000000

fail() { echo "::error::$*" >&2; exit 1; }
validate() {
  local value="$1"
  [[ "$value" =~ ^[0-9]+$ ]] || fail "Android versionCode must be a positive integer: $value"
  (( value > 0 )) || fail "Android versionCode must be positive: $value"
  (( value <= MAX_VERSION_CODE )) || fail "Android versionCode $value exceeds Android maximum $MAX_VERSION_CODE"
  printf '%s\n' "$value"
}

if [[ "${1:-}" == --validate ]]; then
  [[ $# -eq 2 ]] || fail "Usage: $0 --validate VERSION_CODE"
  validate "$2"
  exit 0
fi

channel="${1:-}"
case "$channel" in
  pr|smoke|main)
    [[ $# -eq 1 ]] || fail "Usage: $0 {pr|smoke|main}"
    count="$(git rev-list --count HEAD)"
    [[ "$count" =~ ^[0-9]+$ ]] || fail "Could not calculate commit count"
    (( count <= CHANNEL_LIMIT )) || fail "Commit history is too large for the reserved $channel version-code range"
    if [[ "$channel" == main ]]; then
      validate "$((MAIN_BASE + count))"
    else
      validate "$((PR_BASE + count))"
    fi
    ;;
  release)
    [[ $# -eq 2 ]] || fail "Usage: $0 release vMAJOR.MINOR.PATCH"
    tag="$2"
    [[ "$tag" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] || fail "Release tag must match vMAJOR.MINOR.PATCH"
    major="${BASH_REMATCH[1]}"
    minor="${BASH_REMATCH[2]}"
    patch="${BASH_REMATCH[3]}"
    (( major <= 999 && minor <= 999 && patch <= 999 )) || fail "Release version components must each be <= 999 for versionCode encoding"
    validate "$((RELEASE_BASE + major * 1000000 + minor * 1000 + patch))"
    ;;
  *)
    fail "Usage: $0 {pr|smoke|main} | release vMAJOR.MINOR.PATCH | --validate VERSION_CODE"
    ;;
esac
