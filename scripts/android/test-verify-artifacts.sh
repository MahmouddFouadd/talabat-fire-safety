#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERIFY="$SCRIPT_DIR/verify-artifacts.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

cat > "$TMP/bin/aapt" <<'EOF'
#!/usr/bin/env bash
cat <<'BADGING'
package: name='com.talabatmart.firesafety' versionCode='1001002003' versionName='v1.2.3' platformBuildVersionName='16' platformBuildVersionCode='36'
BADGING
EOF
cat > "$TMP/bin/apksigner" <<'EOF'
#!/usr/bin/env bash
if [[ "$*" == *"--print-certs"* ]]; then
  echo "Signer #1 certificate SHA-256 digest: ${APK_CERT:-AA:BB:CC}"
fi
EOF
cat > "$TMP/bin/jarsigner" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat > "$TMP/bin/keytool" <<'EOF'
#!/usr/bin/env bash
echo "SHA256: ${AAB_CERT:-AA:BB:CC}"
EOF
cat > "$TMP/bin/java" <<'EOF'
#!/usr/bin/env bash
cat "$BUNDLE_MANIFEST"
EOF
chmod +x "$TMP/bin"/*

printf 'apk' > "$TMP/app.apk"
printf 'aab' > "$TMP/app.aab"
printf 'bundletool' > "$TMP/bundletool.jar"
cat > "$TMP/manifest.xml" <<'EOF'
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.talabatmart.firesafety"
    android:versionCode="1001002003"
    android:versionName="v1.2.3" />
EOF

PATH="$TMP/bin:$PATH" BUNDLE_MANIFEST="$TMP/manifest.xml" "$VERIFY" \
  --apk "$TMP/app.apk" \
  --aab "$TMP/app.aab" \
  --bundletool "$TMP/bundletool.jar" \
  --application-id com.talabatmart.firesafety \
  --version-name v1.2.3 \
  --version-code 1001002003 \
  --expected-cert-sha256 AABBCC >/dev/null

if ! mismatch_output="$(PATH="$TMP/bin:$PATH" BUNDLE_MANIFEST="$TMP/manifest.xml" APK_CERT=DD:EE:FF AAB_CERT=AA:BB:CC "$VERIFY" \
  --apk "$TMP/app.apk" \
  --aab "$TMP/app.aab" \
  --bundletool "$TMP/bundletool.jar" \
  --application-id com.talabatmart.firesafety \
  --version-name v1.2.3 \
  --version-code 1001002003 \
  --expected-cert-sha256 AABBCC 2>&1)"; then
  printf '%s\n' "$mismatch_output" | grep -q 'APK certificate fingerprint mismatch'
  printf '%s\n' "$mismatch_output" | grep -q 'AAB certificate fingerprint matched.'
else
  echo "Expected APK certificate mismatch to fail" >&2
  exit 1
fi

PATH="$TMP/bin:$PATH" BUNDLE_MANIFEST="$TMP/manifest.xml" "$VERIFY" \
  --apk "$TMP/app.apk" \
  --application-id com.talabatmart.firesafety \
  --version-name v1.2.3 \
  --version-code 1001002003 \
  --expected-cert-sha256 AABBCC >/dev/null

sed -i 's/versionCode="1001002003"/versionCode="1001002004"/' "$TMP/manifest.xml"
if PATH="$TMP/bin:$PATH" BUNDLE_MANIFEST="$TMP/manifest.xml" "$VERIFY" \
  --apk "$TMP/app.apk" \
  --aab "$TMP/app.aab" \
  --bundletool "$TMP/bundletool.jar" \
  --application-id com.talabatmart.firesafety \
  --version-name v1.2.3 \
  --version-code 1001002003 \
  --expected-cert-sha256 AABBCC >/dev/null 2>&1; then
  echo "Expected AAB metadata mismatch to fail" >&2
  exit 1
fi

if PATH="$TMP/bin:$PATH" BUNDLE_MANIFEST="$TMP/manifest.xml" "$VERIFY" \
  --apk "$TMP/app.apk" \
  --application-id com.talabatmart.firesafety \
  --version-name v1.2.3 \
  --version-code 2100000001 >/dev/null 2>&1; then
  echo "Expected oversized versionCode to fail" >&2
  exit 1
fi

echo "AAB metadata verification tests passed"
