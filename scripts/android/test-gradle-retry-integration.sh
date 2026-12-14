#!/usr/bin/env bash
# Fault-injection integration test for gradle-with-retry.sh.
#
# A real Gradle build downloads a real dependency from an HTTP server on
# 127.0.0.1. The server answers the first dependency requests with a scripted
# HTTP 429 or HTTP 503, then serves the artifact. The test proves that the
# wrapper waits and retries, that a persistent 429 stops after three attempts,
# and that permanent failures are never retried.
#
# Gradle 8.11.1 retries a 429 or a 503 twice on its own. The fault therefore
# covers its three internal requests, and the next Gradle attempt is the one the
# wrapper starts.
#
# Every scenario starts from a genuinely empty GRADLE_USER_HOME, so the first
# Gradle invocation prints its cold-start welcome banner. That banner contains
# the sentence "Java compilation errors at the end of the build output", which a
# broad permanent-error pattern used to read as a compile failure. The test
# asserts that the banner is present in the first attempt and that the 429 or
# 503 is still retried, so this regression cannot return unnoticed.
#
# Bounded and isolated: each scenario has its own temporary GRADLE_USER_HOME,
# every Gradle run has a hard timeout, the server binds 127.0.0.1 only, and all
# processes and files are removed on success, failure, or timeout. No production
# repository is contacted. Needs bash, curl, python3 and a JDK 17+; the Gradle
# distribution must already be in the wrapper cache (the Android build makes it).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WRAPPER="$HERE/gradle-with-retry.sh"
BASE_DELAY="${INTEGRATION_BASE_DELAY:-3}"
MAX_DELAY="${INTEGRATION_MAX_DELAY:-10}"
RUN_TIMEOUT="${INTEGRATION_RUN_TIMEOUT:-150}"
GRADLE_INTERNAL_TRIES=3
DEPENDENCY="com.example.fault:dep:1.0"

fail() { printf '::error::%s\n' "$*" >&2; exit 1; }
ok() { printf 'ok: %s\n' "$*"; }

for cmd in python3 curl timeout find awk; do
  command -v "$cmd" >/dev/null 2>&1 || fail "missing required command: $cmd"
done

if [[ -n "${JAVA_HOME:-}" && -x "$JAVA_HOME/bin/java" ]]; then
  :
elif command -v java >/dev/null 2>&1; then
  JAVA_HOME="$(cd "$(dirname "$(readlink -f "$(command -v java)")")/.." && pwd)"
  export JAVA_HOME
else
  fail 'no JDK found. Set JAVA_HOME to a JDK 17+ install.'
fi

GRADLE_BIN="${GRADLE_BIN:-}"
if [[ -z "$GRADLE_BIN" ]]; then
  CACHE="${GRADLE_USER_HOME:-$HOME/.gradle}"
  GRADLE_BIN="$(find "$CACHE/wrapper/dists" -maxdepth 6 -type f -path '*/gradle-*/bin/gradle' 2>/dev/null | sort | tail -1 || true)"
fi
[[ -n "$GRADLE_BIN" && -x "$GRADLE_BIN" ]] || fail 'Gradle distribution not found. Set GRADLE_BIN, or run android/gradlew --version once.'
printf 'Gradle %s\n' "$("$GRADLE_BIN" --version 2>/dev/null | awk '/^Gradle /{print $2; exit}')"
printf 'Java %s\n' "$("$JAVA_HOME/bin/java" -version 2>&1 | head -1)"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/gradle-retry-it.XXXXXX")"
PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  done
  rm -rf "$TMP"
}
trap cleanup EXIT INT TERM HUP

cat >"$TMP/server.py" <<'PY'
import io, os, threading, time, zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TRACE, PORT_FILE = os.environ["TRACE"], os.environ["PORT_FILE"]
FAIL_FIRST = int(os.environ.get("FAULT_FAIL_FIRST", "0"))
FAIL_STATUS = int(os.environ.get("FAULT_STATUS", "429"))
RETRY_AFTER = os.environ.get("FAULT_RETRY_AFTER", "2")

POM = (b'<?xml version="1.0" encoding="UTF-8"?>\n'
       b'<project xmlns="http://maven.apache.org/POM/4.0.0">\n'
       b'  <modelVersion>4.0.0</modelVersion>\n'
       b'  <groupId>com.example.fault</groupId>\n'
       b'  <artifactId>dep</artifactId>\n'
       b'  <version>1.0</version>\n'
       b'  <packaging>jar</packaging>\n'
       b'</project>\n')

buf = io.BytesIO()
with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as jar:
    jar.writestr("META-INF/MANIFEST.MF", "Manifest-Version: 1.0\r\n\r\n")
    jar.writestr("marker.txt", "fault-injection dependency\n")
JAR = buf.getvalue()

# Only this exact artifact is served; every other path, including any other
# coordinate, answers 404.
ARTIFACTS = {
    "/repo/com/example/fault/dep/1.0/dep-1.0.pom": (POM, "application/xml"),
    "/repo/com/example/fault/dep/1.0/dep-1.0.jar": (JAR, "application/java-archive"),
}

lock = threading.Lock()
state = {"seq": 0, "artifact": 0}


def record(method, path, status, fault):
    with lock:
        state["seq"] += 1
        seq = state["seq"]
    with open(TRACE, "a", encoding="utf-8") as out:
        out.write("REQ\t%d\t%d\t%s\t%s\t%d\t%s\n"
                  % (seq, int(time.time() * 1000), method, path, status,
                     "FAULT" if fault else "-"))
        out.flush()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.reply(False)

    def do_HEAD(self):
        self.reply(True)

    def reply(self, head_only):
        path = self.path.split("?", 1)[0]
        method = "HEAD" if head_only else "GET"
        if path == "/health":
            record(method, path, 200, False)
            return self.send(200, b"ok\n", "text/plain", head_only, False)

        artifact = ARTIFACTS.get(path)
        status, body, ctype, fault = 404, b"not found\n", "text/plain", False
        if artifact is not None:
            with lock:
                state["artifact"] += 1
                number = state["artifact"]
            if number <= FAIL_FIRST:
                status, body, fault = FAIL_STATUS, b"injected failure\n", True
            else:
                status, (body, ctype) = 200, artifact
        record(method, path, status, fault)
        self.send(status, body, ctype, head_only, fault)

    def send(self, status, body, ctype, head_only, fault):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        if fault:
            self.send_header("Retry-After", RETRY_AFTER)
        self.end_headers()
        if not head_only:
            self.wfile.write(body)
        self.close_connection = True


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
server.daemon_threads = True
with open(PORT_FILE, "w", encoding="utf-8") as handle:
    handle.write(str(server.server_address[1]))
server.serve_forever(poll_interval=0.1)
PY

cat >"$TMP/probe.sh" <<'PROBE'
#!/usr/bin/env bash
set -euo pipefail
code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "${FAULT_HEALTH_URL:?}" 2>/dev/null)" || code=000
printf '%s 0\n' "$code"
PROBE
chmod +x "$TMP/probe.sh"

make_project() {
  local dir="$1" coords="$2"
  mkdir -p "$dir"
  printf "rootProject.name = 'retry-integration'\n" >"$dir/settings.gradle"
  cat >"$dir/build.gradle" <<EOF
plugins { id 'base' }
repositories {
    maven {
        url = uri(System.getenv('FAULT_REPO_URL'))
        allowInsecureProtocol = true
    }
}
configurations { faultDep }
dependencies { faultDep '$coords' }
tasks.register('resolveDep') {
    doLast {
        configurations.faultDep.resolve().each { file ->
            println "RESOLVED \${file.name} \${file.length()} bytes"
        }
    }
}
EOF
}

make_project "$TMP/project" "$DEPENDENCY"
make_project "$TMP/missing" "com.example.missing:missing:9.9.9"
mkdir -p "$TMP/compile/src/main/java"
printf "rootProject.name = 'retry-compile'\n" >"$TMP/compile/settings.gradle"
printf "plugins { id 'java' }\n" >"$TMP/compile/build.gradle"
cat >"$TMP/compile/src/main/java/Broken.java" <<'EOF'
public class Broken {
    void use() {
        MissingType value = null;
        value.toString();
    }
}
EOF

LAST_RC=0
LAST_OUT=""
LAST_TRACE=""
LAST_HOME=""
LAST_ELAPSED_MS=0
PORT=""

start_server() {
  local name="$1" fail_first="$2" status="$3"
  local dir="$TMP/run-$name"
  mkdir -p "$dir"
  LAST_TRACE="$dir/requests.tsv"
  : >"$LAST_TRACE"
  PORT=""
  TRACE="$LAST_TRACE" PORT_FILE="$dir/port" FAULT_FAIL_FIRST="$fail_first" \
    FAULT_STATUS="$status" FAULT_RETRY_AFTER=2 \
    python3 "$TMP/server.py" >"$dir/server.log" 2>&1 &
  PIDS+=("$!")
  for _ in $(seq 1 200); do
    if [[ -s "$dir/port" ]]; then PORT="$(cat "$dir/port")"; break; fi
    sleep 0.05
  done
  [[ -n "$PORT" ]] || fail "[$name] local fault server did not start"
}

stop_server() {
  for pid in "${PIDS[@]:-}"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  done
  PIDS=()
  wait 2>/dev/null || true
}

run_wrapper() {
  local name="$1" project="$2" task="$3"
  LAST_HOME="$TMP/run-$name/home"
  LAST_OUT="$TMP/run-$name/gradle.log"
  mkdir -p "$LAST_HOME"
  # No warm-up: the home must be empty, so Gradle really is cold on this run.
  [[ -z "$(ls -A "$LAST_HOME")" ]] || fail "[$name] GRADLE_USER_HOME is not empty: $LAST_HOME"
  printf 'cold GRADLE_USER_HOME for %s: %s (0 entries)\n' "$name" "$LAST_HOME"
  local start end
  start="$(date +%s%3N)"
  set +e
  FAULT_REPO_URL="http://127.0.0.1:${PORT}/repo" \
  FAULT_HEALTH_URL="http://127.0.0.1:${PORT}/health" \
  GRADLE_USER_HOME="$LAST_HOME" \
  GRADLE_RETRY_BASE_DELAY="$BASE_DELAY" GRADLE_RETRY_MAX_DELAY="$MAX_DELAY" \
  GRADLE_RETRY_PROBE_CMD="$TMP/probe.sh" \
    timeout --signal=TERM --kill-after=15 "$RUN_TIMEOUT" \
      bash "$WRAPPER" "$GRADLE_BIN" --project-dir "$project" --no-daemon \
        --console=plain --stacktrace "$task" >"$LAST_OUT" 2>&1
  LAST_RC=$?
  set -e
  end="$(date +%s%3N)"
  LAST_ELAPSED_MS=$(( end - start ))
}

attempts() { grep -c 'Gradle attempt' "$LAST_OUT" || true; }
faults() { awk -F'\t' '$7 == "FAULT" { n++ } END { print n + 0 }' "$LAST_TRACE"; }
announced_wait() { sed -n 's/.*Retrying in \([0-9][0-9]*\)s.*/\1/p' "$LAST_OUT" | head -1; }

# Milliseconds from the last injected fault to the first successful artifact
# request. This is the wrapper's wait plus the restart of Gradle.
wait_ms() {
  local last_ok
  local last
  last="$(awk -F'\t' '$7 == "FAULT" { ts = $3 } END { print ts + 0 }' "$LAST_TRACE")"
  [[ "$last" != 0 ]] || { echo -1; return 0; }
  last_ok="$(awk -F'\t' -v a="$last" '$6 == 200 && $5 ~ /\.(pom|jar)$/ && $3 > a { print $3; exit }' "$LAST_TRACE")"
  [[ -n "$last_ok" ]] || { echo -1; return 0; }
  echo $(( last_ok - last ))
}

show() {
  printf 'requests for %s:\n' "$1"
  awk -F'\t' -v b="$2" '{ printf "  #%-2s %+7d ms  %-4s %-58s %s %s\n", $2, $3 - b, $4, $5, $6, $7 }' "$LAST_TRACE"
}

want_exit() {
  if [[ "$2" == 0 ]]; then
    [[ "$LAST_RC" == 0 ]] || fail "[$1] exit $LAST_RC, expected 0"
  else
    [[ "$LAST_RC" != 0 ]] || fail "[$1] exit 0, expected a failure"
  fi
}
want_attempts() {
  local got
  got="$(attempts)"
  [[ "$got" == "$2" ]] || fail "[$1] Gradle attempts: $got, expected $2"
}
# Prove the run really started cold: the welcome banner was printed, it holds
# the sentence that used to be read as a compile failure, and it is part of the
# first Gradle attempt only.
want_cold_banner() {
  local name="$1" banner_line end_line
  grep -q 'Welcome to Gradle' "$LAST_OUT" \
    || fail "[$name] first invocation printed no cold-start welcome banner"
  grep -qi 'compilation errors at the end of the build output' "$LAST_OUT" \
    || fail "[$name] cold-start banner lacks the text that used to trip the classifier"
  banner_line="$(grep -n 'Welcome to Gradle' "$LAST_OUT" | head -1 | cut -d: -f1)"
  end_line="$(grep -n '::endgroup::' "$LAST_OUT" | head -1 | cut -d: -f1)"
  [[ -n "$banner_line" && -n "$end_line" && "$banner_line" -lt "$end_line" ]] \
    || fail "[$name] welcome banner is not inside the first Gradle attempt"
  ok "[$name] genuinely cold home: welcome banner (with the compile-error sentence) printed in attempt 1"
}

want_transient_recovery() {
  local name="$1" wait
  want_cold_banner "$name"
  want_exit "$name" 0
  want_attempts "$name" 2
  grep -q 'Gradle succeeded on attempt 2/3' "$LAST_OUT" || fail "[$name] no second-attempt success"
  [[ "$(faults)" == "$GRADLE_INTERNAL_TRIES" ]] || fail "[$name] injected $(faults) faults, expected $GRADLE_INTERNAL_TRIES"
  wait="$(announced_wait)"
  [[ -n "$wait" ]] || fail "[$name] wrapper logged no wait"
  [[ "$wait" -ge "$BASE_DELAY" && "$wait" -le "$MAX_DELAY" ]] || fail "[$name] wait ${wait}s outside ${BASE_DELAY}-${MAX_DELAY}s"
  local gap
  gap="$(wait_ms)"
  [[ "$gap" -ge $(( wait * 1000 - 200 )) ]] || fail "[$name] gap ${gap} ms is shorter than the announced ${wait}s"
  [[ "$gap" -le 90000 ]] || fail "[$name] gap ${gap} ms is far above the cap"
  ok "[$name] wrapper waited ${wait}s; measured ${gap} ms from the last fault to the retried download"
  local jar
  jar="$(find "$LAST_HOME/caches/modules-2/files-2.1/com.example.fault/dep" -name 'dep-1.0.jar' -size +0c 2>/dev/null | head -1)"
  [[ -n "$jar" ]] || fail "[$name] dependency jar is not in the isolated cache"
  grep -q 'RESOLVED dep-1.0.jar' "$LAST_OUT" || fail "[$name] Gradle did not resolve the dependency"
  ok "[$name] dependency downloaded ($(wc -c <"$jar") bytes) and resolved after one retry"
}

echo
echo '=== http-429-recovery: dependency answers 429, then 200 ==='
start_server http-429-recovery "$GRADLE_INTERNAL_TRIES" 429
run_wrapper http-429-recovery "$TMP/project" resolveDep
stop_server
show http-429-recovery "$(head -1 "$LAST_TRACE" | cut -f3)"
want_transient_recovery http-429-recovery

echo
echo '=== http-503-recovery: dependency answers 503, then 200 ==='
start_server http-503-recovery "$GRADLE_INTERNAL_TRIES" 503
run_wrapper http-503-recovery "$TMP/project" resolveDep
stop_server
show http-503-recovery "$(head -1 "$LAST_TRACE" | cut -f3)"
want_transient_recovery http-503-recovery

echo
echo '=== http-429-persistent: every dependency request answers 429 ==='
start_server http-429-persistent 100000 429
run_wrapper http-429-persistent "$TMP/project" resolveDep
stop_server
show http-429-persistent "$(head -1 "$LAST_TRACE" | cut -f3)"
want_cold_banner http-429-persistent
want_exit http-429-persistent 1
want_attempts http-429-persistent 3
grep -q 'No attempts left' "$LAST_OUT" || fail '[http-429-persistent] attempts not reported as exhausted'
[[ "$(faults)" -ge "$GRADLE_INTERNAL_TRIES" ]] || fail '[http-429-persistent] too few injected faults'
first_fault="$(awk -F'\t' '$7 == "FAULT" { print $3; exit }' "$LAST_TRACE")"
last_fault="$(awk -F'\t' '$7 == "FAULT" { ts = $3 } END { print ts }' "$LAST_TRACE")"
span=$(( last_fault - first_fault ))
[[ "$LAST_ELAPSED_MS" -ge $(( BASE_DELAY * 1000 * 2 )) ]] || fail "[http-429-persistent] run ${LAST_ELAPSED_MS} ms is shorter than two waits"
ok "[http-429-persistent] failed after 3 attempts; $(faults) faults over ${span} ms, total ${LAST_ELAPSED_MS} ms"
[[ ! -d "$LAST_HOME/caches/modules-2/files-2.1/com.example.fault/dep" ]] || fail '[http-429-persistent] dependency reached the cache'
ok '[http-429-persistent] dependency did not reach the cache'

echo
echo '=== permanent-missing-artifact: repository answers 404 ==='
start_server permanent-missing-artifact 0 429
run_wrapper permanent-missing-artifact "$TMP/missing" resolveDep
stop_server
show permanent-missing-artifact "$(head -1 "$LAST_TRACE" | cut -f3)"
want_exit permanent-missing-artifact 1
want_attempts permanent-missing-artifact 1
grep -q 'permanent error' "$LAST_OUT" || fail '[permanent-missing-artifact] not classified as permanent'
! grep -q 'Retrying in' "$LAST_OUT" || fail '[permanent-missing-artifact] wrapper retried a permanent failure'
ok '[permanent-missing-artifact] one attempt, no wait, permanent classification'

echo
echo '=== permanent-compile-error: real javac compile error ==='
start_server permanent-compile-error 0 429
run_wrapper permanent-compile-error "$TMP/compile" compileJava
stop_server
want_exit permanent-compile-error 1
want_attempts permanent-compile-error 1
grep -q 'cannot find symbol' "$LAST_OUT" || fail '[permanent-compile-error] javac error missing from the log'
grep -q 'permanent error' "$LAST_OUT" || fail '[permanent-compile-error] not classified as permanent'
! grep -q 'Retrying in' "$LAST_OUT" || fail '[permanent-compile-error] wrapper retried a compile error'
ok '[permanent-compile-error] one attempt, no wait, permanent classification'

echo
echo 'Gradle retry integration tests passed'
