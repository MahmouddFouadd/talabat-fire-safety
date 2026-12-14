#!/usr/bin/env bash
# Bounded retry around one Gradle build step for transient dependency download
# failures: HTTP 429 (Too Many Requests), HTTP 5xx and connection/socket errors.
#
# Gradle 8.11.1 is not immediate here: it retries an HTTP 429 or 5xx answer from
# a repository twice on its own before it fails the build. This wrapper is an
# outer layer above that: when Gradle's own two retries are used up and the
# failure is a repository status or a network error, the whole build step runs
# again. One Gradle attempt here can therefore be three HTTP requests.
#
# Rules:
#   - at most MAX_ATTEMPTS (3) attempts in total;
#   - exponential backoff with jitter; a Retry-After value from the repository
#     replaces the computed wait, and is capped at MAX_DELAY seconds;
#   - permanent failures fail at once and are never retried: compile errors,
#     test failures, lint failures, signing and certificate errors, and
#     artifacts that do not exist;
#   - a successful attempt stops the loop. Gradle reuses the dependency cache,
#     so artifacts already downloaded are not downloaded again.
#
# Usage:
#   scripts/android/gradle-with-retry.sh <gradle-executable> [gradle args...]
#
# Example:
#   scripts/android/gradle-with-retry.sh ./gradlew --no-daemon assembleDebug
set -euo pipefail

MAX_ATTEMPTS="${GRADLE_RETRY_MAX_ATTEMPTS:-3}"
BASE_DELAY="${GRADLE_RETRY_BASE_DELAY:-5}"
MAX_DELAY="${GRADLE_RETRY_MAX_DELAY:-60}"
PROBE_TIMEOUT="${GRADLE_RETRY_PROBE_TIMEOUT:-10}"
SLEEP_CMD="${GRADLE_RETRY_SLEEP_CMD:-sleep}"
PROBE_CMD="${GRADLE_RETRY_PROBE_CMD:-}"

# Test-facing repositories. Only the status code matters, not the artifact.
PROBE_URLS=(
  "https://repo.maven.apache.org/maven2/junit/junit/4.13.2/junit-4.13.2.pom"
  "https://dl.google.com/dl/android/maven2/com/android/tools/build/gradle/8.10.1/gradle-8.10.1.pom"
)

# Failures that must never be retried.
#
# These are exact compiler, task and artifact diagnostics. Generic prose is
# deliberately absent: Gradle's cold-start welcome banner contains the sentence
# "Java compilation errors at the end of the build output", and a broad pattern
# such as "Compilation error" matched it, so the first build in a fresh
# GRADLE_USER_HOME classified a real HTTP 429 as permanent.
PERMANENT_RE='Compilation failed|Compilation error\. See log|e: file://|Unresolved reference|error: cannot find symbol|cannot find symbol|There were failing tests|Tests? failed|> Task [^ ]*(compile|lint|test|package|sign|bundle)[^ ]* FAILED|Keystore was tampered|password was incorrect|Invalid certificate|jarsigner:|Failed to read key|SigningConfig|APK Signature Scheme|Could not find [^ ]+\.[a-zA-Z]'

# Explicit rate-limit and server-error responses. These are transient by
# definition, so they are retried without a repository probe.
RATE_LIMIT_RE='HTTP 429|status code:? 429|Received status code 429|Too Many Requests|status code:? 5[0-9][0-9]'

# Other network-level download failures. These count as transient only when the
# repository probe also shows a transient problem, so a typo in a URL or a
# removed artifact still fails at once.
NETWORK_RE='Could not GET|Could not HEAD|Read timed out|Connect timed out|Connection reset|Connection refused|UnknownHostException|Temporary failure in name resolution|Remote host terminated|SocketTimeoutException|SSLException|SSLHandshakeException'

usage() {
  printf 'usage: %s <gradle-executable> [gradle args...]\n' "$0" >&2
  exit 2
}

[[ $# -ge 1 ]] || usage
GRADLE_BIN="$1"
shift

[[ -n "$GRADLE_BIN" ]] || usage

# Bounded by design: never more than 3 attempts, whatever the environment says.
if ! [[ "$MAX_ATTEMPTS" =~ ^[0-9]+$ ]] || (( MAX_ATTEMPTS < 1 )); then
  MAX_ATTEMPTS=3
fi
(( MAX_ATTEMPTS > 3 )) && MAX_ATTEMPTS=3

LOG_DIR="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
LOG_FILE="$(mktemp "$LOG_DIR/gradle-retry.XXXXXX.log")"
trap 'rm -f "$LOG_FILE"' EXIT

log() { printf '%s\n' "$*"; }
fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

# Print "<http status> <retry-after seconds>" for one URL. 000 means the
# request never completed (DNS, connect or timeout failure).
probe_url() {
  local url="$1" headers status after=""
  headers="$(mktemp "${TMPDIR:-/tmp}/gradle-probe.XXXXXX")"
  status="$(curl -sS -o /dev/null -D "$headers" --max-time "$PROBE_TIMEOUT" \
    -w '%{http_code}' "$url" 2>/dev/null)" || status="000"
  if [[ -s "$headers" ]]; then
    after="$(tr -d '\r' <"$headers" \
      | awk -F': *' 'tolower($1) == "retry-after" { print $2; exit }')"
  fi
  rm -f "$headers"
  # Only a numeric Retry-After is used; an HTTP date falls back to backoff.
  [[ "$after" =~ ^[0-9]+$ ]] || after=0
  printf '%s %s\n' "$status" "$after"
}

# Probe both repositories and report the first transient status, or 200 when
# every repository answers normally.
probe_repositories() {
  local url result status after
  if [[ -n "$PROBE_CMD" ]]; then
    result="$("$PROBE_CMD")"
    printf '%s\n' "$result"
    return 0
  fi
  for url in "${PROBE_URLS[@]}"; do
    read -r status after <<<"$(probe_url "$url")"
    case "$status" in
      429|5??|000|408)
        printf '%s %s\n' "$status" "$after"
        return 0
        ;;
    esac
  done
  printf '200 0\n'
}

is_transient_status() {
  case "$1" in
    429|5??|408|000) return 0 ;;
    *) return 1 ;;
  esac
}

# Print "<classification> <retry-after seconds>": permanent, or transient.
classify_failure() {
  local status after
  if grep -Eqi "$PERMANENT_RE" "$LOG_FILE"; then
    printf 'permanent 0\n'
    return 0
  fi
  if grep -Eqi "$RATE_LIMIT_RE" "$LOG_FILE"; then
    read -r status after <<<"$(probe_repositories)"
    printf 'transient %s\n' "$after"
    return 0
  fi
  if grep -Eqi "$NETWORK_RE" "$LOG_FILE"; then
    read -r status after <<<"$(probe_repositories)"
    if is_transient_status "$status"; then
      printf 'transient %s\n' "$after"
    else
      printf 'permanent 0\n'
    fi
    return 0
  fi
  printf 'permanent 0\n'
}

backoff_seconds() {
  local attempt="$1" retry_after="$2" delay jitter
  if (( retry_after > 0 )); then
    delay="$retry_after"
  else
    delay=$(( BASE_DELAY << (attempt - 1) ))
    # Jitter: up to 50% extra, so parallel jobs do not retry in lockstep.
    jitter=$(( RANDOM % (delay / 2 + 1) ))
    delay=$(( delay + jitter ))
  fi
  (( delay > MAX_DELAY )) && delay="$MAX_DELAY"
  printf '%s\n' "$delay"
}

attempt=1
while :; do
  log "::group::Gradle attempt ${attempt}/${MAX_ATTEMPTS}: ${GRADLE_BIN} $*"
  set +e
  "$GRADLE_BIN" "$@" 2>&1 | tee "$LOG_FILE"
  gradle_status="${PIPESTATUS[0]}"
  set -e
  log '::endgroup::'

  if (( gradle_status == 0 )); then
    if (( attempt > 1 )); then
      log "Gradle succeeded on attempt ${attempt}/${MAX_ATTEMPTS}."
    fi
    exit 0
  fi

  if (( attempt >= MAX_ATTEMPTS )); then
    fail "Gradle failed with exit code ${gradle_status} after ${attempt}/${MAX_ATTEMPTS} attempts. No attempts left."
  fi

  read -r classification retry_after <<<"$(classify_failure)"

  if [[ "$classification" != "transient" ]]; then
    fail "Gradle failed with exit code ${gradle_status} on a permanent error. Not retrying."
  fi

  delay="$(backoff_seconds "$attempt" "$retry_after")"
  if (( retry_after > 0 )); then
    log "Transient dependency download failure (rate limit, Retry-After ${retry_after}s). Retrying in ${delay}s."
  else
    log "Transient dependency download failure. Retrying in ${delay}s (attempt $(( attempt + 1 ))/${MAX_ATTEMPTS})."
  fi
  "$SLEEP_CMD" "$delay"

  attempt=$(( attempt + 1 ))
done
