# Android pipeline audit

Date: 2026-12-13
Repository: `MahmouddFouadd/talabat-fire-safety`
Audited commit: `5de30b4`

## Findings

- `.github/workflows/android.yml` was a single workflow covering manual runs and all `v*` tags. It granted `contents: write` to every job, always built a debug APK, conditionally built release artifacts when only the keystore secret was present, and published tag artifacts without strict tag/version, signature, package, or certificate verification.
- The existing Android, web CI, database, backup, deployment, and Supabase workflows are separate. No other workflow publishes Android artifacts, but the existing Android workflow overlaps debug validation with web CI and must be replaced with separate PR, main, and release workflows.
- The application ID is consistently `com.talabatmart.firesafety` in `capacitor.config.ts`, `android/app/build.gradle`, the manifest resources, and the manifest-derived package configuration. It must not change.
- The configured app name is `Maintenance & Safety`; `docs/MOBILE_BUILD_GUIDE.md` incorrectly called it `Fire Safety Management`. Documentation will be corrected to match the shipped identity.
- Android uses Capacitor 6.2.x, AGP 8.2.1, Gradle 8.2.1, Java 17 in CI, min SDK 22, compile SDK 34, and target SDK 34. The minimum SDK will remain 22. Compile/target SDK will move to 36 to meet the current Google Play requirement for new apps and updates; this may require validating behavior on older devices and a runner with API 36 available.
- Release signing is environment-driven and no keystore is committed. The current Gradle file allows an unsigned release if the environment is incomplete; the release workflow must fail before Gradle if any required secret is absent and must verify the resulting certificate.
- The manifest already has `android:allowBackup="false"`, `android:usesCleartextTraffic="false"`, an exported launcher activity, and only the `INTERNET` permission. These settings are retained.
- No GitHub Releases currently exist and no release tags were present at audit time.
- The environment has Node/npm/Java/Gradle but no usable `adb`, emulator, `apkanalyzer`, `bundletool`, `yamllint`, or `actionlint`; emulator and some artifact checks therefore require GitHub Actions runner tooling and will be reported accurately if unavailable locally.

## Corrective review findings

- The first PR implementation incorrectly used GitHub `run_id` directly as `versionCode`; observed run `49119174672` exceeded Android's maximum of `2,100,000,000`. The corrected strategy uses disjoint, bounded ranges derived from repository commit history for PR/main builds and semantic-version encoding for official releases, with explicit boundary tests and runtime rejection above the Android maximum.
- API 36 requires an AGP version that supports API 36. The corrected toolchain uses AGP 8.10.1, Gradle 8.11.1, SDK Build Tools 35.0.0, and Java 17. Android's official [AGP 8.10 compatibility documentation](https://developer.android.com/build/releases/agp-8-10-0-release-notes) lists API 36 support, Gradle 8.11.1, and JDK 17. Capacitor 6 remains on the existing Java/Groovy Android project model; no Capacitor package or application identity change is required.
- AAB verification now uses checksum-pinned bundletool 1.18.1 to dump and parse the bundle manifest, comparing package ID, version name, and version code exactly with the APK and expected values. JAR signature verification and certificate fingerprint comparison remain mandatory.
- Capacitor synchronization regenerates `android/capacitor-cordova-android-plugins/build.gradle` with its historical AGP fallback. The corrected workflows run `scripts/android/normalize-gradle-toolchain.sh` after every sync so generated configuration cannot silently regress before compilation.

## Planned implementation boundaries

The changes will be limited to GitHub Actions, Android build verification/support scripts, Android SDK configuration, dependency maintenance configuration, and the mobile build guide. No application business logic, Supabase data, migrations, or production release will be changed.
