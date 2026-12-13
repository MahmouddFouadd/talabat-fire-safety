#!/usr/bin/env bash
# Integration tests against real, signed Android artifacts built in CI with a
# throw-away test keystore. Proves that valid artifacts are accepted and that
# wrong metadata, wrong certificates, tampered archives and corrupted
# containers are rejected for the intended reason.
set -Eeuo pipefail
export LC_ALL=C

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERIFIER="$SCRIPT_DIR/verify-artifacts.sh"
APK="${APK_PATH:-android/app/build/outputs/apk/release/app-release.apk}"
AAB="${AAB_PATH:-android/app/build/outputs/bundle/release/app-release.aab}"
BUNDLETOOL="${BUNDLETOOL_PATH:?BUNDLETOOL_PATH is required}"
BUNDLETOOL_SHA256="${BUNDLETOOL_SHA256:?BUNDLETOOL_SHA256 is required}"
KEYSTORE="${KEYSTORE_PATH:?KEYSTORE_PATH is required}"
STORE_PASSWORD="${KEYSTORE_PASSWORD:?KEYSTORE_PASSWORD is required}"
KEY_ALIAS="${KEY_ALIAS:?KEY_ALIAS is required}"
APPLICATION_ID="${APPLICATION_ID:?APPLICATION_ID is required}"
VERSION_NAME="${VERSION_NAME:?VERSION_NAME is required}"
VERSION_CODE="${VERSION_CODE:?VERSION_CODE is required}"

TMP="$(mktemp -d)"
CERT_DER_FILE=""
cleanup() {
  rm -rf "$TMP"
  [[ -n "$CERT_DER_FILE" ]] && rm -f "$CERT_DER_FILE"
  return 0
}
trap cleanup EXIT

fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

if [[ "${BUILD_RELEASE_ARTIFACTS:-0}" == "1" ]]; then
  chmod +x android/gradlew
  timeout 900s env \
    VERSION_NAME="$VERSION_NAME" VERSION_CODE="$VERSION_CODE" \
    ANDROID_KEYSTORE_PATH="$KEYSTORE" ANDROID_KEYSTORE_PASSWORD="$STORE_PASSWORD" \
    ANDROID_KEY_ALIAS="$KEY_ALIAS" ANDROID_KEY_PASSWORD="${KEY_PASSWORD:?KEY_PASSWORD is required}" \
    android/gradlew --project-dir android --no-daemon --stacktrace assembleRelease bundleRelease
fi

for required in "$APK" "$AAB" "$BUNDLETOOL" "$KEYSTORE"; do
  [[ -s "$required" ]] || fail "Required integration input is missing or empty: $required"
done
echo "$BUNDLETOOL_SHA256  $BUNDLETOOL" | sha256sum --check --strict

# Resolve Android build-tools binaries: on hosted runners apksigner/aapt are
# not on PATH, they live under $ANDROID_HOME/build-tools/<version>/.
resolve_tool() {
  local name="$1"
  if command -v "$name" >/dev/null 2>&1; then command -v "$name"; return; fi
  local root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  [[ -n "$root" && -d "$root/build-tools" ]] || return 0
  find "$root/build-tools" -type f -name "$name" -perm -111 2>/dev/null | sort -V | tail -1
}

APKSIGNER="$(resolve_tool apksigner)"
AAPT="$(resolve_tool aapt)"
JARSIGNER="$(command -v jarsigner || true)"
KEYTOOL="$(command -v keytool || true)"
for tool in APKSIGNER AAPT JARSIGNER KEYTOOL; do
  [[ -n "${!tool}" && -x "${!tool}" ]] || fail "$tool is required (install Android build-tools and a JDK)"
done
command -v java >/dev/null 2>&1 || fail 'java is required'
command -v openssl >/dev/null 2>&1 || fail 'openssl is required'
command -v sha256sum >/dev/null 2>&1 || fail 'sha256sum is required'
TOOL_PATH="$(dirname "$APKSIGNER"):$(dirname "$AAPT")"
export PATH="$TOOL_PATH:$PATH"

# Export the expected certificate from the exact keystore and alias that Gradle
# used, then hash the DER certificate independently of any keytool text output.
CERT_DER_FILE="$(mktemp)"
"$KEYTOOL" -exportcert -keystore "$KEYSTORE" -storepass "$STORE_PASSWORD" \
  -alias "$KEY_ALIAS" -file "$CERT_DER_FILE" >/dev/null 2>&1 \
  || fail "Could not export certificate for alias $KEY_ALIAS from $KEYSTORE"
CERT_SHA256="$(sha256sum "$CERT_DER_FILE" | awk '{print $1}' | tr '[:lower:]' '[:upper:]')"
[[ "$CERT_SHA256" =~ ^[0-9A-F]{64}$ ]] || fail 'Could not compute the expected certificate fingerprint'
echo "Signing keystore:             $KEYSTORE"
echo "Signing alias used by Gradle: $KEY_ALIAS"
echo "Expected certificate SHA-256: $CERT_SHA256"

normalize_cert() { tr -d '[:space:]:' | tr '[:lower:]' '[:upper:]'; }
APK_SIGNER_SHA256="$("$APKSIGNER" verify --print-certs "$APK" 2>/dev/null \
  | sed -n 's/^.*certificate SHA-256 digest: *//p' | head -1 | normalize_cert)"
AAB_SIGNER_SHA256="$("$KEYTOOL" -printcert -jarfile "$AAB" 2>/dev/null \
  | sed -n 's/^[[:space:]]*SHA256: *//p' | head -1 | normalize_cert)"
echo "APK signer certificate SHA-256: $APK_SIGNER_SHA256"
echo "AAB signer certificate SHA-256: $AAB_SIGNER_SHA256"
[[ "$APK_SIGNER_SHA256" == "$CERT_SHA256" ]] || fail 'APK was not signed with the expected certificate'
[[ "$AAB_SIGNER_SHA256" == "$CERT_SHA256" ]] || fail 'AAB was not signed with the expected certificate'

verify() {
  "$VERIFIER" \
    --apk "$1" --aab "$2" \
    --application-id "$APPLICATION_ID" \
    --version-name "$VERSION_NAME" \
    --version-code "$VERSION_CODE" \
    --bundletool "$BUNDLETOOL" \
    --expected-cert-sha256 "$CERT_SHA256"
}

assert_valid_pair() {
  echo 'Case: valid APK + valid AAB'
  verify "$APK" "$AAB" | tee "$TMP/valid.log"
  grep -q 'APK cryptographic signature verification passed.' "$TMP/valid.log"
  grep -q 'AAB cryptographic signature verification passed.' "$TMP/valid.log"
  grep -q 'APK certificate fingerprint matched.' "$TMP/valid.log"
  grep -q 'AAB certificate fingerprint matched.' "$TMP/valid.log"
}

make_tampered_archive() {
  local source="$1" destination="$2"
  python3 - "$source" "$destination" <<'PY'
import sys
import zipfile

source, destination = sys.argv[1:]
with zipfile.ZipFile(source, "r") as source_zip, zipfile.ZipFile(destination, "w") as destination_zip:
    changed = False
    for info in source_zip.infolist():
        data = source_zip.read(info.filename)
        name = info.filename.lower()
        # Keep META-INF and manifests intact so the failure comes from the
        # integrity check, not from unrelated metadata damage.
        if not changed and not name.startswith("meta-inf/") and "manifest" not in name and data:
            data = data[:-1] + bytes([data[-1] ^ 1])
            changed = True
        destination_zip.writestr(info, data)
if not changed:
    raise SystemExit("no signed archive entry was available to tamper")
PY
}

assert_tampered_apk_rejected() {
  echo 'Case: valid AAB + tampered APK'
  local tampered="$TMP/tampered.apk" output
  make_tampered_archive "$APK" "$tampered"
  if output="$("$APKSIGNER" verify --verbose "$tampered" 2>&1)"; then
    echo "$output"
    fail 'Tampered APK was accepted by apksigner'
  fi
  printf '%s\n' "$output" | tee "$TMP/tampered-apk-apksigner.log"
  grep -Eiq 'error|does not verify|signature|signer' "$TMP/tampered-apk-apksigner.log" \
    || fail 'apksigner rejected the tampered APK for an unexpected reason'
  if verify "$tampered" "$AAB" >"$TMP/tampered-apk-verifier.log" 2>&1; then
    fail 'Verifier accepted tampered APK'
  fi
  grep -q 'APK cryptographic signature verification failed' "$TMP/tampered-apk-verifier.log" \
    || fail 'Tampered APK did not fail signature verification'
  if grep -Eq 'application ID mismatch|version name mismatch|version code mismatch|Could not read APK metadata' \
      "$TMP/tampered-apk-verifier.log"; then
    fail 'Tampered APK failed for an unrelated metadata reason'
  fi
  grep -q 'AAB cryptographic signature verification passed.' "$TMP/tampered-apk-verifier.log" \
    || fail 'AAB verification did not run after an APK failure'
}

assert_tampered_aab_rejected() {
  echo 'Case: valid APK + tampered AAB'
  local tampered="$TMP/tampered.aab" output
  make_tampered_archive "$AAB" "$tampered"
  if output="$("$JARSIGNER" -verify "$tampered" 2>&1)"; then
    echo "$output"
    fail 'Tampered AAB was accepted by jarsigner'
  fi
  printf '%s\n' "$output" | tee "$TMP/tampered-aab-jarsigner.log"
  grep -Eiq 'invalid|does not verify|unsigned|signature|SecurityException|Parsing failed' \
    "$TMP/tampered-aab-jarsigner.log" \
    || fail 'jarsigner rejected the tampered AAB for an unexpected reason'
  if verify "$APK" "$tampered" >"$TMP/tampered-aab-verifier.log" 2>&1; then
    fail 'Verifier accepted tampered AAB'
  fi
  grep -q 'AAB cryptographic signature verification failed' "$TMP/tampered-aab-verifier.log" \
    || fail 'Tampered AAB did not fail signature verification'
  if grep -q 'AAB package/version metadata verification failed' "$TMP/tampered-aab-verifier.log"; then
    fail 'Tampered AAB failed for an unrelated metadata reason'
  fi
  grep -q 'APK cryptographic signature verification passed.' "$TMP/tampered-aab-verifier.log" \
    || fail 'APK verification did not run after an AAB failure'
}

assert_corrupted_apk_rejected() {
  echo 'Case: corrupted APK container'
  local corrupted="$TMP/corrupted.apk"
  head -c 1024 "$APK" >"$corrupted"
  if verify "$corrupted" "$AAB" >"$TMP/corrupted-apk.log" 2>&1; then
    fail 'Verifier accepted a corrupted APK container'
  fi
  grep -Eq 'Could not read APK metadata with aapt|APK cryptographic signature verification failed' \
    "$TMP/corrupted-apk.log" || fail 'Corrupted APK was not rejected as an invalid container'
  grep -q 'AAB cryptographic signature verification passed.' "$TMP/corrupted-apk.log" \
    || fail 'AAB verification did not run after a corrupted APK'
}

assert_corrupted_aab_rejected() {
  echo 'Case: corrupted AAB container'
  local corrupted="$TMP/corrupted.aab"
  head -c 1024 "$AAB" >"$corrupted"
  if verify "$APK" "$corrupted" >"$TMP/corrupted-aab.log" 2>&1; then
    fail 'Verifier accepted a corrupted AAB container'
  fi
  grep -Eq 'AAB cryptographic signature verification failed|Could not read the AAB signing certificate' \
    "$TMP/corrupted-aab.log" || fail 'Corrupted AAB was not rejected as an invalid container'
  grep -q 'APK cryptographic signature verification passed.' "$TMP/corrupted-aab.log" \
    || fail 'APK verification did not run after a corrupted AAB'
}

assert_metadata_rejected() {
  echo 'Case: incorrect package metadata'
  if "$VERIFIER" --apk "$APK" --aab "$AAB" --application-id "${APPLICATION_ID}.wrong" \
      --version-name "$VERSION_NAME" --version-code "$VERSION_CODE" \
      --bundletool "$BUNDLETOOL" --expected-cert-sha256 "$CERT_SHA256" >"$TMP/package.log" 2>&1; then
    fail 'Incorrect package was accepted'
  fi
  grep -q 'APK application ID mismatch' "$TMP/package.log" || fail 'Wrong package did not fail on the package ID'

  echo 'Case: incorrect version metadata'
  if "$VERIFIER" --apk "$APK" --aab "$AAB" --application-id "$APPLICATION_ID" \
      --version-name "${VERSION_NAME}.wrong" --version-code "$((VERSION_CODE + 1))" \
      --bundletool "$BUNDLETOOL" --expected-cert-sha256 "$CERT_SHA256" >"$TMP/version.log" 2>&1; then
    fail 'Incorrect version was accepted'
  fi
  grep -q 'APK version name mismatch' "$TMP/version.log" || fail 'Wrong version name was not detected'
  grep -q 'APK version code mismatch' "$TMP/version.log" || fail 'Wrong version code was not detected'
  grep -q 'APK cryptographic signature verification passed.' "$TMP/version.log" \
    || fail 'Signature verification did not run for the wrong-version case'
}

assert_certificate_rejected() {
  echo 'Case: incorrect expected certificate fingerprint'
  local bad_cert
  bad_cert="$(printf '%064d' 0)"
  if "$VERIFIER" --apk "$APK" --aab "$AAB" --application-id "$APPLICATION_ID" \
      --version-name "$VERSION_NAME" --version-code "$VERSION_CODE" --bundletool "$BUNDLETOOL" \
      --expected-cert-sha256 "$bad_cert" >"$TMP/cert.log" 2>&1; then
    fail 'Incorrect expected certificate was accepted'
  fi
  grep -q 'APK certificate fingerprint mismatch' "$TMP/cert.log" || fail 'Wrong certificate did not fail the APK check'
  grep -q 'AAB certificate fingerprint mismatch' "$TMP/cert.log" || fail 'Wrong certificate did not fail the AAB check'
  grep -q 'APK cryptographic signature verification passed.' "$TMP/cert.log" || fail 'APK signature was not verified'
  grep -q 'AAB cryptographic signature verification passed.' "$TMP/cert.log" || fail 'AAB signature was not verified'
}

assert_valid_pair
assert_tampered_apk_rejected
assert_tampered_aab_rejected
assert_corrupted_apk_rejected
assert_corrupted_aab_rejected
assert_metadata_rejected
assert_certificate_rejected
echo 'Real signed-artifact integration tests passed'
