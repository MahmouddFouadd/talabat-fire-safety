# QA handoff and findings

**Repository:** `MahmouddFouadd/talabat-fire-safety`
**Baseline:** `main` = `39242f5`. Production web serves `39242f5`.
**Production Supabase:** migrations 1–36 applied; **37 not applied**.
**Date:** 18 Dec 2026.
**Supersedes:** the "Remaining open QA findings: 0" line of the previous AI QA pass.

## How to read the statuses

A finding counts as fixed only when there is evidence beyond a passing unit test: an E2E or SQL test that fails without the fix, a build artefact, or a reproduced before/after.

| Status | Meaning |
|---|---|
| FIXED AND DEPLOYED | Merged to `main` and served by Production (web), or applied to Production (database). |
| FIXED AND VERIFIED | Merged to `main`, with CI evidence. Not yet observed in Production. |
| FIXED LOCALLY, NOT MERGED | The fix is on a branch or open PR. Local and/or CI tests prove it. `main` and Production do not have it. |
| STILL OPEN | Reproducible on `main`. |
| NOT VERIFIED | Claimed somewhere, but there is no evidence either way. |
| BLOCKED | Needs something we do not have, such as Production accounts or an owner decision. |

## 1. Previous findings (UI QA audit, rounds 1–2)

The previous pass ran in another environment (a `manus.computer` preview). Its round-2 fixes were **never pushed**:
- The repository has no `docs/UI_QA_AUDIT_REPORT.md`, `docs/UI_QA_TEST_MATRIX.md` or `docs/qa-evidence/` on `main`.
- The git history has no QA commit.

| ID | Finding | Previous claim | Status now | Evidence |
|---|---|---|---|---|
| QA-001 | PIN mode keeps the password helper text. The configured public message even reads "sign in with username **and password**". | FIXED | **FIXED LOCALLY, NOT MERGED** (QA PR) | `origin/main:src/pages/Login.tsx:77` still uses `t("loginSub")` for both modes, and `loginSubPin` does not exist in `i18n.tsx`. The QA branch adds it (AR + EN). E2E "technician can sign in with mobile/username + PIN" now asserts three things: PIN helper text in PIN mode, the configured message back in password mode, and that it passes on 5 Chromium projects locally. iPhone/iPad run in CI. |
| QA-002 | The entry JS chunk is above Vite's 500 kB warning. | FIXED (457,514-byte vendor chunk) | **FIXED LOCALLY, NOT MERGED** (QA PR) | `main` build: `index-*.js` = **650,461 bytes**, and Vite prints "Some chunks are larger than 500 kB". QA branch (`manualChunks` → `vendor`): `vendor-*.js` = **435,386**, `index-*.js` = **215,131**, no warning. |

**QA-001 evidence (QA branch, Fixture):**
- `docs/qa-evidence/qa-001-login-pin-ar-360.png`, `…-pin-ar-1280.png`, `…-pin-en-1280.png` and `…-pin-en-360.png`
- `…-password-ar-*.png`

The Arabic text was reworded to «ادخل الـ PIN مع رقم موبايلك أو اسم المستخدم.», with a non-breaking space before "PIN". The previous pass's wording ended in the Latin word "PIN", and at 360 px it wrapped as "…والـ" / "PIN." on the next line.

A screenshot taken right after switching tabs seemed to show the wrong tab highlighted. That was the 0.2 s colour transition: after it, `aria-selected` and the highlight match. **Not a defect.**

**How to reproduce QA-001 on `main`:**
1. Open `/`.
2. Choose the **PIN** tab.
3. The helper still says the password-mode text, or the admin's configured login message ("…كلمة المرور").

**How to reproduce QA-002:**
1. Run `npm run build` on `main`.
2. Read the chunk list and the warning.

## 2. New findings from this pass

| ID | Severity | Finding | Status | Where | Evidence |
|---|---|---|---|---|---|
| QA-003 | Medium (coverage) | 12 of the 39 declared route patterns (plus the `*` fallback) were never opened by URL in any E2E test: `/admin/equipment`, `/admin/issues`, `/admin/inspections`, `/admin/reports`, `/admin/settings`, `/admin/branch/:code`, `/admin/zone/:id`, `/tech/history`, `/tech/inspect/:code`, `/m`, `/plans`, `/due`. `/audits/:id` was matched only by `/audits/new`. | **FIXED LOCALLY, NOT MERGED** (QA PR), Fixture only | `tests/e2e/app.spec.ts` "route opens: …" | 38 route tests cover every pattern except `/u/:id`, which already had its own tests. Each test checks four things as an allowed role: it stays on its URL, shows the page title, shows no error banner, and has no horizontal scroll. Two more tests: the unknown-route fallback, and a fire technician opening a branch that is not theirs. |
| QA-004 | High (audit integrity) | A user with `equipment.edit` in both branches could change `assets.store_code` by a direct table update, so the move left no transfer record. | **FIXED LOCALLY, NOT MERGED** (PR #55; migration 37 not applied) | `trg_asset_store_guard` | SQL `99r`: 11 bypass paths refused, including an editor with rights in both branches, the admin, the database owner, bulk updates, upserts, and replayed or mismatched log rows. |
| QA-005 | High (audit integrity) | The admin **asset form** offered a "move to another branch" selector. It did exactly that unlogged direct update. | **FIXED LOCALLY, NOT MERGED** (PR #55) | `src/pages/admin/Assets.tsx` | E2E: once migration 37 is live, the form has no selector and a save never sends `store_code`. Before 37 the form is unchanged. |
| QA-006 | Medium | The append-only trigger on `asset_transfers` would have blocked renaming the code of any branch with a logged move. The FK cascade is an UPDATE. | **FIXED LOCALLY, NOT MERGED** (PR #55; never in Production) | `_asset_transfers_append_only` | SQL `99r`: a rename cascades units and the log, and renaming back works. Re-pointing the log to another existing branch is refused. |
| QA-007 | Decision needed | Access to history after a move is inconsistent. The old branch keeps the **faults** recorded there, but loses maintenance, audits and photos of the same period. The new branch sees **everything**, including records made before the unit arrived. This is the same with or without PR #55. | **BLOCKED** (owner decision) | `can_view_fault` and `_asset_gate` | Pinned role by role in SQL `99r`. See §5. |
| QA-008 | Medium (UX) | Native `confirm()` / `prompt()` dialogs on sensitive actions: delete branch, archive label template, close inspection. | **FIXED LOCALLY, NOT MERGED** (PR #54, CI green incl. iPhone/iPad) | `useConfirm().askText` | E2E fails on any native dialog. |
| QA-009 | Low (security) | `login_email(text)` is callable by anon and returns the username for a known phone number. | **STILL OPEN** | documented in PR #53 (L-1) | `scripts/audit/security_audit.sql` |
| QA-010 | Info | In PIN mode, the admin-configured public login message is no longer shown; the PIN helper replaces it. | By design in the QA-001 fix; tell the owner | `Login.tsx` | — |
| QA-011 | Unknown | In CI run `50273401763` (iPad Safari, Fixture), re-opening the role's home page right after sign-in — the same URL the sign-in had just landed on — showed no page title within 5 s for `/admin`, `/tech` and `/m`. The same tests passed on iPhone 14 Safari and on all Chromium projects. No screenshot was kept, so the cause is not known. The route tests now skip that redundant reload, because sign-in already opened the route; they still assert the page. | **NOT VERIFIED** | iPad WebKit only | Needs a check on a real iPad: refresh the home page after signing in. |

## 3. Open PRs reviewed against this audit

| PR | Head | What it does | CI | QA verdict |
|---|---|---|---|---|
| #53 | `6c38bf6` | Phase-zero audit docs and `scripts/audit/security_audit.sql` (read-only). Documentation only. | all green | Ready. It does not change the UI. Its L-1 finding stays open (QA-009). |
| #54 | `aee2155` | In-app dialogs instead of native ones, and an update banner. | all green, incl. iPhone 14 Safari and iPad | Ready. It fixes QA-008. Merging deploys the web through Workers Builds. |
| #55 | see PR | Migration 37: transfer, log, guard. Asset form and docs. | see PR | **Keep open.** QA-004/005/006 are fixed there. QA-007 needs your decision before or after merge (see §5). It needs a merge plus a manual DEPLOY of 37 with your approval. |
| #56 (QA PR) | `15ba67b` | QA-001, QA-002, QA-003 and these three documents. | see PR | Web only, no migration. |

Nothing was merged, deployed or migrated in this pass. Production data was not read or written.

## 4. Coverage

### 4.1 Routes
- `src/App.tsx` declares **40** `Route` patterns, counting `*`.
- The previous report's "43" also counted `/`, `/#/` and `/#/change-password`. Those are app states before the router, not routes.

| Environment | Routes opened by URL | Notes |
|---|---|---|
| Local Fixture (mocked Supabase), QA branch | **39 / 39 + fallback** | Fixture data only. Not evidence of Production data or RLS. |
| Production, unauthenticated | `/` (login) only | Seen by the previous pass. No protected route can open without an account. |
| Production, authenticated | **0** | **BLOCKED**: no authorized test accounts. |

### 4.2 Roles
All seven roles have Fixture coverage only:
- admin
- branch manager
- maintenance manager
- fire technician
- refrigeration technician
- AC technician
- custom (electrician)

Server-side permissions for these roles are covered in a real PostgreSQL database. This uses the full migration set and about 1,045 SQL checks in CI, including the DENY matrix and the transfer matrix. That is real RLS evidence, but **not Production data**. Production role coverage is **BLOCKED**.

### 4.3 Responsive and browsers

| Project | Where it runs |
|---|---|
| desktop-1440, laptop-1280, tablet-768, android-pixel7, small-360 (Chromium) | locally and in CI |
| iphone-14-safari, ipad-safari (WebKit) | **CI only** (no WebKit in the local sandbox) |

The PDF export test is skipped on WebKit because `page.pdf` is Chromium-only. It is not a hidden failure.

## 5. Historical access after moving a unit (QA-007)

**Example:** a unit moves from RA1 (zone A) to RB1 (zone B). Every record made before the move keeps `store_code = RA1`. That covers:
- faults
- maintenance
- fridge audits
- checklist audits
- photo paths

| Role | Unit + history page | Moves | RA1 faults | RA1 maintenance / audits / checklists / photos |
|---|---|---|---|---|
| Admin | ✅ | ✅ | ✅ | ✅ |
| New branch manager (RB1) | ✅ | ✅ | ✅ | ✅ (including pre-arrival) |
| New zone technician | ✅ | ✅ | ✅ | ✅ |
| Old branch manager (RA1) | ❌ | ❌ | ✅ | ❌ |
| Old zone technician / maintenance manager scoped to old zone | ❌ | ❌ | ✅ | ❌ |
| Maintenance manager, all zones | ✅ | ✅ | ✅ | ✅ |
| Custom role | by its scopes; DENY wins | | | |

**Question for the owner:** should the previous branch manager keep the records made in their branch?
- (a) Keep it as it is.
- (b) Records belong to the branch where they happened. This **broadens** old-branch access and needs a new migration.
- (c) Hide pre-arrival records from the new branch. This **narrows** access and breaks the unit history page.

Nothing was changed. Full detail is in `docs/prs/PR_ASSET_TRANSFER_AR.md` (PR #55).

## 6. Production gaps
- **Production checks:** web version check only. Authenticated UI, data, RLS and writes are **BLOCKED** because there are no accounts.
- **Migration 37:** not applied.
- **QA-001/002/003 and QA-008:** not deployed.
- **What's needed for live coverage:** authorized non-personal test accounts for the seven roles, and safe test IDs (branch, zone, unit, fault, service, audit, user). Live checks would then be read-only.

## 7. Next actions
1. **Owner:** approve merging #53 and #54. Merging was blocked by auto mode in this session; both are ready and green.
2. **Owner:** decide QA-007 (a/b/c), then review #55. Merge, then run DEPLOY for migration 37, only with approval.
3. **Owner:** review and merge the QA PR (QA-001/002/003).
4. **Owner:** provide test accounts for live read-only role coverage.
5. **Later:** decide on QA-009, for example rate-limiting or removing the anon username lookup.
