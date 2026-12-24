# Android mobile build guide

## Application identity and compatibility

This repository builds a Capacitor 6 Android application with:

- Application ID: `com.talabatmart.firesafety`
- Display name: **Talabat Mart Facilities**
- Minimum SDK: 22 (unchanged for compatibility with existing installs)
- Compile/target SDK: 36, aligned with the current Google Play requirement for new apps and updates
- Android Gradle Plugin: 8.10.1
- Gradle wrapper: 8.11.1
- CI Java: 17
- Release version format: a tag such as `v1.2.0`, equal to the version in `package.json`

The web application is bundled inside the APK. Opening the app does not require a network connection, although sign-in and synchronization do. The manifest keeps backups and cleartext traffic disabled and declares only the `INTERNET` permission.

## GitHub Actions pipelines

The Android workflows are intentionally separate:

1. **Android PR validation** (`android-pr.yml`) runs for relevant pull requests. It runs `npm ci`, lint, typecheck, unit tests, the production build, Capacitor synchronization, a debug APK build, package/version verification, and an emulator smoke test. It has read-only repository permissions and never reads release signing secrets.
2. **Android main testing build** (`android-main.yml`) runs for relevant pushes to `main`. It produces an installable debug APK, records the commit SHA and build metadata, writes `SHA256SUMS`, and uploads an Actions artifact. It is not a GitHub Release.
3. **Android official release** (`android-release.yml`) runs only for `v*` tags and rejects tags that do not exactly match `vMAJOR.MINOR.PATCH`, differ from the version in `package.json`, or point at a commit that is not on `main`. It is the only workflow with `contents: write`, and it publishes only after signing, package/version, APK/AAB integrity, certificate, and emulator update checks succeed. If a run fails because of the pipeline and not the app, fix the pipeline on `main`, then run this workflow by hand from `main` with the same tag: it builds the tagged commit unchanged and takes only the emulator test scripts from `main`.

Debug builds and official release assets are never mixed. Emulator tests are reported by the PR workflow; a successful Gradle compilation alone is not a device-test result.

## Build a test APK locally

From the repository root:

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build                        # تجربة: من غير قاعدة بيانات. للاستخدام الفعلي: APP_ENV=production npm run build
npx cap sync android
scripts/android/normalize-gradle-toolchain.sh
chmod +x android/gradlew
VERSION_NAME=0.0.0-local VERSION_CODE=1 android/gradlew --project-dir android --no-daemon assembleDebug
```

The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`. Install it on a connected device with:

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -W -n com.talabatmart.firesafety/.MainActivity
```

On a physical device, enable installation from the source used to transfer the APK. Confirm that the launcher opens and that the initial screen renders. Do not treat a successful Gradle build as evidence of device testing.

## Configure production signing secrets

Create one production keystore and preserve it permanently. Do not commit it, upload it to the repository, or paste passwords into logs:

```bash
keytool -genkeypair -v \
  -keystore release.keystore \
  -alias firesafety \
  -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 release.keystore > keystore.b64
```

Add these four GitHub Actions secrets at repository or organization scope:

- `ANDROID_KEYSTORE_BASE64`: the complete contents of `keystore.b64`
- `ANDROID_KEYSTORE_PASSWORD`: keystore password
- `ANDROID_KEY_ALIAS`: normally `firesafety` if using the command above
- `ANDROID_KEY_PASSWORD`: private-key password

The release workflow fails before Gradle if any secret is missing. It validates that the keystore is readable and that the configured alias exists. The keystore is written only to the runner temporary directory and is removed after the signing build, including on build failure.

Back up the original keystore and both passwords in a protected password-management and backup system. Losing the keystore means the Play Store application cannot receive updates. Never replace it casually.

## Create the first official release

1. Merge the reviewed pipeline changes only after the required checks pass.
2. Confirm the signing secrets are configured and the keystore backup is available.
3. Confirm the intended commit is on `main` and contains the release workflow.
4. Create and push an annotated or lightweight semantic version tag:

   ```bash
   git checkout main
   git pull --ff-only origin main
   v="v$(jq -r .version package.json)"   # the tag must equal the package.json version
   git tag "$v"
   git push origin "$v"
   ```

5. Monitor **Actions → Android official release**. It must validate the tag, source commit, signing key, APK, AAB, package ID, version, and certificate before publishing.
6. The GitHub Release contains only the signed APK, signed AAB, `SHA256SUMS`, `build-info.json`, and release notes. There is no automatic Google Play upload.

Version codes are generated by `scripts/android/version-code.sh` and are always positive and at most `2,100,000,000`, Android’s maximum. PR/smoke builds use the reserved `100,000,000 + git commit count` range; main builds use `300,000,000 + git commit count`; official releases encode `vMAJOR.MINOR.PATCH` in the `1,000,000,000`–`1,999,999,999` range. The disjoint ranges do not reset when workflows are reorganized or collide across build types. The release workflow rejects invalid or overflowing values before Gradle. Never reuse a Play Store version code. If a tag must be corrected, use a new patch version rather than deleting and reusing a published release tag.

## Verify released artifacts

The release job runs these checks automatically, and the same helper can be used locally:

```bash
scripts/android/verify-artifacts.sh \
  --apk app-release.apk \
  --aab app-release.aab \
  --application-id com.talabatmart.firesafety \
  --version-name v1.0.0 \
  --version-code 1 \
  --bundletool /path/to/bundletool-all-1.18.1.jar \
  --expected-cert-sha256 YOUR_CERTIFICATE_SHA256
```

For a local certificate fingerprint, use the keystore without exposing its password:

```bash
keytool -list -v -keystore release.keystore -alias firesafety | grep SHA256
```

The verifier checks that files are non-empty, the APK package/version are exact, the APK signature is valid, and the AAB is signed. It uses bundletool to dump and parse the AAB manifest, then requires the AAB package ID, version name, and version code to match the APK and expected values exactly. Both artifacts must use the expected certificate. `SHA256SUMS` covers the published APK, AAB, and metadata.

## Recover from a failed release

- **Missing secret:** add the missing secret, then create a new patch tag. Do not publish from a partially configured run.
- **Invalid tag or wrong source commit:** delete only an unconsumed local/remote tag if appropriate, correct `main`, and use a new tag. Never move a tag that has already been distributed.
- **Keystore alias/password/certificate failure:** stop and verify the original keystore and secret values. Do not generate a new keystore for an existing Play application.
- **Build or verification failure:** inspect the failed step and the non-secret logs. Correct the workflow or Android configuration in a pull request, rerun the normal PR/main checks, and issue a new patch tag.
- **Existing GitHub Release:** the workflow intentionally refuses to overwrite it. Treat the tag as consumed and use a new version.

## Identify official versus test builds

- Official builds have a semantic version tag such as `v1.0.0`, a release build type, and are attached to a GitHub Release. Their `build-info.json` contains the source tag and signing certificate fingerprint.
- Main testing builds have version names such as `1.30.0-main.123` (the `package.json` version and the run number), are debug-signed, and exist only as Actions artifacts.
- Pull-request and local builds use `0.0.0-pr.*`, `0.0.0-smoke.*`, or `0.0.0-local` version names and are never official releases.

## Maintenance

Dependabot checks GitHub Actions, Gradle, and npm dependencies weekly. Review action updates for commit pinning and run the complete Android validation before merging. Do not change the application ID or minimum SDK without a documented compatibility review.
