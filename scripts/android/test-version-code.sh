#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GENERATOR="$SCRIPT_DIR/version-code.sh"

expect_success() {
  "$@" >/dev/null
}
expect_failure() {
  if "$@" >/dev/null 2>&1; then
    echo "Expected failure: $*" >&2
    exit 1
  fi
}

expect_success "$GENERATOR" --validate 1
expect_success "$GENERATOR" --validate 2100000000
expect_failure "$GENERATOR" --validate 0
expect_failure "$GENERATOR" --validate 2100000001
expect_failure "$GENERATOR" --validate not-a-number

release_old="$($GENERATOR release v1.2.3)"
release_new="$($GENERATOR release v1.2.4)"
[[ "$release_old" -lt "$release_new" ]] || { echo "Release version codes are not monotonic" >&2; exit 1; }
[[ "$release_old" -lt 2100000000 && "$release_new" -lt 2100000000 ]] || { echo "Release version codes exceed Android maximum" >&2; exit 1; }

pr_code="$($GENERATOR pr)"
main_code="$($GENERATOR main)"
[[ "$pr_code" -lt "$main_code" ]] || { echo "PR and main version-code ranges overlap" >&2; exit 1; }

echo "Android version-code boundary tests passed"
