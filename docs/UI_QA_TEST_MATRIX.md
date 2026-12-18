# UI QA test matrix

**Source of truth:** `src/App.tsx` (40 `Route` patterns, counting `*`) and `tests/e2e/app.spec.ts` on `main` (`a4bcfcd` and later).
**Final results:** local 685/685 (5 Chromium projects). CI run `50281176772`: 957 passed + 2 skipped (7 projects incl. iPhone 14 Safari and iPad).
**Production URL:** https://talabat-maintenan.mafsm1133.workers.dev/
**Statuses and findings:** `docs/QA_HANDOFF_AND_FINDINGS.md`

**Legend:**
- **PASS (opened by URL):** an E2E test opens that exact route as the listed role. It checks four things: no redirect, the page title shows, no error banner, no horizontal scroll. It runs on every configured project.
- **Fixture:** Supabase is mocked by `tests/e2e/mock.ts`. This is not Production data or RLS.
- **BLOCKED:** needs an authorized Production account, and none was provided.

> The previous AI pass counted 43 patterns. It also counted `/`, `/#/` and `/#/change-password`. Those are app states before the router (login and forced password change), not `Route`s. They are covered by the login tests and listed below the table.

## Route matrix

| # | Route pattern | Area | Fixture role | Production | Local Fixture | Test |
|---:|---|---|---|---|---|---|
| 1 | `/admin` | Admin dashboard | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin…" |
| 2 | `/admin/stores` | Branches | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/stores…" |
| 3 | `/admin/equipment` | Fire equipment | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /admin/equipment…" |
| 4 | `/admin/issues` | Fire issues | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /admin/issues…" |
| 5 | `/admin/inspections` | Fire inspections | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /admin/inspections…" |
| 6 | `/admin/reports` | Reports | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /admin/reports…" |
| 7 | `/admin/zones` | Zones | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/zones…" |
| 8 | `/admin/staff` | Users / staff | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/staff…" |
| 9 | `/admin/settings` | Settings | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /admin/settings…" |
| 10 | `/admin/audit` | Audit log | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/audit…" |
| 11 | `/admin/assets` | Maintenance equipment registry | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/assets…" |
| 12 | `/admin/weekly` | Weekly achievement | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/weekly…" |
| 13 | `/admin/performance` | Technician performance | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/performance…" |
| 14 | `/teams` | Teams | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /teams…" |
| 15 | `/admin/due` | Maintenance due (admin) | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/due…" |
| 16 | `/admin/labels` | QR labels / designer | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/labels…" |
| 17 | `/u/:id` | QR unit link | admin (+ existing QR tests) | BLOCKED | PASS (opened by URL) | already opened, now asserted — existing QR resolver tests |
| 18 | `/admin/notifications` | Notification monitor | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/notifications…" |
| 19 | `/admin/branch/:code` | Branch detail | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /admin/branch/:code…" |
| 20 | `/admin/zone/:id` | Zone detail | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /admin/zone/:id…" |
| 21 | `/tech` | Fire technician branches | fire tech | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /tech…" |
| 22 | `/tech/history` | Technician inspections | fire tech | BLOCKED | PASS (opened by URL) | **new** — "route opens: /tech/history…" |
| 23 | `/tech/inspect/:code` | Fire inspection form | fire tech (own branch DS4; DS5 → refused) | BLOCKED | PASS (opened by URL) | **new** — "route opens: /tech/inspect/:code…" |
| 24 | `/m` | Maintenance role home | refrigeration tech | BLOCKED | PASS (opened by URL) | **new** — "route opens: /m…" |
| 25 | `/faults` | Fault list | refrigeration tech | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /faults…" |
| 26 | `/faults/new` | Report a fault | branch manager | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /faults/new…" |
| 27 | `/faults/:id` | Fault detail | refrigeration tech | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /faults/:id…" |
| 28 | `/asset/:id` | Unit history | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /asset/:id…" |
| 29 | `/service/:id` | Service / periodic maintenance | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /service/:id…" |
| 30 | `/audits` | Audit list | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /audits…" |
| 31 | `/audits/new` | New audit | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /audits/new…" |
| 32 | `/audits/:id` | Audit detail | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /audits/:id…" |
| 33 | `/admin/audit-templates` | Audit templates | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/audit-templates…" |
| 34 | `/plans` | Maintenance plans | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /plans…" |
| 35 | `/admin/maintenance-settings` | Maintenance settings | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/maintenance-settings…" |
| 36 | `/admin/access` | Users and permissions | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /admin/access…" |
| 37 | `/due` | Maintenance due | admin | BLOCKED | PASS (opened by URL) | **new** — "route opens: /due…" |
| 38 | `/performance` | Performance report | admin | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /performance…" |
| 39 | `/inbox` | Notifications inbox | fire tech | BLOCKED | PASS (opened by URL) | already opened, now asserted — "route opens: /inbox…" |
| 40 | `*` | Fallback to role home | admin | BLOCKED | PASS (opened by URL) | **new** — "an unknown address falls back…" |
Not routes, but covered:
- Login (`/`, `/#/`): Production PASS (public page only, previous pass) and Fixture PASS. Covered by the login tests (password, PIN, layout per viewport).
- Forced password change: Fixture covered by existing tests. Production BLOCKED.

## Login and regression

| ID | Environment | Interaction | Projects | Result | Test / evidence |
|---|---|---|---|---|---|
| LOGIN-01 | Fixture | Password helper shows the configured public message | all | PASS | "technician can sign in with mobile/username + PIN" |
| LOGIN-02 | Fixture | PIN tab → PIN helper text (QA-001) | all | PASS | same test |
| LOGIN-03 | Fixture | Back to password tab → configured message again | all | PASS | same test |
| LOGIN-04 | Fixture | Sign-in screen fits the width (password, PIN) | all | PASS | "sign-in screen fits the screen width (…)" |
| LOGIN-05 | Production | Submit credentials | — | BLOCKED | no authorized account; none attempted |

## Role matrix

| Role | Production | Fixture UI (E2E) | Server rules (SQL, real PostgreSQL) |
|---|---|---|---|
| Admin | BLOCKED | dashboard, every admin page by URL, CRUD, roles, labels, settings | yes |
| Branch manager | BLOCKED | report a fault, branch dashboard, unit history read-only | yes (incl. transfer visibility) |
| Maintenance manager | BLOCKED | scoped overview, due, performance | yes |
| Fire technician | BLOCKED | branches, inspection, history, inbox; foreign branch refused | yes |
| Refrigeration technician | BLOCKED | home, faults, repair, audits, service | yes (incl. transfer visibility) |
| AC technician | BLOCKED | AC-only faults and dashboard | yes |
| Custom role (electrician) | BLOCKED | custom-role shell, assigned faults, route guards | yes (DENY matrix) |

## Responsive and browser matrix

| Project | Viewport | Runs | Fixture suite | Production authenticated |
|---|---:|---|---|---|
| desktop-1440 | 1440×900 | local + CI | PASS | BLOCKED |
| laptop-1280 | 1280×720 | local + CI | PASS | BLOCKED |
| tablet-768 | 768×1024 touch | local + CI | PASS | BLOCKED |
| android-pixel7 | Pixel 7 | local + CI | PASS | BLOCKED |
| small-360 | 360×740 | local + CI | PASS | BLOCKED |
| iphone-14-safari | iPhone 14 (WebKit) | **CI only** | PASS (CI run `50281176772`) | BLOCKED |
| ipad-safari | iPad gen 7 (WebKit) | **CI only** | PASS (CI run `50281176772`) | BLOCKED |

The PDF export test is skipped on WebKit (`page.pdf` is Chromium-only).

## Needed for live coverage
- Authorized, non-personal test accounts for the seven roles.
- Safe IDs for a branch, zone, unit, fault, service record, audit and user.
- Approval for read-only checks.
