#!/usr/bin/env bash
# Fixture tests for verify-artifacts.sh. No Android SDK is required.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERIFY="$SCRIPT_DIR/verify-artifacts.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

CERT_OK="$(printf 'A%.0s' {1..64})"
CERT_ALT="$(printf 'B%.0s' {1..64})"
CERT_ZERO="$(printf '0%.0s' {1..64})"

cat >"$TMP/bin/aapt" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${FAIL_AAPT:-0}" == "1" ]]; then
  echo 'ERROR: not a valid APK' >&2
  exit 1
fi
cat <<BADGING
package: name='${AAPT_PACKAGE:-com.talabatmart.firesafety}' versionCode='${AAPT_VERSION_CODE:-1001002003}' versionName='${AAPT_VERSION_NAME:-v1.2.3}' platformBuildVersionName='16' platformBuildVersionCode='36'
BADGING
EOF
cat >"$TMP/bin/apksigner" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *"--print-certs"* ]]; then
  echo "Signer #1 certificate SHA-256 digest: ${APK_CERT:?}"
  exit 0
fi
exit "${APKSIGNER_VERIFY_RC:-0}"
EOF
cat >"$TMP/bin/jarsigner" <<'EOF'
#!/usr/bin/env bash
exit "${JARSIGNER_RC:-0}"
EOF
cat >"$TMP/bin/keytool" <<'EOF'
#!/usr/bin/env bash
# Real keytool indents this line with a tab; keep that in the fixture.
printf '\t SHA256: %s\n' "${AAB_CERT:?}"
EOF
cat >"$TMP/bin/java" <<'EOF'
#!/usr/bin/env bash
cat "${BUNDLE_MANIFEST:?}"
EOF
chmod +x "$TMP/bin"/*

printf 'apk' >"$TMP/app.apk"
printf 'aab' >"$TMP/app.aab"
printf 'bundletool' >"$TMP/bundletool.jar"

write_manifest() {
  local package="${1:-com.talabatmart.firesafety}"
  local version_name="${2:-v1.2.3}"
  local version_code="${3:-1001002003}"
  cat >"$TMP/manifest.xml" <<EOF
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="$package"
    android:versionCode="$version_code"
    android:versionName="$version_name" />
EOF
}

# Run the verifier with the fixture tools; print combined output and return its
# exit code without leaking it through `set -e`.
run_verify() {
  set +e
  env PATH="$TMP/bin:$PATH" BUNDLE_MANIFEST="$TMP/manifest.xml" \
    APK_CERT="${APK_CERT:-$CERT_OK}" AAB_CERT="${AAB_CERT:-$CERT_OK}" \
    APKSIGNER_VERIFY_RC="${APKSIGNER_VERIFY_RC:-0}" JARSIGNER_RC="${JARSIGNER_RC:-0}" \
    FAIL_AAPT="${FAIL_AAPT:-0}" \
    "$VERIFY" --apk "$TMP/app.apk" --aab "$TMP/app.aab" \
    --bundletool "$TMP/bundletool.jar" \
    --application-id "${CASE_APP_ID:-com.talabatmart.firesafety}" \
    --version-name "${CASE_VERSION_NAME:-v1.2.3}" \
    --version-code "${CASE_VERSION_CODE:-1001002003}" \
    --expected-cert-sha256 "${CASE_CERT:-$CERT_OK}" 2>&1
  local rc=$?
  set -e
  return "$rc"
}

expect_success() {
  local name="$1" output
  if ! output="$(run_verify)"; then
    printf '%s\n' "$output"
    echo "Expected success for $name" >&2
    exit 1
  fi
  printf '%s\n' "$output" | grep -q 'APK certificate fingerprint matched.'
  printf '%s\n' "$output" | grep -q 'AAB certificate fingerprint matched.'
}

expect_failure() {
  local name="$1" pattern="$2" output
  if output="$(run_verify)"; then
    echo "Expected failure for $name" >&2
    exit 1
  fi
  printf '%s\n' "$output" | grep -q "$pattern" || {
    printf '%s\n' "$output"
    echo "Missing diagnostic '$pattern' for $name" >&2
    exit 1
  }
  printf '%s\n' "$output"
}

# 1. Valid signed APK and AAB.
write_manifest
expect_success valid-pair

# 2. APK and AAB are verified independently: an APK fingerprint mismatch must
#    not hide the AAB result.
write_manifest
output="$(APK_CERT="$CERT_ALT" run_verify 2>&1 || true)"
printf '%s\n' "$output" | grep -q 'APK certificate fingerprint mismatch'
printf '%s\n' "$output" | grep -q 'AAB certificate fingerprint matched.'

# 3. A failing APK signature must still allow AAB diagnostics.
output="$(APKSIGNER_VERIFY_RC=1 run_verify 2>&1 || true)"
printf '%s\n' "$output" | grep -q 'APK cryptographic signature verification failed'
printf '%s\n' "$output" | grep -q 'AAB cryptographic signature verification passed.'
printf '%s\n' "$output" | grep -q 'AAB certificate fingerprint matched.'

# 4. A failing AAB signature must still allow APK diagnostics.
output="$(JARSIGNER_RC=1 run_verify 2>&1 || true)"
printf '%s\n' "$output" | grep -q 'APK cryptographic signature verification passed.'
printf '%s\n' "$output" | grep -q 'AAB cryptographic signature verification failed'

# 5. Wrong package is rejected for the APK.
write_manifest
CASE_APP_ID="com.talabatmart.firesafety.wrong" expect_failure wrong-package 'APK application ID mismatch'

# 6. Wrong version name is rejected.
CASE_VERSION_NAME='v9.9.9' expect_failure wrong-version-name 'APK version name mismatch'

# 7. Wrong version code is rejected.
CASE_VERSION_CODE='1001002004' expect_failure wrong-version-code 'APK version code mismatch'

# 8. Wrong certificate is rejected for both artifacts.
write_manifest
output="$(CASE_CERT="$CERT_ZERO" AAB_CERT="$CERT_OK" run_verify 2>&1 || true)"
printf '%s\n' "$output" | grep -q 'APK certificate fingerprint mismatch'
printf '%s\n' "$output" | grep -q 'AAB certificate fingerprint mismatch'

# 9. AAB metadata mismatch is rejected.
write_manifest com.talabatmart.firesafety v1.2.3 1001002004
expect_failure aab-metadata 'AAB package/version metadata verification failed'

# 10. Corrupted container (both tools fail) is rejected for the intended reason.
printf 'not-a-zip' >"$TMP/app.apk"
printf 'not-a-zip' >"$TMP/app.aab"
write_manifest
output="$(FAIL_AAPT=1 APKSIGNER_VERIFY_RC=1 JARSIGNER_RC=1 run_verify 2>&1 || true)"
printf '%s\n' "$output" | grep -q 'Could not read APK metadata with aapt'
printf '%s\n' "$output" | grep -q 'APK cryptographic signature verification failed'
printf '%s\n' "$output" | grep -q 'AAB cryptographic signature verification failed'
printf 'apk' >"$TMP/app.apk"
printf 'aab' >"$TMP/app.aab"

# 11. Oversized version code and malformed expected fingerprint are rejected.
if PATH="$TMP/bin:$PATH" BUNDLE_MANIFEST="$TMP/manifest.xml" "$VERIFY" \
    --apk "$TMP/app.apk" --application-id com.talabatmart.firesafety \
    --version-name v1.2.3 --version-code 2100000001 >/dev/null 2>&1; then
  echo 'Expected oversized versionCode to fail' >&2
  exit 1
fi
if PATH="$TMP/bin:$PATH" BUNDLE_MANIFEST="$TMP/manifest.xml" "$VERIFY" \
    --apk "$TMP/app.apk" --application-id com.talabatmart.firesafety \
    --version-name v1.2.3 --version-code 1001002003 \
    --expected-cert-sha256 not-a-fingerprint >/dev/null 2>&1; then
  echo 'Expected malformed certificate fingerprint to fail' >&2
  exit 1
fi

# 12. Missing APK is rejected.
if PATH="$TMP/bin:$PATH" BUNDLE_MANIFEST="$TMP/manifest.xml" "$VERIFY" \
    --apk "$TMP/missing.apk" --application-id com.talabatmart.firesafety \
    --version-name v1.2.3 --version-code 1001002003 >/dev/null 2>&1; then
  echo 'Expected missing APK to fail' >&2
  exit 1
fi

echo 'Artifact verifier tests passed'
