#!/usr/bin/env bash
# Fixture tests for update-test.sh. No emulator or adb is required: a stand-in adb answers in pieces, as the real one does.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin" "$TMP/s"; cp "$HERE/update-test.sh" "$TMP/s/"
cat >"$TMP/s/emulator-smoke.sh" <<'EOF'
mkdir -p "$SMOKE_DIAGNOSTICS_DIR"; echo "$1" >"$STATE/apk"; [[ "${CRASH_ON:-}" != "$1" ]]
EOF
cat >"$TMP/bin/adb" <<'EOF'
#!/usr/bin/env bash
set -e
apk="$(cat "$STATE/apk")"
case "$*" in
  "shell dumpsys package "*)
    if [[ "$apk" == new.apk ]]; then n="${NEW_NAME:-v2.0.0}"; c="${NEW_CODE:-20}"; t="${NEW_FIRST:-2026-01-01 10:00:00}"; else n=v1.0.0; c=10; t='2026-01-01 10:00:00'; fi
    printf '    versionCode=%s minSdk=23 targetSdk=35\r\n    versionName=%s\r\n' "$c" "$n"; sleep 0.05
    printf '    User 0: ceDataInode=1 installed=true\r\n      firstInstallTime=%s\r\n' "$t"
    for i in 1 2 3 4; do sleep 0.02; for j in $(seq 200); do echo '      android.permission.CAMERA: granted=false'; done; done ;;
  "shell cat /sdcard/ui.xml") echo "<node package=\"com.talabatmart.firesafety\" password=\"$([[ "${BLANK_ON:-}" == "$apk" ]] && echo false || echo true)\"/>" ;;
  "shell uiautomator dump"*|"shell am force-stop"*|"exec-out screencap"*) ;;
  *) echo "unexpected adb call: $*" >&2; exit 9 ;;
esac
EOF
chmod +x "$TMP/bin/adb"
run() { # <name> <ok|expected message> [VAR=value...]
  local name="$1" want="$2" code=0; shift 2; mkdir -p "$TMP/$name"
  env "$@" STATE="$TMP/$name" PATH="$TMP/bin:$PATH" SMOKE_DIAGNOSTICS_DIR="$TMP/$name/out" SCREEN_TIMEOUT=1 SCREEN_POLL=0.2 \
    bash "$TMP/s/update-test.sh" old.apk new.apk v2.0.0 20 >"$TMP/$name.log" 2>&1 || code=$?
  if [[ "$want" == ok ]]; then [[ "$code" == 0 ]] && grep -q 'Update test passed: v1.0.0 -> v2.0.0' "$TMP/$name.log"
  else [[ "$code" != 0 ]] && grep -q "$want" "$TMP/$name.log"; fi || { echo "FAILED: $name (exit $code)"; cat "$TMP/$name.log"; exit 1; }
}
for i in 1 2 3; do run "update-$i" ok; done
run wrong-name 'says version v1.9.0' NEW_NAME=v1.9.0
run wrong-code 'has version code 21' NEW_CODE=21
run reinstalled 'installed again instead of updated' 'NEW_FIRST=2026-01-02 10:00:00'
run blank-screen 'sign-in screen was not drawn' BLANK_ON=new.apk
run crash '' CRASH_ON=new.apk
! grep -q 'Update test passed' "$TMP/crash.log"
echo "Update test fixtures passed"
