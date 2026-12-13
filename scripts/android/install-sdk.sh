#!/usr/bin/env bash
set -euo pipefail

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[[ -n "$SDK_ROOT" && -d "$SDK_ROOT" ]] || { echo "::error::ANDROID_HOME/ANDROID_SDK_ROOT is not configured"; exit 1; }
SDKMANAGER="$(find "$SDK_ROOT/cmdline-tools" -type f -path '*/bin/sdkmanager' -perm -111 2>/dev/null | sort -V | tail -1)"
[[ -n "$SDKMANAGER" ]] || { echo "::error::sdkmanager was not found below $SDK_ROOT/cmdline-tools"; exit 1; }

SDKMANAGER_BIN_DIR="$(dirname "$SDKMANAGER")"
export PATH="$SDKMANAGER_BIN_DIR:$SDK_ROOT/platform-tools:$PATH"
yes | "$SDKMANAGER" --licenses >/dev/null 2>&1 || true
"$SDKMANAGER" "$@"
