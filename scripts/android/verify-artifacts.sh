#!/usr/bin/env bash
set -euo pipefail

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
    --expected-cert-sha256) EXPECTED_CERT="${2//:/}"; shift 2 ;;
    --bundletool) BUNDLETOOL="$2"; shift 2 ;;
    *) usage ;;
  esac
done
[[ -n "$APK" && -n "$APPLICATION_ID" && -n "$VERSION_NAME" && -n "$VERSION_CODE" ]] || usage
[[ "$VERSION_CODE" =~ ^[0-9]+$ ]] || { echo "::error::Android versionCode must be a positive integer"; exit 1; }
(( VERSION_CODE > 0 && VERSION_CODE <= 2100000000 )) || { echo "::error::Android versionCode must be between 1 and 2100000000"; exit 1; }

for artifact in "$APK" ${AAB:+"$AAB"}; do
  [[ -s "$artifact" ]] || { echo "::error::Missing or empty artifact: $artifact"; exit 1; }
done

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
find_tool() {
  local name="$1"
  if command -v "$name" >/dev/null 2>&1; then command -v "$name"; return; fi
  find "$SDK_ROOT/build-tools" -type f -name "$name" -perm -111 2>/dev/null | sort -V | tail -1
}
AAPT="$(find_tool aapt)"
APKSIGNER="$(find_tool apksigner)"
[[ -n "$AAPT" && -x "$AAPT" ]] || { echo "::error::Android aapt was not found"; exit 1; }

badging="$($AAPT dump badging "$APK")"
package_line="$(printf '%s\n' "$badging" | grep '^package:')"
actual_id="$(printf '%s\n' "$package_line" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")"
actual_version_name="$(printf '%s\n' "$package_line" | sed -n "s/.* versionName='\([^']*\)'.*/\1/p")"
actual_version_code="$(printf '%s\n' "$package_line" | sed -n "s/.* versionCode='\([^']*\)'.*/\1/p")"
[[ "$actual_id" == "$APPLICATION_ID" ]] || { echo "::error::Application ID mismatch: $actual_id"; exit 1; }
[[ "$actual_version_name" == "$VERSION_NAME" ]] || { echo "::error::Version name mismatch: $actual_version_name"; exit 1; }
[[ "$actual_version_code" == "$VERSION_CODE" ]] || { echo "::error::Version code mismatch: $actual_version_code"; exit 1; }

[[ -n "$APKSIGNER" && -x "$APKSIGNER" ]] || { echo "::error::Android apksigner was not found"; exit 1; }
"$APKSIGNER" verify --verbose "$APK" >/dev/null
if [[ -n "$EXPECTED_CERT" ]]; then
  apk_cert="$($APKSIGNER verify --print-certs "$APK" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | tr -d ':[:space:]')"
  [[ "${apk_cert^^}" == "${EXPECTED_CERT^^}" ]] || { echo "::error::APK certificate fingerprint mismatch"; exit 1; }
fi

if [[ -n "$AAB" ]]; then
  [[ -s "$BUNDLETOOL" ]] || { echo "::error::AAB verification requires a non-empty bundletool JAR"; exit 1; }
  jarsigner -verify -strict "$AAB" >/dev/null
  manifest_file="$(mktemp)"
  trap 'rm -f "$manifest_file"' EXIT
  java -jar "$BUNDLETOOL" dump manifest --bundle "$AAB" > "$manifest_file"
  python3 - "$manifest_file" "$APPLICATION_ID" "$VERSION_NAME" "$VERSION_CODE" <<'PY'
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
  aab_cert="$(keytool -printcert -jarfile "$AAB" 2>/dev/null | sed -n 's/^ *SHA256: *//p' | tr -d ':[:space:]' | head -1)"
  [[ -n "$aab_cert" ]] || { echo "::error::Could not read the AAB signing certificate"; exit 1; }
  if [[ -n "$EXPECTED_CERT" ]]; then
    [[ "${aab_cert^^}" == "${EXPECTED_CERT^^}" ]] || { echo "::error::AAB certificate fingerprint mismatch"; exit 1; }
  fi
fi

echo "Verified Android artifacts: APK package=$actual_id versionName=$actual_version_name versionCode=$actual_version_code"
if [[ -n "$AAB" ]]; then
  echo "Verified signed AAB package/version metadata and matching certificate"
fi
