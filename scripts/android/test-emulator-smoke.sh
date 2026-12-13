#!/usr/bin/env bash
# Fixture tests for emulator-smoke.sh. No emulator or adb is required.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SMOKE="$SCRIPT_DIR/emulator-smoke.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

cat >"$TMP/bin/adb" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${ADB_TRACE:?}"
if [[ "${BLOCK_WAIT:-0}" == "1" && "$*" == wait-for-device ]]; then
  sleep 10
fi
if [[ "${FAIL_INSTALL:-0}" == "1" && "$*" == install* ]]; then
  echo 'Failure [INSTALL_FAILED_INVALID_APK]' >&2
  exit 7
fi
if [[ "${FAIL_START:-0}" == "1" && "$*" == shell\ am\ start\ -W* ]]; then
  echo 'Error type 3'
  exit 8
fi
if [[ "${FAIL_DIAGNOSTICS:-0}" == "1" && ( "$*" == devices* || "$*" == logcat* || "$*" == shell\ dumpsys* || "$*" == shell\ pm* || "$*" == shell\ pidof* ) ]]; then
  exit 19
fi
case "$*" in
  start-server|wait-for-device) exit 0 ;;
  get-state) echo device ;;
  logcat\ -c) ;;
  install\ -r\ -t\ *) echo 'Performing Streamed Install'; echo 'Success' ;;
  shell\ pm\ path\ *)
    if [[ "${PACKAGE_MISSING:-0}" == "1" ]]; then
      exit 1
    fi
    echo 'package:/data/app/com.talabatmart.firesafety/base.apk'
    ;;
  shell\ getprop\ sys.boot_completed) echo 1 ;;
  shell\ am\ start\ -W\ *)
    echo 'Starting: Intent { cmp=com.talabatmart.firesafety/.MainActivity }'
    echo 'Status: ok'
    echo 'Activity: com.talabatmart.firesafety/.MainActivity'
    echo 'ThisTime: 120'
    ;;
  shell\ dumpsys\ activity\ activities)
    echo "  topResumedActivity=ActivityRecord{fixture u0 ${RESUMED_ACTIVITY:-com.talabatmart.firesafety/.MainActivity} t12}"
    ;;
  shell\ dumpsys\ activity\ top)
    echo "ACTIVITY ${RESUMED_ACTIVITY:-com.talabatmart.firesafety/.MainActivity}"
    ;;
  shell\ pidof\ *)
    if [[ "${NO_PROCESS:-0}" == "1" ]]; then
      exit 1
    fi
    echo 4321
    ;;
  shell\ dumpsys\ package\ *) echo 'Packages:'; echo '  Package [com.talabatmart.firesafety]' ;;
  shell\ dumpsys\ window\ windows)
    echo "mCurrentFocus=Window{fixture u0 com.talabatmart.firesafety/com.talabatmart.firesafety.MainActivity}"
    ;;
  shell\ dumpsys\ meminfo\ *) echo 'Applications Memory Usage' ;;
  devices\ -l) echo 'List of devices attached'; echo 'emulator-5554 device product:test' ;;
  logcat\ -d\ -b\ crash\ -v\ threadtime)
    echo '--------- beginning of crash'
    if [[ "${CRASH_LOG:-0}" == "1" ]]; then
      echo 'FATAL EXCEPTION: main'
      echo 'Process: com.talabatmart.firesafety, PID: 4321'
      echo 'java.lang.RuntimeException: fixture crash'
    fi
    if [[ "${ANR_LOG:-0}" == "1" ]]; then
      echo 'ANR in com.talabatmart.firesafety'
    fi
    ;;
  logcat\ -d\ -b\ main\ -b\ system\ -b\ crash\ -v\ threadtime)
    if [[ "${ANR_LOG:-0}" == "1" ]]; then
      echo 'ANR in com.talabatmart.firesafety'
      echo 'Reason: Input dispatching timed out'
    fi
    echo 'fixture logcat'
    ;;
  logcat\ -d) echo 'fixture logcat' ;;
  *) echo "unexpected adb invocation: $*" >&2; exit 9 ;;
esac
EOF
chmod +x "$TMP/bin/adb"
printf 'apk' >"$TMP/app.apk"

run_success() {
  local name="success"
  ADB_TRACE="$TMP/$name.trace" PATH="$TMP/bin:$PATH" SMOKE_DIAGNOSTICS_DIR="$TMP/$name" \
    ADB_READY_TIMEOUT=5 ADB_COMMAND_TIMEOUT=2 BOOT_TIMEOUT=5 LAUNCH_TIMEOUT=2 \
    ACTIVITY_TIMEOUT=2 STARTUP_TIMEOUT=2 SETTLE_SECONDS=0 POLL_INTERVAL=0 \
    bash "$SMOKE" "$TMP/app.apk" >/dev/null
  grep -q '^smoke_exit_code=0$' "$TMP/$name/smoke-result.txt"
  test -s "$TMP/$name/emulator-devices.txt"
  test -s "$TMP/$name/emulator-package.txt"
  test -s "$TMP/$name/emulator-package-path.txt"
  test -s "$TMP/$name/emulator-pid.txt"
  test -s "$TMP/$name/emulator-activities.txt"
  test -s "$TMP/$name/emulator-windows.txt"
  test -s "$TMP/$name/emulator-logcat.txt"
  test -s "$TMP/$name/emulator-logcat-crash.txt"
}

run_failure() {
  local name="$1"
  shift
  set +e
  env ADB_TRACE="$TMP/$name.trace" PATH="$TMP/bin:$PATH" SMOKE_DIAGNOSTICS_DIR="$TMP/$name" \
    ADB_READY_TIMEOUT=2 ADB_COMMAND_TIMEOUT=1 BOOT_TIMEOUT=2 LAUNCH_TIMEOUT=1 \
    ACTIVITY_TIMEOUT=1 STARTUP_TIMEOUT=1 SETTLE_SECONDS=0 POLL_INTERVAL=0 \
    "$@" bash "$SMOKE" "$TMP/app.apk" >/dev/null 2>&1
  local rc=$?
  set -e
  printf '%s\n' "$rc"
}

run_success

# The real APK must be installed, the real component launched, and the app
# process and resumed activity verified.
grep -q '^wait-for-device$' "$TMP/success.trace"
grep -q '^install -r -t ' "$TMP/success.trace"
grep -q '^shell pm path ' "$TMP/success.trace"
grep -q '^logcat -c$' "$TMP/success.trace"
grep -q '^shell am start -W -n com.talabatmart.firesafety/.MainActivity$' "$TMP/success.trace"
grep -q '^shell pidof ' "$TMP/success.trace"
grep -q '^shell dumpsys activity activities$' "$TMP/success.trace"
grep -q 'logcat -d -b crash' "$TMP/success.trace"

[[ "$(run_failure launch-failure FAIL_START=1)" != 0 ]]
grep -q '^smoke_exit_code=1$' "$TMP/launch-failure/smoke-result.txt"

[[ "$(run_failure not-resumed RESUMED_ACTIVITY=com.android.launcher/.Launcher)" != 0 ]]
grep -q '^smoke_exit_code=1$' "$TMP/not-resumed/smoke-result.txt"
test -s "$TMP/not-resumed/resumed-activity.txt"

[[ "$(run_failure fatal-crash CRASH_LOG=1)" != 0 ]]
grep -q '^smoke_exit_code=1$' "$TMP/fatal-crash/smoke-result.txt"
grep -qi 'FATAL EXCEPTION' "$TMP/fatal-crash/crash-check.txt"

[[ "$(run_failure anr ANR_LOG=1)" != 0 ]]
grep -q '^smoke_exit_code=1$' "$TMP/anr/smoke-result.txt"
test -f "$TMP/anr/smoke-result.txt"

[[ "$(run_failure adb-timeout BLOCK_WAIT=1)" != 0 ]]
grep -q '^smoke_exit_code=1$' "$TMP/adb-timeout/smoke-result.txt"

[[ "$(run_failure install-failure FAIL_INSTALL=1)" != 0 ]]
grep -q '^smoke_exit_code=1$' "$TMP/install-failure/smoke-result.txt"

[[ "$(run_failure missing-package PACKAGE_MISSING=1)" != 0 ]]
grep -q '^smoke_exit_code=1$' "$TMP/missing-package/smoke-result.txt"

[[ "$(run_failure no-process NO_PROCESS=1)" != 0 ]]
grep -q '^smoke_exit_code=1$' "$TMP/no-process/smoke-result.txt"

# A broken adb must not stop diagnostics from being written, and the failure
# exit code must survive diagnostics collection.
[[ "$(run_failure diagnostics-failure FAIL_INSTALL=1 FAIL_DIAGNOSTICS=1)" == 1 ]]
grep -q '^smoke_exit_code=1$' "$TMP/diagnostics-failure/smoke-result.txt"

echo 'Emulator smoke helper tests passed'
