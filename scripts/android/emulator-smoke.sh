#!/usr/bin/env bash
# Booted-emulator smoke test: install the real debug APK, launch the real
# MainActivity, prove it is resumed, and reject crashes or ANRs.
#
# This script runs inside reactivecircus/android-emulator-runner, which stops
# the emulator as soon as the script exits. All diagnostics are therefore
# collected by an EXIT trap, before the emulator is torn down.
set -Eeuo pipefail

APK_PATH="${1:-android/app/build/outputs/apk/debug/app-debug.apk}"
APPLICATION_ID="${APPLICATION_ID:-com.talabatmart.firesafety}"
MAIN_ACTIVITY=".MainActivity"
COMPONENT="$APPLICATION_ID/$MAIN_ACTIVITY"
DIAGNOSTICS_DIR="${SMOKE_DIAGNOSTICS_DIR:-emulator-diagnostics}"

ADB_READY_TIMEOUT="${ADB_READY_TIMEOUT:-120}"
ADB_COMMAND_TIMEOUT="${ADB_COMMAND_TIMEOUT:-30}"
BOOT_TIMEOUT="${BOOT_TIMEOUT:-180}"
INSTALL_TIMEOUT="${INSTALL_TIMEOUT:-180}"
LAUNCH_TIMEOUT="${LAUNCH_TIMEOUT:-60}"
ACTIVITY_TIMEOUT="${ACTIVITY_TIMEOUT:-60}"
STARTUP_TIMEOUT="${STARTUP_TIMEOUT:-60}"
SETTLE_SECONDS="${SETTLE_SECONDS:-5}"
POLL_INTERVAL="${POLL_INTERVAL:-2}"

mkdir -p "$DIAGNOSTICS_DIR"

log() { printf '%s\n' "$*"; }
fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

adb_cmd() {
  timeout --signal=TERM --kill-after=5s "${ADB_COMMAND_TIMEOUT}s" adb "$@"
}

# Run one adb command with an explicit timeout and never fail the trap.
capture_adb() {
  local file="$DIAGNOSTICS_DIR/$1"
  shift
  timeout --signal=TERM --kill-after=5s "${ADB_COMMAND_TIMEOUT}s" adb "$@" >"$file" 2>&1 || true
}

capture_host() {
  local file="$DIAGNOSTICS_DIR/$1"
  shift
  [[ -x "${1:-}" ]] || return 0
  timeout --signal=TERM --kill-after=5s 20s "$@" >"$file" 2>&1 || true
}

emulator_binary() {
  local root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  [[ -n "$root" && -x "$root/emulator/emulator" ]] || return 0
  printf '%s\n' "$root/emulator/emulator"
}

collect_diagnostics() {
  local exit_code="$1"
  set +e
  mkdir -p "$DIAGNOSTICS_DIR"
  {
    printf 'smoke_exit_code=%s\n' "$exit_code"
    if [[ "$exit_code" == "0" ]]; then printf 'result=success\n'; else printf 'result=failure\n'; fi
    printf 'apk=%s\n' "$APK_PATH"
    printf 'application_id=%s\n' "$APPLICATION_ID"
    printf 'component=%s\n' "$COMPONENT"
  } >"$DIAGNOSTICS_DIR/smoke-result.txt"

  capture_adb emulator-devices.txt devices -l
  capture_adb emulator-package.txt shell dumpsys package "$APPLICATION_ID"
  capture_adb emulator-package-path.txt shell pm path "$APPLICATION_ID"
  capture_adb emulator-pid.txt shell pidof "$APPLICATION_ID"
  capture_adb emulator-activities.txt shell dumpsys activity activities
  capture_adb emulator-windows.txt shell dumpsys window windows
  capture_adb emulator-meminfo.txt shell dumpsys meminfo "$APPLICATION_ID"
  capture_adb emulator-logcat-crash.txt logcat -d -b crash -v threadtime
  capture_adb emulator-logcat.txt logcat -d -b main -b system -b crash -v threadtime

  local emulator
  emulator="$(emulator_binary)"
  if [[ -n "$emulator" ]]; then
    capture_host emulator-accel-check.txt "$emulator" -accel-check
  fi
  return 0
}

on_exit() {
  local exit_code=$?
  collect_diagnostics "$exit_code"
  exit "$exit_code"
}
trap on_exit EXIT

# --- preconditions ---------------------------------------------------------
[[ -s "$APK_PATH" ]] || fail "APK not found or empty: $APK_PATH"
log "Smoke-testing APK: $APK_PATH"

# --- ADB readiness with bounded retries ------------------------------------
timeout --signal=TERM --kill-after=5s "${ADB_READY_TIMEOUT}s" adb start-server \
  || fail 'adb start-server failed'
timeout --signal=TERM --kill-after=5s "${ADB_READY_TIMEOUT}s" adb wait-for-device \
  || fail 'Timed out waiting for an adb device'

readiness_deadline=$((SECONDS + ADB_READY_TIMEOUT))
device_ready=0
while (( SECONDS < readiness_deadline )); do
  state="$(adb_cmd get-state 2>/dev/null | tr -d '\r\n' || true)"
  if [[ "$state" == "device" ]]; then
    device_ready=1
    break
  fi
  sleep "$POLL_INTERVAL"
done
[[ "$device_ready" == "1" ]] || fail 'ADB did not report a ready device (offline or unauthorized)'
log 'ADB device readiness passed.'

# --- boot completion -------------------------------------------------------
boot_deadline=$((SECONDS + BOOT_TIMEOUT))
boot_completed=0
while (( SECONDS < boot_deadline )); do
  if [[ "$(adb_cmd shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" == "1" ]]; then
    boot_completed=1
    break
  fi
  sleep "$POLL_INTERVAL"
done
[[ "$boot_completed" == "1" ]] || fail 'Emulator did not report sys.boot_completed=1'
log 'Emulator boot completion passed.'

# --- install the real generated APK ---------------------------------------
install_output="$DIAGNOSTICS_DIR/install.txt"
if ! timeout --signal=TERM --kill-after=5s "${INSTALL_TIMEOUT}s" adb install -r -t "$APK_PATH" \
    >"$install_output" 2>&1; then
  cat "$install_output"
  fail "APK installation failed: $APK_PATH"
fi
if ! grep -q '^Success' "$install_output"; then
  cat "$install_output"
  fail 'adb install did not report Success'
fi
log 'APK installation passed.'

# --- prove the package is actually installed ------------------------------
package_path="$(adb_cmd shell pm path "$APPLICATION_ID" 2>/dev/null | tr -d '\r' || true)"
[[ "$package_path" == package:* ]] \
  || fail "Installed package was not found on the device: $APPLICATION_ID"
printf 'package_path=%s\n' "$package_path"
log 'Package installation verified.'

# Clear logcat so crash/ANR checks only cover this launch.
adb_cmd logcat -c >/dev/null 2>&1 || true

# --- launch the real MainActivity -----------------------------------------
start_output="$DIAGNOSTICS_DIR/activity-start.txt"
if ! timeout --signal=TERM --kill-after=5s "${LAUNCH_TIMEOUT}s" adb shell am start -W -n "$COMPONENT" \
    | tee "$start_output"; then
  fail "MainActivity launch command failed: $COMPONENT"
fi
grep -q 'Status: ok' "$start_output" || fail "MainActivity did not start cleanly: $COMPONENT"
log 'MainActivity launch passed.'

# --- wait for startup (process alive) -------------------------------------
startup_deadline=$((SECONDS + STARTUP_TIMEOUT))
app_pid=""
while (( SECONDS < startup_deadline )); do
  app_pid="$(adb_cmd shell pidof "$APPLICATION_ID" 2>/dev/null | tr -d '\r' || true)"
  [[ -n "$app_pid" ]] && break
  sleep "$POLL_INTERVAL"
done
[[ -n "$app_pid" ]] || fail "Application process did not start: $APPLICATION_ID"
printf 'app_pid=%s\n' "$app_pid"
sleep "$SETTLE_SECONDS"
log 'Application startup passed.'

# --- verify the activity is actually resumed ------------------------------
resumed_activity=""
resumed_deadline=$((SECONDS + ACTIVITY_TIMEOUT))
while (( SECONDS < resumed_deadline )); do
  if adb_cmd shell dumpsys activity activities \
      >"$DIAGNOSTICS_DIR/emulator-activities.txt" 2>/dev/null; then
    resumed_activity="$(grep -E 'topResumedActivity|mResumedActivity' \
      "$DIAGNOSTICS_DIR/emulator-activities.txt" | grep -F "$COMPONENT" | head -1 || true)"
    [[ -n "$resumed_activity" ]] && break
  fi
  sleep "$POLL_INTERVAL"
done
printf '%s\n' "$resumed_activity" >"$DIAGNOSTICS_DIR/resumed-activity.txt"
printf 'resumed_activity=%s\n' "$resumed_activity"

if [[ -z "$resumed_activity" ]]; then
  adb_cmd shell dumpsys window windows >"$DIAGNOSTICS_DIR/emulator-windows.txt" 2>/dev/null || true
  adb_cmd shell dumpsys activity top >"$DIAGNOSTICS_DIR/emulator-activity-top.txt" 2>/dev/null || true
  fail 'MainActivity did not become the resumed activity'
fi
log 'Resumed activity verification passed.'

# --- crash and ANR checks scoped to this application ----------------------
crash_for_app() {
  local file="$1"
  [[ -s "$file" ]] || return 1
  awk -v pkg="$APPLICATION_ID" '
    /FATAL EXCEPTION/ { window = 6 }
    window > 0 { if (index($0, pkg) > 0) found = 1; window-- }
    END { exit(found ? 0 : 1) }
  ' "$file"
}

crash_log="$DIAGNOSTICS_DIR/crash-check.txt"
adb_cmd logcat -d -b crash -v threadtime >"$crash_log" 2>&1 || true
if crash_for_app "$crash_log"; then
  cat "$crash_log"
  fail 'Startup crash detected: FATAL EXCEPTION for the application'
fi

main_log="$DIAGNOSTICS_DIR/emulator-logcat.txt"
adb_cmd logcat -d -b main -b system -b crash -v threadtime >"$main_log" 2>&1 || true
if crash_for_app "$main_log"; then
  fail 'Startup crash detected in logcat: FATAL EXCEPTION for the application'
fi
if grep -Eq "ANR in ${APPLICATION_ID//./\\.}([^[:alnum:]_.]|$)" "$main_log"; then
  grep -E "ANR in ${APPLICATION_ID//./\\.}" "$main_log" || true
  fail 'Application Not Responding (ANR) detected'
fi
log 'Crash/ANR checks passed.'

log 'Smoke assertions passed.'
