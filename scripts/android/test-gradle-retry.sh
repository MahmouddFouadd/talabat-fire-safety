#!/usr/bin/env bash
# Fixture tests for gradle-with-retry.sh. No Gradle, Java or network is used.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WRAPPER="$SCRIPT_DIR/gradle-with-retry.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

# Fake Gradle: FAKE_MODE decides what each attempt does. FAKE_RUNS counts calls.
cat >"$TMP/bin/fake-gradle" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
runs=$(( $(cat "${FAKE_RUNS:?}" 2>/dev/null || echo 0) + 1 ))
printf '%s\n' "$runs" >"$FAKE_RUNS"
printf 'fake gradle run %s: %s\n' "$runs" "$*"

fail_build() { printf 'FAILURE: Build failed with an exception.\n%s\n' "$1"; exit 1; }

case "${FAKE_MODE:?}" in
  success) exit 0 ;;
  transient-once)
    (( runs == 1 )) || exit 0
    fail_build "> Could not GET 'https://repo.maven.apache.org/maven2/androidx/core/core/1.13.0/core-1.13.0.pom'. Received status code 429 from server: Too Many Requests"
    ;;
  always-429)
    fail_build "> Could not resolve all files for configuration ':app:debugCompileClasspath'.
   > Could not GET 'https://repo.maven.apache.org/maven2/androidx/core/core/1.13.0/core-1.13.0.pom'. Received status code 429 from server: Too Many Requests"
    ;;
  transient-503-once)
    (( runs == 1 )) || exit 0
    fail_build "> Could not GET 'https://dl.google.com/dl/android/maven2/com/android/tools/build/gradle/8.10.1/gradle-8.10.1.pom'. Received status code 503 from server: Service Unavailable"
    ;;
  timeout-once)
    (( runs == 1 )) || exit 0
    fail_build "> Could not GET 'https://repo.maven.apache.org/maven2/androidx/core/core/1.13.0/core-1.13.0.pom'. Read timed out"
    ;;
  compile-error)
    fail_build "> Task :app:compileDebugJavaWithJavac FAILED
/__w/app/MainActivity.java:12: error: cannot find symbol
Compilation error. See log for more details"
    ;;
  test-failure)
    fail_build "> Task :app:testDebugUnitTest FAILED
There were failing tests. See the report at: file:///tmp/report/index.html"
    ;;
  signing-failure)
    fail_build "jarsigner: java.lang.SecurityException: Invalid certificate chain"
    ;;
  missing-artifact)
    fail_build "> Could not resolve all files for configuration ':app:debugCompileClasspath'.
   > Could not find com.example.missing:library:9.9.9."
    ;;
  *) fail_build "unknown mode ${FAKE_MODE}" ;;
esac
EOF
chmod +x "$TMP/bin/fake-gradle"

cat >"$TMP/bin/fake-sleep" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$1" >>"${SLEEP_TRACE:?}"
EOF
chmod +x "$TMP/bin/fake-sleep"

cat >"$TMP/bin/fake-probe" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' probe >>"${PROBE_TRACE:?}"
printf '%s\n' "${PROBE_RESULT:-200 0}"
EOF
chmod +x "$TMP/bin/fake-probe"

# Run the wrapper with a fixture and print "<exit code> <gradle runs>".
run_case() {
  local name="$1" mode="$2"
  shift 2
  rm -f "$TMP/$name.runs" "$TMP/$name.sleeps" "$TMP/$name.probes"
  set +e
  env FAKE_MODE="$mode" FAKE_RUNS="$TMP/$name.runs" SLEEP_TRACE="$TMP/$name.sleeps" \
    PROBE_TRACE="$TMP/$name.probes" GRADLE_RETRY_SLEEP_CMD="$TMP/bin/fake-sleep" \
    GRADLE_RETRY_PROBE_CMD="$TMP/bin/fake-probe" GRADLE_RETRY_BASE_DELAY=1 \
    GRADLE_RETRY_MAX_DELAY=4 "$@" \
    bash "$WRAPPER" "$TMP/bin/fake-gradle" --no-daemon assembleDebug \
    >"$TMP/$name.out" 2>&1
  local rc=$?
  set -e
  printf '%s %s\n' "$rc" "$(cat "$TMP/$name.runs" 2>/dev/null || echo 0)"
}

# 1. A first-time success runs Gradle exactly once and never sleeps or probes.
read -r rc runs <<<"$(run_case success success)"
[[ "$rc" == 0 && "$runs" == 1 ]]
[[ ! -s "$TMP/success.sleeps" ]]
[[ ! -s "$TMP/success.probes" ]]
grep -q 'assembleDebug' "$TMP/success.out"

# 2. One HTTP 429 then success: 2 runs, exit 0, one wait, one Retry-After probe.
read -r rc runs <<<"$(run_case transient-once transient-once)"
[[ "$rc" == 0 && "$runs" == 2 ]]
[[ "$(wc -l <"$TMP/transient-once.sleeps")" == 1 ]]
[[ "$(wc -l <"$TMP/transient-once.probes")" == 1 ]]
grep -q 'Gradle succeeded on attempt 2/3' "$TMP/transient-once.out"

# 3. A persistent 429 stops after the maximum of 3 attempts and fails.
read -r rc runs <<<"$(run_case always-429 always-429)"
[[ "$rc" != 0 && "$runs" == 3 ]]
[[ "$(wc -l <"$TMP/always-429.sleeps")" == 2 ]]
grep -q 'No attempts left' "$TMP/always-429.out"

# 4. Even a larger configured limit is clamped to 3 attempts.
read -r rc runs <<<"$(run_case clamp always-429 GRADLE_RETRY_MAX_ATTEMPTS=9)"
[[ "$rc" != 0 && "$runs" == 3 ]]

# 5. Exponential backoff grows between attempts (jitter keeps it >= base).
mapfile -t sleeps <"$TMP/always-429.sleeps"
(( sleeps[1] >= sleeps[0] ))

# 6. Retry-After wins over the computed backoff and is capped at MAX_DELAY.
read -r rc runs <<<"$(run_case retry-after always-429 GRADLE_RETRY_MAX_ATTEMPTS=2 PROBE_RESULT='429 2')"
[[ "$rc" != 0 && "$runs" == 2 ]]
[[ "$(head -1 "$TMP/retry-after.sleeps")" == 2 ]]
grep -q 'Retry-After 2s' "$TMP/retry-after.out"

read -r rc runs <<<"$(run_case retry-after-capped always-429 GRADLE_RETRY_MAX_ATTEMPTS=2 PROBE_RESULT='429 600')"
[[ "$rc" != 0 && "$runs" == 2 ]]
[[ "$(head -1 "$TMP/retry-after-capped.sleeps")" == 4 ]]

# 7. A 5xx download failure is retried; a healthy repository stops the retry.
read -r rc runs <<<"$(run_case http-503 transient-503-once)"
[[ "$rc" == 0 && "$runs" == 2 ]]

# 8. A network timeout is retried only when the repository probe is unhealthy.
read -r rc runs <<<"$(run_case timeout-retried timeout-once PROBE_RESULT='000 0')"
[[ "$rc" == 0 && "$runs" == 2 ]]

read -r rc runs <<<"$(run_case timeout-healthy timeout-once PROBE_RESULT='200 0')"
[[ "$rc" != 0 && "$runs" == 1 ]]

# 9. Permanent failures fail at once and never probe or sleep.
read -r rc runs <<<"$(run_case compile compile-error)"
[[ "$rc" != 0 && "$runs" == 1 ]]
[[ ! -s "$TMP/compile.probes" && ! -s "$TMP/compile.sleeps" ]]
grep -q 'permanent error' "$TMP/compile.out"

read -r rc runs <<<"$(run_case tests test-failure)"
[[ "$rc" != 0 && "$runs" == 1 ]]

read -r rc runs <<<"$(run_case signing signing-failure)"
[[ "$rc" != 0 && "$runs" == 1 ]]

# A missing artifact is permanent even if the log also shows a network error.
read -r rc runs <<<"$(run_case missing missing-artifact PROBE_RESULT='429 1')"
[[ "$rc" != 0 && "$runs" == 1 ]]

# 10. The original Gradle exit code survives a permanent failure.
set +e
env FAKE_MODE=compile-error FAKE_RUNS="$TMP/exitcode.runs" PROBE_TRACE="$TMP/exitcode.probes" \
  SLEEP_TRACE="$TMP/exitcode.sleeps" GRADLE_RETRY_SLEEP_CMD="$TMP/bin/fake-sleep" \
  GRADLE_RETRY_PROBE_CMD="$TMP/bin/fake-probe" \
  bash "$WRAPPER" "$TMP/bin/fake-gradle" assembleDebug >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" == 1 ]]

# 11. A missing Gradle executable argument is a usage error, not a retry loop.
set +e
bash "$WRAPPER" >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" == 2 ]]

echo 'Gradle retry wrapper tests passed'
