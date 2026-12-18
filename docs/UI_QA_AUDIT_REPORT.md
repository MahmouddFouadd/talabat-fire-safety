# UI QA audit report

**Project:** Talabat Mart Facilities
**Repository:** `MahmouddFouadd/talabat-fire-safety`
**Baseline:** `main` = `39242f5`, which Production serves.
**Production URL:** https://talabat-maintenan.mafsm1133.workers.dev/
**Companion documents:** `docs/UI_QA_TEST_MATRIX.md`, and `docs/QA_HANDOFF_AND_FINDINGS.md` (statuses, evidence, next actions).

> This report replaces the copy produced by an earlier AI QA pass in another environment. That copy said both findings were "FIXED" and that "Remaining open QA findings" were 0.
>
> Its fixes were **never pushed to this repository**. Checked against `main` here, both findings were still present. They are now fixed on a branch, and that branch is **not merged**.

## Result at a glance

| ID | Finding | Severity | Status | Evidence |
|---|---|---|---|---|
| QA-001 | The PIN tab keeps the password-mode helper (the configured message even says "username and password"). | Low | FIXED LOCALLY, NOT MERGED | E2E PIN sign-in test asserts the PIN helper in PIN mode and the configured message in password mode. |
| QA-002 | The entry JS chunk is above 500 kB. | Low | FIXED LOCALLY, NOT MERGED | `main`: `index` 650,461 bytes, with a warning. Branch: `vendor` 435,386 + `index` 215,131, with no warning. |
| QA-003 | 12 route patterns were never opened by URL in tests. | Medium (coverage) | FIXED LOCALLY, NOT MERGED (Fixture) | "route opens: …" E2E tests, 38 of them, plus a fallback test and a negative test. |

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

## Checks run on the QA branch
`npm run lint`, `npm run typecheck`, unit tests (48), `npm run build`, and the full Playwright Fixture suite on 5 Chromium projects. CI adds iPhone 14 Safari and iPad (WebKit). The results are in the QA PR description.

## Blocked
- Authenticated Production coverage for all roles and routes: there are no authorized test accounts. No credentials were guessed and no user was created.
- No Production write, migration, deployment or merge was made by this pass.
