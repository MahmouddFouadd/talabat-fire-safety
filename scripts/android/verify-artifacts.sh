#!/usr/bin/env bash
# Verify Android artifacts: package/version metadata, cryptographic signatures
# and (optionally) that the signer certificate matches an expected SHA-256.
#
# APK and AAB verification are independent: a failure in one artifact never
# stops diagnostics for the other. The script exits non-zero if anything fails.
set -euo pipefail
export LC_ALL=C

usage() {
  echo "Usage: $0 --apk FILE [--aab FILE --bundletool JAR] --application-id ID --version-name NAME --version-code CODE [--expected-cert-sha256 HEX]" >&2
  exit 2
}

APK=""
AAB=""
APPLICATION_ID=""
VERSION_NAME=""
VERSION_CODE=""
EXPECTED_CERT=""
BUNDLETOOL=""
while (($#)); do
  case "$1" in
    --apk) APK="$2"; shift 2 ;;
    --aab) AAB="$2"; shift 2 ;;
    --application-id) APPLICATION_ID="$2"; shift 2 ;;
    --version-name) VERSION_NAME="$2"; shift 2 ;;
    --version-code) VERSION_CODE="$2"; shift 2 ;;
    --expected-cert-sha256) EXPECTED_CERT="$2"; shift 2 ;;
    --bundletool) BUNDLETOOL="$2"; shift 2 ;;
    *) usage ;;
  esac
done
[[ -n "$APK" && -n "$APPLICATION_ID" && -n "$VERSION_NAME" && -n "$VERSION_CODE" ]] || usage
[[ "$VERSION_CODE" =~ ^[0-9]+$ ]] || { echo "::error::Android versionCode must be a positive integer"; exit 1; }
(( VERSION_CODE > 0 && VERSION_CODE <= 2100000000 )) || { echo "::error::Android versionCode must be between 1 and 2100000000"; exit 1; }

# Normalize case, colons and whitespace so independent SHA-256 sources compare.
normalize_fingerprint() {
  tr -d '[:space:]:' | tr '[:lower:]' '[:upper:]'
}

verification_failed=0
report_failure() {
  echo "::error::$1"
  verification_failed=1
}

expected_cert=""
if [[ -n "$EXPECTED_CERT" ]]; then
  expected_cert="$(printf '%s' "$EXPECTED_CERT" | normalize_fingerprint)"
  [[ "$expected_cert" =~ ^[0-9A-F]{64}$ ]] \
    || { echo "::error::Expected certificate fingerprint is not a valid SHA-256 hex digest"; exit 1; }
fi

for artifact in "$APK" ${AAB:+"$AAB"}; do
  [[ -s "$artifact" ]] || report_failure "Missing or empty artifact: $artifact"
done

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
find_tool() {
  local name="$1"
  if command -v "$name" >/dev/null 2>&1; then command -v "$name"; return; fi
  [[ -n "$SDK_ROOT" && -d "$SDK_ROOT/build-tools" ]] || return 0
  find "$SDK_ROOT/build-tools" -type f -name "$name" -perm -111 2>/dev/null | sort -V | tail -1
}
AAPT="$(find_tool aapt)"
APKSIGNER="$(find_tool apksigner)"

actual_id=""
actual_version_name=""
actual_version_code=""
if [[ -z "$AAPT" || ! -x "$AAPT" ]]; then
  report_failure 'Android aapt was not found'
else
  if badging="$($AAPT dump badging "$APK")"; then
    package_line="$(printf '%s\n' "$badging" | grep '^package:' || true)"
    actual_id="$(printf '%s\n' "$package_line" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")"
    actual_version_name="$(printf '%s\n' "$package_line" | sed -n "s/.* versionName='\([^']*\)'.*/\1/p")"
    actual_version_code="$(printf '%s\n' "$package_line" | sed -n "s/.* versionCode='\([^']*\)'.*/\1/p")"
    [[ "$actual_id" == "$APPLICATION_ID" ]] || report_failure "APK application ID mismatch: $actual_id"
    [[ "$actual_version_name" == "$VERSION_NAME" ]] || report_failure "APK version name mismatch: $actual_version_name"
    [[ "$actual_version_code" == "$VERSION_CODE" ]] || report_failure "APK version code mismatch: $actual_version_code"
  else
    report_failure 'Could not read APK metadata with aapt'
  fi
fi

if [[ -z "$APKSIGNER" || ! -x "$APKSIGNER" ]]; then
  report_failure 'Android apksigner was not found'
else
  if "$APKSIGNER" verify --verbose "$APK" >/dev/null; then
    echo 'APK cryptographic signature verification passed.'
  else
    report_failure 'APK cryptographic signature verification failed'
  fi
  if [[ -n "$expected_cert" ]]; then
    apk_cert_raw="$("$APKSIGNER" verify --print-certs "$APK" 2>/dev/null \
      | sed -n 's/^.*certificate SHA-256 digest: *//p' | head -1 || true)"
    apk_cert="$(printf '%s' "$apk_cert_raw" | normalize_fingerprint)"
    echo "Expected certificate SHA-256: $expected_cert"
    echo "APK certificate SHA-256:      $apk_cert"
    if [[ -z "$apk_cert" ]]; then
      report_failure 'Could not read the APK signing certificate'
    elif [[ "$apk_cert" != "$expected_cert" ]]; then
      report_failure "APK certificate fingerprint mismatch (expected $expected_cert, got $apk_cert)"
    else
      echo 'APK certificate fingerprint matched.'
    fi
  fi
fi

aab_cert=""
if [[ -n "$AAB" ]]; then
  aab_failed=0
  if [[ ! -s "$BUNDLETOOL" ]]; then
    report_failure 'AAB verification requires a non-empty bundletool JAR'
    aab_failed=1
  fi
  # Android release keys are self-signed, so `-strict` would reject every
  # legitimate bundle for an untrusted signer warning. The exit status still
  # fails on any integrity or signature error.
  if ! jarsigner -verify "$AAB" >/dev/null 2>&1; then
    report_failure 'AAB cryptographic signature verification failed'
    aab_failed=1
  else
    echo 'AAB cryptographic signature verification passed.'
  fi

  if [[ "$aab_failed" == "0" ]]; then
    manifest_file="$(mktemp)"
    trap 'rm -f "$manifest_file"' EXIT
    if java -jar "$BUNDLETOOL" dump manifest --bundle "$AAB" >"$manifest_file"; then
      if python3 - "$manifest_file" "$APPLICATION_ID" "$VERSION_NAME" "$VERSION_CODE" <<'PY'
import sys
import xml.etree.ElementTree as ET

manifest, expected_id, expected_name, expected_code = sys.argv[1:]
root = ET.parse(manifest).getroot()
android_ns = "{http://schemas.android.com/apk/res/android}"
actual_id = root.attrib.get("package", "")
actual_name = root.attrib.get(android_ns + "versionName", "")
actual_code = root.attrib.get(android_ns + "versionCode", "")
if (actual_id, actual_name, actual_code) != (expected_id, expected_name, expected_code):
    raise SystemExit(
        "AAB metadata mismatch: "
        f"package={actual_id!r}, versionName={actual_name!r}, versionCode={actual_code!r}"
    )
PY
      then
        echo 'AAB package/version metadata verification passed.'
      else
        report_failure 'AAB package/version metadata verification failed'
      fi
    else
      report_failure 'Could not read AAB manifest with bundletool'
    fi
  fi

  # Always read the AAB signer certificate, even when another AAB check failed.
  aab_cert_raw="$(keytool -printcert -jarfile "$AAB" 2>/dev/null \
    | sed -n 's/^[[:space:]]*SHA256: *//p' | head -1 || true)"
  aab_cert="$(printf '%s' "$aab_cert_raw" | normalize_fingerprint)"
  echo "AAB certificate SHA-256:      $aab_cert"
  if [[ -z "$aab_cert" ]]; then
    report_failure 'Could not read the AAB signing certificate'
  elif [[ -n "$expected_cert" && "$aab_cert" != "$expected_cert" ]]; then
    report_failure "AAB certificate fingerprint mismatch (expected $expected_cert, got $aab_cert)"
  else
    echo 'AAB certificate fingerprint matched.'
  fi
fi

if (( verification_failed != 0 )); then
  exit 1
fi

echo "Verified Android APK: package=$actual_id versionName=$actual_version_name versionCode=$actual_version_code"
if [[ -n "$AAB" ]]; then
  echo 'Verified signed AAB package/version metadata and matching certificate.'
fi
