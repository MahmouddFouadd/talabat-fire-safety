#!/usr/bin/env bash
set -Eeuo pipefail

APK_PATH="${1:-android/app/build/outputs/apk/debug/app-debug.apk}"
APPLICATION_ID="${APPLICATION_ID:-com.talabatmart.firesafety}"
DIAGNOSTICS_DIR="${SMOKE_DIAGNOSTICS_DIR:-emulator-diagnostics}"
ACTIVITY="${APPLICATION_ID}/.MainActivity"
START_OUTPUT="$DIAGNOSTICS_DIR/activity-start.txt"
ADB_READY_TIMEOUT="${ADB_READY_TIMEOUT:-120}"
ADB_COMMAND_TIMEOUT="${ADB_COMMAND_TIMEOUT:-30}"

mkdir -p "$DIAGNOSTICS_DIR"

collect_diagnostics() {
  local exit_code="$1"
  set +e
  timeout --signal=TERM 15s adb devices -l > "$DIAGNOSTICS_DIR/emulator-devices.txt" 2>&1
  timeout --signal=TERM 20s adb logcat -d -b main -b system -b crash > "$DIAGNOSTICS_DIR/emulator-logcat.txt" 2>&1
  timeout --signal=TERM 15s adb shell dumpsys activity activities > "$DIAGNOSTICS_DIR/emulator-activities.txt" 2>&1
  timeout --signal=TERM 15s adb shell dumpsys meminfo "$APPLICATION_ID" > "$DIAGNOSTICS_DIR/emulator-meminfo.txt" 2>&1
  printf 'smoke_exit_code=%s\n' "$exit_code" > "$DIAGNOSTICS_DIR/smoke-result.txt"
  return 0
}

on_exit() {
  local exit_code="$?"
  collect_diagnostics "$exit_code"
  exit "$exit_code"
}
trap on_exit EXIT

[[ -s "$APK_PATH" ]] || { echo "::error::APK not found or empty: $APK_PATH"; exit 1; }

readiness_deadline=$((SECONDS + ADB_READY_TIMEOUT))
timeout --signal=TERM "${ADB_READY_TIMEOUT}s" adb start-server
timeout --signal=TERM "${ADB_READY_TIMEOUT}s" adb wait-for-device
[[ "$(timeout --signal=TERM "${ADB_COMMAND_TIMEOUT}s" adb get-state 2>/dev/null | tr -d '\r\n')" == "device" ]] || {
  echo '::error::ADB did not report a ready device'
  exit 1
}

boot_completed=0
while (( SECONDS < readiness_deadline )); do
  if [[ "$(timeout --signal=TERM "${ADB_COMMAND_TIMEOUT}s" adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]]; then
    boot_completed=1
    break
  fi
  sleep 2
done
[[ "$boot_completed" == "1" ]] || { echo '::error::Emulator did not report sys.boot_completed=1'; exit 1; }

echo 'ADB device readiness passed.'
timeout --signal=TERM "${ADB_READY_TIMEOUT}s" adb install -r "$APK_PATH"
echo 'APK installation passed.'

timeout --signal=TERM "${ADB_COMMAND_TIMEOUT}s" adb shell am start -W -n "$ACTIVITY" | tee "$START_OUTPUT"
grep -q 'Status: ok' "$START_OUTPUT"
echo 'MainActivity launch passed.'

sleep 5
timeout --signal=TERM "${ADB_COMMAND_TIMEOUT}s" adb shell dumpsys activity activities | grep -q "$ACTIVITY"
resumed_activity_output="$DIAGNOSTICS_DIR/resumed-activity.txt"
timeout --signal=TERM "${ADB_COMMAND_TIMEOUT}s" adb shell dumpsys activity top > "$resumed_activity_output"
resumed_activity_line="$(grep -E 'mResumedActivity|ResumedActivity' "$resumed_activity_output" | tail -1 || true)"
printf 'resumed_activity=%s\n' "$resumed_activity_line"
[[ "$resumed_activity_line" == *"$ACTIVITY"* ]] || {
  echo '::error::MainActivity did not become the resumed activity'
  exit 1
}

crash_log="$DIAGNOSTICS_DIR/crash-check.txt"
timeout --signal=TERM "${ADB_COMMAND_TIMEOUT}s" adb logcat -d -b crash > "$crash_log" 2>&1
if grep -Eiq 'FATAL EXCEPTION|ANR in|Application Not Responding' "$crash_log"; then
  cat "$crash_log"
  echo '::error::Fatal crash or ANR detected'
  exit 1
fi
if timeout --signal=TERM "${ADB_COMMAND_TIMEOUT}s" adb logcat -d | grep -Eiq "FATAL EXCEPTION|ANR in|Application Not Responding"; then
  echo '::error::Fatal crash or ANR detected in full logcat'
  exit 1
fi

echo 'Crash/ANR checks passed.'
echo 'Smoke assertions passed.'
