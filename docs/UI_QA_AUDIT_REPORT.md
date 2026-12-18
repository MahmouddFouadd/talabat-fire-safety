# UI QA audit report

**Project:** Talabat Mart Facilities
**Repository:** `MahmouddFouadd/talabat-fire-safety`
**Baseline:** `main` = `39242f5`, which Production serves.
**Production URL:** https://talabat-maintenan.mafsm1133.workers.dev/
**Companion documents:** `docs/UI_QA_TEST_MATRIX.md`, and `docs/QA_HANDOFF_AND_FINDINGS.md` (statuses, evidence, next actions).

> This report replaces the copy produced by an earlier AI QA pass in another environment. That copy said both findings were "FIXED" and that "Remaining open QA findings" were 0.
>
> Its fixes were **never pushed to this repository**. Checked against `main` here, both findings were still present.
>
> **Final state (18 Dec):** fixed in #56, merged as `a4bcfcd`, and served by Production.
> - Production `version.json` = `a4bcfcd`.
> - The live bundle has `vendor-*.js` (435,386 B) and `index-*.js` (218,938 B).
> - The live bundle contains the PIN helper text.

## Result at a glance

| ID | Finding | Severity | Status | Evidence |
|---|---|---|---|---|
| QA-001 | The PIN tab keeps the password-mode helper (the configured message even says "username and password"). | Low | FIXED AND DEPLOYED (#56 → `a4bcfcd`) | E2E PIN sign-in test asserts the PIN helper in PIN mode and the configured message in password mode. |
| QA-002 | The entry JS chunk is above 500 kB. | Low | FIXED AND DEPLOYED (#56 → `a4bcfcd`) | `main`: `index` 650,461 bytes, with a warning. Branch: `vendor` 435,386 + `index` 215,131, with no warning. |
| QA-003 | 12 route patterns were never opened by URL in tests. | Medium (coverage) | FIXED AND MERGED (Fixture tests, #56) | "route opens: …" E2E tests, 38 of them, plus a fallback test and a negative test. |

The new security and integrity findings from the review of PRs #53, #54 and #55 (QA-004 to QA-010) are in `docs/QA_HANDOFF_AND_FINDINGS.md`.

## Evidence rules
- **Fixture** means the app is built from this repository and run with Supabase mocked by `tests/e2e/mock.ts`. It proves the UI behaviour, not Production data or RLS.
- **SQL** means a real PostgreSQL 16 with every migration and Supabase's auth/storage stubs. It proves the server rules (RLS, RPCs, triggers), not Production data.
- **Production** means only what was opened at the live URL. Without accounts, that is the login page.
- A finding is fixed only with E2E/SQL or build evidence. A unit test alone is not enough.

## Fixes

### QA-001: PIN helper text
- **What changed:** `src/pages/Login.tsx` shows `t("loginSubPin")` when the PIN tab is active. The password tab keeps the admin's configured public message, or `loginSub` if none is set.
- **Text:**
  - Arabic: «ادخل الـ PIN مع رقم موبايلك أو اسم المستخدم.»
  - English: "Sign in with your mobile number or username and your PIN."
- **Note:** in PIN mode the configured public message is not shown (QA-010).
- **Evidence:** `docs/qa-evidence/qa-001-login-pin-ar-360.png`, `qa-001-login-pin-ar-1280.png`, `qa-001-login-pin-en-1280.png`, `qa-001-login-password-ar-1280.png`.

### QA-002: bundle size
- **What changed:** `vite.config.ts` sets `build.rollupOptions.output.manualChunks`. React, React Router, TanStack Query and Supabase JS go into a `vendor` chunk.
- **Result:** the build emits no >500 kB warning.
- **Limits:** this checks artefact size only. It does not measure device performance. The PWA precache picks up the new file names on the next deploy.

### QA-003: route coverage
Each declared route pattern is opened by URL as a role allowed to use it. Each test checks that the page:
- stays on its URL (no redirect),
- shows its title,
- shows no error banner,
- does not scroll sideways.

All of this runs on every configured viewport.

## Checks run
- **Local:** lint, typecheck, unit 48, build, and the full Playwright Fixture suite on 5 Chromium projects. That was **685 / 685** after merging #53–#55 into the QA branch.
- **CI on the final head `bf294e6`** (run `50281176772`): **957 passed + 2 skipped** on 7 projects, including iPhone 14 Safari and iPad. Android build, test-signed APK/AAB and emulator smoke also passed.
- **After the merge:** Verify production run `50284203179` passed. It confirms the live site serves `a4bcfcd`, and the page and its script load.

## Blocked
- Authenticated Production coverage for all roles and routes: there are no authorized test accounts. No credentials were guessed and no user was created.
- No Production write, migration, deployment or merge was made by this pass.
