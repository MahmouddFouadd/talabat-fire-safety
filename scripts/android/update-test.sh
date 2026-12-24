#!/usr/bin/env bash
# Update test of a release, on a running emulator: installs the previous official APK, opens it, installs the new one over it
# the way a phone does, opens that too, and proves it was an update (same installation, higher version), not a new install.
# Usage: update-test.sh <previous.apk> <new.apk> <expected version name> <expected version code>
set -Eeuo pipefail
OLD="$1"; NEW="$2"; WANT_NAME="$3"; WANT_CODE="$4"
APP="${APPLICATION_ID:-com.talabatmart.firesafety}"; OUT="${SMOKE_DIAGNOSTICS_DIR:-update-diagnostics}"
HERE="$(cd "$(dirname "$0")" && pwd)"
fail() { printf '::error::%s\n' "$*" >&2; exit 1; }
field() { adb shell dumpsys package "$APP" | tr -d '\r' | grep -m1 -oE "$1=[^ ]+( [0-9:]{8})?" | cut -d= -f2-; }

SMOKE_DIAGNOSTICS_DIR="$OUT/previous" bash "$HERE/emulator-smoke.sh" "$OLD"
old_name="$(field versionName)"; old_code="$(field versionCode)"; first="$(field firstInstallTime)"
adb shell am force-stop "$APP"
SMOKE_DIAGNOSTICS_DIR="$OUT/updated" bash "$HERE/emulator-smoke.sh" "$NEW"
new_name="$(field versionName)"; new_code="$(field versionCode)"; first_after="$(field firstInstallTime)"

echo "before: $old_name ($old_code), first installed $first"
echo "after:  $new_name ($new_code), first installed $first_after"
[[ "$new_name" == "$WANT_NAME" || "v$new_name" == "$WANT_NAME" || "$new_name" == "v$WANT_NAME" ]] || fail "The updated app says version $new_name, expected $WANT_NAME"
[[ "$new_code" == "$WANT_CODE" ]] || fail "The updated app has version code $new_code, expected $WANT_CODE"
(( new_code > old_code )) || fail "The version code did not grow: $old_code -> $new_code"
[[ -n "$first" && "$first" == "$first_after" ]] || fail "The app was installed again instead of updated (its saved data would be lost)"
echo "Update test passed: $old_name -> $new_name"
