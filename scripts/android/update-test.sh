#!/usr/bin/env bash
# Update test of a release, on a running emulator: installs the previous official APK, opens it, installs the new one over it
# the way a phone does, opens that too, and proves it was an update (same installation, higher version), not a new install.
# "Opened" means that the sign-in screen is really drawn (its password field is on the screen), not only that Android started it.
# Usage: update-test.sh <previous.apk> <new.apk> <expected version name> <expected version code>
set -Eeuo pipefail
OLD="$1"; NEW="$2"; WANT_NAME="$3"; WANT_CODE="$4"
APP="${APPLICATION_ID:-com.talabatmart.firesafety}"; OUT="${SMOKE_DIAGNOSTICS_DIR:-update-diagnostics}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SCREEN_TIMEOUT="${SCREEN_TIMEOUT:-90}"; SCREEN_POLL="${SCREEN_POLL:-3}"
fail() { printf '::error::%s\n' "$*" >&2; exit 1; }
# Reads the whole answer first: a reader that stops at the first match ends adb with SIGPIPE, which pipefail turns into a failure.
field() {
  local dump value
  dump="$(adb shell dumpsys package "$APP" | tr -d '\r')"
  value="$(sed -nE "s/^.*[[:space:]]$1=([^ ]+( [0-9:]{8})?).*$/\1/p" <<<"$dump")"
  value="${value%%$'\n'*}"
  [[ -n "$value" ]] || fail "The device does not report $1 for $APP"
  printf '%s\n' "$value"
}
sign_in_drawn() { # <folder>: waits for the password field, keeps the screen text and a picture of it
  local end=$((SECONDS + SCREEN_TIMEOUT)) seen=0 xml=""
  while (( SECONDS < end )); do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
    xml="$(adb shell cat /sdcard/ui.xml 2>/dev/null || true)"
    if [[ "$xml" == *'package="'"$APP"'"'* && "$xml" == *'password="true"'* ]]; then seen=1; break; fi
    sleep "$SCREEN_POLL"
  done
  printf '%s\n' "$xml" >"$1/screen.xml"
  adb exec-out screencap -p >"$1/screen.png" 2>/dev/null || true
  [[ "$seen" == 1 ]] || fail "The sign-in screen was not drawn ($1)"
  echo "Sign-in screen drawn ($1)."
}

SMOKE_DIAGNOSTICS_DIR="$OUT/previous" bash "$HERE/emulator-smoke.sh" "$OLD"
sign_in_drawn "$OUT/previous"
old_name="$(field versionName)"; old_code="$(field versionCode)"; first="$(field firstInstallTime)"
adb shell am force-stop "$APP"
SMOKE_DIAGNOSTICS_DIR="$OUT/updated" bash "$HERE/emulator-smoke.sh" "$NEW"
sign_in_drawn "$OUT/updated"
new_name="$(field versionName)"; new_code="$(field versionCode)"; first_after="$(field firstInstallTime)"

echo "before: $old_name ($old_code), first installed $first"
echo "after:  $new_name ($new_code), first installed $first_after"
[[ "$new_name" == "$WANT_NAME" || "v$new_name" == "$WANT_NAME" || "$new_name" == "v$WANT_NAME" ]] || fail "The updated app says version $new_name, expected $WANT_NAME"
[[ "$new_code" == "$WANT_CODE" ]] || fail "The updated app has version code $new_code, expected $WANT_CODE"
(( new_code > old_code )) || fail "The version code did not grow: $old_code -> $new_code"
[[ -n "$first" && "$first" == "$first_after" ]] || fail "The app was installed again instead of updated (its saved data would be lost)"
echo "Update test passed: $old_name -> $new_name"
