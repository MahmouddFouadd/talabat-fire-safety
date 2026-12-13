#!/usr/bin/env bash
set -Eeuo pipefail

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
trap 'rm -rf "$TMP"' EXIT

if [[ "${BUILD_RELEASE_ARTIFACTS:-0}" == "1" ]]; then
  chmod +x android/gradlew
  timeout 900s env \
    VERSION_NAME="$VERSION_NAME" VERSION_CODE="$VERSION_CODE" \
    ANDROID_KEYSTORE_PATH="$KEYSTORE" ANDROID_KEYSTORE_PASSWORD="$STORE_PASSWORD" \
    ANDROID_KEY_ALIAS="$KEY_ALIAS" ANDROID_KEY_PASSWORD="${KEY_PASSWORD:?KEY_PASSWORD is required}" \
    android/gradlew --project-dir android --no-daemon --stacktrace assembleRelease bundleRelease
fi

for required in "$APK" "$AAB" "$BUNDLETOOL" "$KEYSTORE"; do
  [[ -s "$required" ]] || { echo "::error::Required integration input is missing or empty: $required"; exit 1; }
done
echo "$BUNDLETOOL_SHA256  $BUNDLETOOL" | sha256sum --check --strict
command -v apksigner >/dev/null 2>&1 || { echo '::error::apksigner is required'; exit 1; }
command -v jarsigner >/dev/null 2>&1 || { echo '::error::jarsigner is required'; exit 1; }
command -v keytool >/dev/null 2>&1 || { echo '::error::keytool is required'; exit 1; }
command -v openssl >/dev/null 2>&1 || { echo '::error::openssl is required'; exit 1; }
command -v java >/dev/null 2>&1 || { echo '::error::java is required'; exit 1; }

CERT_SHA256="$(keytool -exportcert -rfc -keystore "$KEYSTORE" -storepass "$STORE_PASSWORD" -alias "$KEY_ALIAS" | openssl x509 -outform DER | sha256sum | awk '{print $1}')"
[[ "$CERT_SHA256" =~ ^[[:xdigit:]]{64}$ ]] || { echo '::error::Could not export expected certificate fingerprint'; exit 1; }
export CERT_SHA256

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
import sys, zipfile
source, destination = sys.argv[1:]
with zipfile.ZipFile(source, 'r') as source_zip, zipfile.ZipFile(destination, 'w') as destination_zip:
    changed = False
    for info in source_zip.infolist():
        data = source_zip.read(info.filename)
        name = info.filename.lower()
        if not changed and not name.startswith('meta-inf/') and 'manifest' not in name and len(data) > 0:
            data = data[:-1] + bytes([data[-1] ^ 1])
            changed = True
        destination_zip.writestr(info, data)
if not changed:
    raise SystemExit('no non-manifest signed archive entry was available to tamper')
PY
}

assert_tampered_apk_rejected() {
  local tampered="$TMP/tampered.apk" output
  make_tampered_archive "$APK" "$tampered"
  if output="$(apksigner verify --verbose "$tampered" 2>&1)"; then
    echo "$output"
    echo '::error::Tampered APK was accepted by apksigner'
    exit 1
  fi
  printf '%s\n' "$output" | tee "$TMP/tampered-apk-apksigner.log"
  grep -Eiq 'error|does not verify|signature|signer' "$TMP/tampered-apk-apksigner.log"
  if verify "$tampered" "$AAB" > "$TMP/tampered-apk-verifier.log" 2>&1; then
    echo '::error::Verifier accepted tampered APK'
    exit 1
  fi
  grep -q 'APK cryptographic signature verification failed' "$TMP/tampered-apk-verifier.log"
  grep -q 'AAB cryptographic signature verification passed.' "$TMP/tampered-apk-verifier.log"
}

assert_tampered_aab_rejected() {
  local tampered="$TMP/tampered.aab" output
  make_tampered_archive "$AAB" "$tampered"
  if output="$(jarsigner -verify -strict "$tampered" 2>&1)"; then
    echo "$output"
    echo '::error::Tampered AAB was accepted by jarsigner'
    exit 1
  fi
  printf '%s\n' "$output" | tee "$TMP/tampered-aab-jarsigner.log"
  grep -Eiq 'invalid|does not verify|unsigned|signature' "$TMP/tampered-aab-jarsigner.log"
  if verify "$APK" "$tampered" > "$TMP/tampered-aab-verifier.log" 2>&1; then
    echo '::error::Verifier accepted tampered AAB'
    exit 1
  fi
  grep -q 'APK cryptographic signature verification passed.' "$TMP/tampered-aab-verifier.log"
  grep -q 'AAB cryptographic signature verification failed' "$TMP/tampered-aab-verifier.log"
}

assert_metadata_rejected() {
  echo 'Case: incorrect package/version metadata'
  if "$VERIFIER" --apk "$APK" --aab "$AAB" --application-id "${APPLICATION_ID}.wrong" \
      --version-name "${VERSION_NAME}.wrong" --version-code "$((VERSION_CODE + 1))" \
      --bundletool "$BUNDLETOOL" --expected-cert-sha256 "$CERT_SHA256" > "$TMP/metadata.log" 2>&1; then
    echo '::error::Incorrect metadata was accepted'
    exit 1
  fi
  grep -Eiq 'application ID mismatch|version name mismatch|version code mismatch|package/version metadata verification failed' "$TMP/metadata.log"
  grep -q 'APK cryptographic signature verification passed.' "$TMP/metadata.log"
  grep -q 'AAB cryptographic signature verification passed.' "$TMP/metadata.log"
}

assert_certificate_rejected() {
  echo 'Case: incorrect expected certificate fingerprint'
  if EXPECTED_BAD_CERT="$(printf '%064d' 0)"; then
    if "$VERIFIER" --apk "$APK" --aab "$AAB" --application-id "$APPLICATION_ID" \
      --version-name "$VERSION_NAME" --version-code "$VERSION_CODE" --bundletool "$BUNDLETOOL" \
      --expected-cert-sha256 "$EXPECTED_BAD_CERT" > "$TMP/cert.log" 2>&1; then
      echo '::error::Incorrect expected certificate was accepted'
      exit 1
    fi
  fi
  grep -q 'APK certificate fingerprint mismatch' "$TMP/cert.log"
  grep -q 'AAB certificate fingerprint mismatch' "$TMP/cert.log"
  grep -q 'APK cryptographic signature verification passed.' "$TMP/cert.log"
  grep -q 'AAB cryptographic signature verification passed.' "$TMP/cert.log"
}

assert_valid_pair
assert_tampered_apk_rejected
echo 'Case: valid APK + tampered AAB'
assert_tampered_aab_rejected
assert_metadata_rejected
assert_certificate_rejected
echo 'Real signed-artifact integration tests passed'
