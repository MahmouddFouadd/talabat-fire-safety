#!/usr/bin/env bash
set -euo pipefail

FILE="android/capacitor-cordova-android-plugins/build.gradle"
[[ -f "$FILE" ]] || { echo "::error::Generated Cordova plugin Gradle file not found: $FILE"; exit 1; }

sed -i \
  -e "s/com.android.tools.build:gradle:8\.2\.1/com.android.tools.build:gradle:8.10.1/g" \
  -e "s/: 34/: 36/g" \
  "$FILE"

grep -q "com.android.tools.build:gradle:8.10.1" "$FILE" || { echo "::error::Generated Cordova plugin still has an unsupported AGP"; exit 1; }
grep -q "compileSdk.*36" "$FILE" || { echo "::error::Generated Cordova plugin still has an unsupported compile SDK"; exit 1; }
grep -q "targetSdkVersion.*36" "$FILE" || { echo "::error::Generated Cordova plugin still has an unsupported target SDK"; exit 1; }
