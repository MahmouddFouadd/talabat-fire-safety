# CHANGELOG

## Not released — field work is never lost without internet, phone screens, fire reports (migrations 43 and 44)
- Fault reports, repairs, weekly checks, periodic maintenance, checklists, fault notes / status and work on fire issues, with their photos, are kept on the device while they are filled in and after they are saved. Closing or killing the app loses nothing; saved work is sent by itself when the server answers.
- The same work is saved once however often it is sent (`submit_work`, `work_receipts`), keeps the time it was done (up to 7 days back), and is never sent under another person's account. Work the server refuses waits with its reason and can be opened, corrected or deleted.
- The app opens without internet with the person's own lists (at most a day old, with a line that says so). The lists are removed on sign-out; unsent work stays for its owner.
- **Order of release: migration 43 first, then the web.** Without it the app uses the older functions, where a note or status whose answer was lost can be written twice. Rollback: `ops/43`.

Phone screens:
- Filters are one button that shows how many are in use and opens a list with one full-width choice per line. Tabs and buttons wrap; nothing has to be scrolled sideways to be found.
- Wide tables are cards on a phone, with every column and its name. Names, descriptions and states are written in full.
- Branch quantities: a card for each branch, with the save button always in view above the menu. The buttons of every form stay in view too.
- QR plates: the preview fits the phone. Only the preview is smaller; the print and the QR codes are unchanged.
- Android 15 and later: the page gets the real size of the system bars and ends above the keyboard.
- A notification that is still opening no longer pulls the person back from the page they went to meanwhile.
- The automatic layout check now fails on cut text, hidden columns and sideways scrolling on phones.

Fire safety between inspections (migration 44):
- The branch manager, the technician who covers the branch and the admin report a fire problem at any time, with photos, also without internet. The branch manager follows the problems of the branch in one screen.
- One issue for one defect: an inspection that finds a defect whose issue is still open writes on that issue (history, "seen N times", a worse one raises the priority) instead of opening another one each week. The technician can say it is a different defect. Older app versions link it without asking. Issues that were already repeated are not changed.
- A solved problem that comes back opens a new issue. Work on a fire issue can bring photos of the repair.
- Deleting an inspection keeps an issue that a later inspection, or somebody's report, found again.
- **Order of release: migrations 43 and 44 first, then the web.** Rollback: `ops/44`, then `ops/43`.
- Not included: photos inside the weekly fire inspection itself.

## 1.30.0 — 2026-12-24 (the whole issue register; migrations 41 and 42)
- 223 of the 236 registered issues are closed; the 13 left are listed with the reason in `docs/user-guides/reference/KNOWN_ISSUES_REGISTER.md`.
- Layout: status labels are never broken inside a word again (they were, in the branch and equipment tables at about 980 px). The automatic layout check now looks for broken words and also runs at 980 px.
- Migration 41 (access, sign-in, settings): a user and their zones are saved in one step (`admin_save_staff`, several zones for fire technicians); settings are saved key by key and refuse to overwrite someone else's change (`save_settings`); wrong PINs lock for 15 minutes, 1 hour, then 24 hours instead of for good; the temporary-password mark is kept by the server. Rollback: `ops/41`.
- Migration 42 (work flow): who can receive a fire issue, history of maintenance plans, phone and zone checks when a user comes back, name of the person who changed quantities, notifications and figures corrected. Rollback: `ops/42` (first), then `ops/41`.
- Everybody: own password change, sign-out of this device only (all devices is a separate button), windows ask before closing with unsaved changes, errors stay until closed, menu follows the real permissions, the font ships in the app.
- Fire safety: one outbox on every screen, safe drafts, issues readable from the notification, status rules checked by the server.
- Refrigeration / AC / other departments: paged fault lists, export of the whole filter, audit drafts kept on the device, clearer plans and templates, loading errors with "try again" instead of an empty list.
- Independent review before release (6 reviewers, 3 verifiers): 23 more problems found and fixed. The main ones: answers of an audit, repair or check changed after a lost connection were dropped with a "saved" message (now the person is told and can send them); an inspection refused as "already done this week" could be sent again a week later as a new one; a deactivated technician who has zones could not be edited; the fire issue list could not show all states; a 24-hour PIN lock showed only an hour; dates next to a code or a Latin name were mixed up in Arabic; all wide tables now fit at 980 px, and the layout check fails when one does not.
- An error message that stays on the screen no longer covers the buttons under it (the page and dialogs move down by its height).
- DS6 (`fs_qty` 1 → 0) and DS86B (`hc_total` 2 → 0): the production history shows both were saved from the admin account on 2026-12-06, an hour in which 41 branches were saved. Nothing was changed; the real numbers need a look at the two branches.
- Readability: a new check measures the text contrast of every screen in the light and dark look; menu headings, the version line, filter counts and blue labels were too pale and are fixed.
- CI and the Android builds use Node 22.
- Previews: `preview_urls` is off, so old preview addresses stop answering.
- Operations: backups are always encrypted and the logins are restore-tested; CI runs PostgreSQL 17 like production; an Android release is refused when its tag differs from `package.json` or the commit is not on `main`.

## 1.29.0 — 2026-12-24 (quantities cannot be lost, isolated previews; migration 40)
- Branch quantities: when the list failed to load, or there was no internet, the grid showed 0 everywhere without an error, and saving one cell replaced the branch's other real quantities with 0. Now the grid opens only when every list has loaded; only edited cells are sent, each with the number that was on the screen; an emptied box is not 0; in the grid a registered number becomes 0 only after a confirmation. The branch form also waits for the real numbers and sends only what was typed (it does not ask before a 0); the technician's screens show an error instead of "not registered".
- Migration 40: `save_store_quantities` (all or nothing; refuses an edit made on an old number; repeating a request is harmless), `admin_save_store` (branch and quantities in one step), and a guard that refuses a direct write from an older app that would erase a quantity (`APP_UPDATE_REQUIRED`). Rollback: `ops/40`.
- Deleting an added equipment type says how many branches have quantities of it.
- Previews, CI and local builds have no database: the production address is not in the files and the page's security policy refuses it. Production is used only by Cloudflare's `main` build or `APP_ENV=production`. A production build opened at a preview address does not connect either. `/version.json` has a new field `database`; *Verify production deploy* checks it.
- `supabase/setup_all.sql` is current again (it stopped at migration 23), installs an empty project in one transaction, records the applied migrations, and refuses a project in use. CI fails when it is not current.
- Known-issues register: checked item by item against the code; fixed and duplicate items moved to `KNOWN_ISSUES_CLOSED.md`.

## 1.28.0 — 2026-12-24 (fixes from the full audit; migration 39)
- QR labels: `/u/<unit id>` showed a blank page on any browser that had opened the app before (its service worker answered with the saved app page). The service worker now leaves `/u/` to the server, and the Worker rescues devices that still have the old version (their first request for `/u/assets/index-*.js` gets a small script that opens the unit page). QR format and printed labels unchanged.
- Teams (migration 39, `team_people`): team managers and leads see names instead of ids and can pick exactly the people `add_team_member` accepts.
- Fire inspections done offline keep the day and week they were done (up to 7 days; `performed_at` stores the real time). Older apps behave as before. A late inspection also counts in an already archived week.
- Fire issues (migration 39, `my_fire_issues`, `work_on_issue`): the assigned person has a "My issues" screen — start, comment, finish with a note. Assigning, closing, reopening and deleting stay with the admin.
- Contrast: surfaces with white text use `#C94700` instead of `#FF5A00` (4.79:1, was 3.13:1); status and department colours with white text are 4.5:1 or more in light and dark. The brand orange stays for the logo, lines, charts and focus.
- Offline sign-out, previous user's data after sign-out, opening the app offline, Arabic digits, duplicate reports after a lost connection, repair photos on the fault page, buttons the server refuses, and the in-app backup's missing tables. Full list: `docs/user-guides/fixes-1.28.0/README.md` and `docs/user-guides/reference/KNOWN_ISSUES_REGISTER.md`.
- Sign-in works the first time after a long break (the idle check used the time of the previous use). Opening the app without internet shows a retry screen also when the saved token is old, and sign-out always leaves the device.
- A fault report changed after a lost connection is a new report; template limits stay with their question when items are moved; the weekly check button follows the permission the server asks for.
- An offline inspection counted in a past week is written to the audit log.
- Operations: the daily backup never overwrites history when the `backups` branch cannot be read; deleting a user no longer clears their branches when the deletion fails (`admin-users`).
- Tests: SQL 99t + rollback rehearsal for 39; E2E for each fix and for the contrast; unit tests for the QR rescue and the waiting time. Reference documents in `docs/user-guides/reference`.

## Unreleased — equipment search box on the dashboards (app only; no database change)
- One search box at the top of the admin dashboard and of every maintenance role's home (branch manager, refrigeration / AC technician, maintenance manager, a custom role with equipment access): type a branch code ("DS5"), a unit's name / number ("RE-3"), both in either order ("DS5 RE-3"), or a branch name; optional type filter. The first 5 matches show at once with their state; a tap opens the unit's complete history; Enter or "All results" continues on the full search page with the same search.
- Uses the migration 38 search (`search_equipment`), so each user only finds what the database lets them see. Unit tests for how the text is read; E2E for admin, branch manager (scope), refrigeration technician, maintenance manager.

## Unreleased — equipment search and complete unit history (migration 38; applied and deployed 18 Dec, PR #58)
- Migration 38 (additive, read-only): `search_equipment` (branch code exact / prefix / branch name, unit name / label / number / serial / id, type, department, state; paginated), `asset_overview` and `asset_timeline` (every fault with events, assignee, assigner, close approval, repairs, photos and a recurring flag; maintenance; weekly fridge audits; checklist audits; branch moves — keyset-paginated, filterable by open / resolved / recurring). History joins by `assets.id` only. Access: same predicate as each table's RLS; `equipment.history` per unit. 8 indexes. Rollback script `ops/38`.
- App: new "Equipment search" screen for every maintenance role; the unit page shows the full timeline with filters and "show older"; falls back to the previous page when 38 is not applied.
- Label: "Refrigerator temperature" → "Return-air temperature" (درجة حرارة الراجع) in the fridge audit form, its error message and the history.
- Tests: SQL 99s; CI rollback rehearsal for 38; E2E search / scope / timeline / pagination / fallback.

## Unreleased — roles, permissions and scopes managed by the admin (PR #46, needs migration 33)
- Role value `custom` (a user whose access comes only from the roles / permissions the admin gives) — first statement of migration 33 (one migration per PR; the separate draft migration 32 was folded in, never applied anywhere).
- Migration 33: permission catalog (33, by area), roles with permissions (allow / deny) and scope (departments, zones, branches incl. exclusions, equipment types incl. catalog groups, units, "assigned to me only", "my own only"), per-user roles, ALLOW / DENY and limits. Every existing check keeps its built-in rule and goes through one gate: built-in OR role/ALLOW, and no DENY; a user with nothing configured gets exactly the old result. Writes only through admin functions that require a reason; every change in the audit log. Administration permissions are listed but stay with the main admin. Nobody gains access from the migration.
- Fault assignment: assign / reassign / unassign to people who can receive the fault, history event, notification to the assignee.
- App: Settings → Users & access (roles with members, editor with permission matrix and scope, duplicate, users with roles / exceptions / limits, effective-access preview with reasons, permission check on a branch, history). Users on a custom role get "My work" (assigned faults first) and only the screens their permissions open. Route guards and buttons follow permissions; the database enforces them.
- Security fix (review of PR #46): a DENY scope with the wildcard `*` (every department / every zone) was accepted but compared by exact value, so it never matched. It now matches every department / zone — role scopes, the scope of an individual ALLOW and user limits (fail closed when a check has no department / zone). Same fix for the maintenance-manager "all zones" DENY (`_mm_allows`, migration 28), applied by migration 33. New SQL 99m (39 checks: RLS, repair RPC, Storage upload, built-in and role access, removal restores only what was granted, specific scopes unchanged).
- Security fix (review round 2): a scope DENY in a user's active role is now evaluated on its own in `_denied`, so it also restricts built-in access and ALLOWs from other roles / the user (DENY wins on every path). One DENY-match function (`_scope_deny_hit`) is shared by every path. DENY on a work mode is refused instead of being saved with no effect. `access_check` names the denying role. New SQL 99n (29 checks: role permission / scope DENY, user permission / scope DENY, specific and `*`, against built-in and dynamic access, several roles, inactive role / user; equipment RLS, fault and photo visibility, repair RPC, photo upload, has_perm, access_check; removal restores exactly the previous access).
- App fixes (review round 2): the role editor opens only after the role's permissions and scope have loaded (a slow network can no longer save an empty role); the scope editor shows and edits ALLOW / DENY for departments, zones, branches and types, and lists any other saved rule (inactive department / zone, a unit) so none is hidden; a user's individual ALLOWs keep their own scopes instead of all taking the first one's. E2E regressions with a slowed network.
- Review round 3: editing a role must send both the permission and scope lists (`ACCESS_LISTS_REQUIRED`, so a half-loaded editor or a "rename only" call can never wipe a role); a DENY on a work mode is refused in role scopes and user limits; route guards: admin always, a built-in role keeps its screens unless the matching permissions are denied to that user, anyone else only through granted permissions; the catalog, unit registry, maintenance plans and inspection templates open by their own permissions (`/admin/assets`, `/plans`, `/admin/audit-templates`), deleting units stays admin-only; the scope editor can add or exclude single units; the faults list filters by any catalog department (no refrigeration/AC list). Branch managers' built-in list now shows `audits.view` (they already see their branch's audits). SQL 99n +5 checks (790 total); E2E: routes with a denied built-in permission, a custom user's granted screens.
- Tests: SQL 99l (69 checks: no access from the migration, scope by department / zone / type group, assigned-only, DENY beats ALLOW, limits narrow built-in access, disabled role / user, no direct writes, reason + audit, assignment eligibility); the 648 existing checks pass unchanged. E2E: role editor, user exceptions and preview, custom-role home and fault page, assignment, pre-migration fallback.

## 1.26.0 — 2026-12-17 (admin-managed equipment catalog and plans)
- Migration 31: `asset_types` catalog per department — categories / systems / sub-categories (any depth) and equipment types, managed by the admin (Units → Equipment catalog). Built-in RE/FR/WC/WF/FRESH/AC kept. Guards: same-department parents, no loops, fixed codes, built-ins kept, used types switched off instead of deleted, fire safety excluded. Audit-logged.
- Units: the fixed type / category / number lists are replaced by the catalog (number 1…type maximum); new unit data: name, brand, model, serial number, install date, free specs. The first type of a department (e.g. electrical) gives it data, so it appears in registration, filters, faults, audits and plans.
- Faults, repairs, periodic maintenance, checklist audits, templates, manager scopes and the due list work for any unit department; fault codes / titles use the department (ELE-…, "عطل الكهرباء جديد"); refrigeration / AC unchanged.
- Maintenance plans for every catalog type: days / weeks / months, fixed schedule with a start weekday (one tap for Saturday), per-plan change history (audit log now identifies plans by type), delete (logged). Changes apply to future due dates automatically.
- Error messages for the catalog rules; "database update" messages point to migration 31. Unit edits only send the new data fields when changed, so they work before migration 31 is applied.
- Tests: SQL 99k (electrical end-to-end: tree → unit with data → fault → repair → periodic service → Saturday plan → due → change/delete logged → permissions) — 648 checks; e2e catalog, registry, unit data, plans (345 passed).

## 1.25.0 — 2026-12-17 (one department filter everywhere)
- Migration 30: `departments` registry (fire safety, refrigeration, AC, electrical + any the admin adds), admin-managed in Maintenance & Facilities Settings; built-in ones cannot be deleted or re-sourced; every change audit-logged.
- One shared FilterBar (department → zone → branch, unit chip, active filters, Clear filters) on: Dashboard, Faults, Audits, Due maintenance, Technician performance, Fire issues, Units registry. Values live in the URL (`dept`, `zone`, `store`, `asset`; old `category` / `disc` / `section` links still work), so drill-down links keep the filter. Zone / branch lists come from RLS-limited queries and the filter is applied in the server query.
- Interval recommendations: none approved — the manufacturer figures found are task intervals (condenser cleaning, filter cleaning), not whole-unit PM intervals. What is needed to settle each type is documented.
- End-to-end scenario test (SQL 99j): add unit → audit → fault → repair → close request → approve → history → performance. SQL 614 checks.

## 1.24.0 — 2026-12-17 (backups you can restore, verified deploys)
- Daily backup now covers the database (schema, public data, logins when encrypted) **and every Storage file** (photos/attachments, with a size + sha256 manifest). Each backup is **restore-tested** in a throw-away Postgres (every table's row count must match) before it is saved. Retention: 14 daily + 12 monthly (database), 35 days (files). LOG.md on the `backups` branch records every run. Failures open a `backup-failed` GitHub issue.
- Root cause of the 4 failed nights (13–16 Dec): `setup-cli` with `latest` hit the GitHub API rate limit. Supabase CLI pinned to 3.5.0 in backup and deploy workflows.
- New monthly *Restore drill* of the newest saved backup. Scripts: scripts/backup/*.sh. Arabic guide: docs/BACKUP_RESTORE_AR.md.
- Every build carries its identity (`/version.json`: version, commit, time; shown under the menu). New *Verify production deploy* workflow waits until production serves the pushed commit and smoke-checks it. The unused Cloudflare Pages workflow was removed (production deploys only through Cloudflare Workers Builds).

## 1.23.0 — 2026-12-17 (fire-safety notifications)
- Migration 29: fire-safety issues now notify. A new issue (from the weekly inspection) → every admin + the fire technicians covering the branch; a status change / assignment → admins, the finder, the assignee and the branch's technicians. The actor is never notified of their own action. Additive (one nullable column `notifications.issue_id`, wider kind check, two triggers).
- Fire technicians get the bell and the notifications page; an issue notification opens the branch (technician) or the branch's issues (admin).
- docs/NOTIFICATIONS_AR.md: what each notification is, who receives it, and why nothing arrives (no events, no zone, no scope, no login, no push channel). Read-only diagnosis: supabase/diagnostics/30_notifications_readonly.sql.
- Tests: SQL 99h (11 checks, total 593); e2e fire-technician inbox (320 passed).

## 1.22.0 — 2026-12-17 (manager team scope, branch merge script, interval sources)
- Maintenance-manager scope gains a fourth kind, "specific technicians" (allow / deny; deny wins). It narrows the manager's team and the technician-performance report; which units, faults and audits the manager sees is unchanged (sections, zones, branches). Enforced in the database (migration 28: `_ms_guard`, `_mm_tech_ok`, `my_team`, `tech_performance`).
- Migration 28 (not yet in production): performance report for maintenance managers inside their scope + the technician scope. Widens one check constraint, replaces functions, changes no rows.
- One-off scripts `supabase/ops/29_merge_citystars2_preflight.sql` (read-only) and `29_merge_citystars2_into_ds72.sql` (all-or-nothing, re-runnable, audit-logged; moves units and their records from DS_CITYSTARS2 to DS72 and deactivates DS_CITYSTARS2, deletes nothing). Not run.
- Interval recommendations now separate manufacturer sources (True, Daikin) from trade guides. No interval is applied.
- Docs: admin and manager guides updated for the technician scope and the manager's performance report; deployment plan docs/DEPLOYMENT_PLAN_AR.md.
- Tests: SQL 99f +7 checks (technician scope), 99g 11 checks (branch merge); e2e scope editor test.

## 1.21.0 — 2026-12-17 (maintenance & facilities policies)
- New admin page "إعدادات الصيانة والمرافق / Maintenance & Facilities Settings": plan intervals per unit type in days / weeks / months, approval, next-due basis (last service | fixed schedule), change effect (now | next cycle), own interval for one unit, inactive branches (impact + reason before reactivating), fault closing policy, audits counting as service, maintenance-manager capabilities and scope, notifications. All stored in the database, enforced by the server, validated, audit-logged, with "restore defaults" per section.
- Existing plans are marked "needs approval" and give no due dates until approved (their values are kept).
- Fault closing: direct | maintenance manager approves | admin approves (default: manager). New status "waiting for closing approval"; approve / return with a reason; repair photos before and after; optional photo requirements. Technician performance credits the technician.
- New role "Maintenance manager" scoped per person (sections, zones, branches; deny wins), with its own home (pending closings, audits to review, faults, due units, team). Cannot reach admin functions (checked in the database).
- Branches are switched on / off through a confirmation showing what they carry and a required reason.
- Dialogs are rendered at page level (a dialog inside a card could be covered by the next card).
- Migrations 26 (role value) and 27 (additive). SQL file 99f (63 checks); SQL files 50 / 60 / 99b pinned to the flows they cover. Report: docs/POLICIES_REPORT_AR.md.

## 1.20.1 — 2026-12-17 (production history and fire-safety zone access)
- The hand-applied production migration 20261212212748 (fire_safety_multi_zone_assignments: table fire_staff_zones, can_access_store reads it) is now in the repo, unchanged, so the repo matches production.
- Fix (migration 25): since that change, a fire-safety technician moved to a zone from the Users screen got no zone access, and technicians stopped seeing their own past inspections. The zone saved in the app is now mirrored into fire_staff_zones (old zone switched off, extra zones kept); own inspections are readable again; zone assignment changes are audit-logged. SQL file 99e (8 checks).

## 1.20.0 — 2026-12-17 (flexible audits, audit templates, audit settings)
- Technicians (refrigeration / AC) start an audit at any time on any unit in their scope: branch → unit → template → checklist. Answers: OK / problem / N/A, readings (with optional limits — outside = problem), text, choices; per-item note and photos. Save as draft and continue later, or send.
- Sent audits wait for an admin's review (per template, or always / never from Settings): approve, or return with a reason; the technician fixes and resends. Nobody approves their own audit (optional setting). Every step is in an append-only audit history.
- A failed item can open a fault on the same unit and branch, linked to the audit (no re-typing); notified to the zone's technicians of the section, the branch manager and the admins.
- Admin page "Audit templates": build checklists without code (add / remove / reorder items, answer types, photo and note rules, section and unit types, review needed). Old audits keep their own copy of the items. Two starter templates (no invented temperature limits).
- Settings: audit review mode, drafts, self-review, photos per item, restore defaults (settings only). Every setting is validated by the database before it is saved.
- Branch managers see their branch's audits; unit history lists the unit's audits; notifications open the audit.
- Migration 24 (additive). SQL file 99d (75 checks). Migration 05: allowed setting keys widened so re-running the migrations stays possible (no effect where 05 is already applied).
- Arabic guides: docs/TECHNICIAN_USER_GUIDE_AR.md, MANAGER_USER_GUIDE_AR.md, ADMIN_USER_GUIDE_AR.md, COMPLETE_USER_MANUAL_AR.md, KNOWN_ISSUES_AR.md, FINAL_HANDOFF_AR.md. Read-only production checks: supabase/diagnostics/24_readonly_checks.sql.

## 1.19.1 — 2026-12-12 (zones of refrigeration / AC technicians from the user form)
- Fix: a refrigeration or AC technician created with a zone on the Users form did not appear under Equipment → Zone technicians and saw "no zone assigned" (the form saved only the electrical technicians' zone field).
- Users form: for a refrigeration / AC technician the zone field is now "Zones" — pick one or more; saving writes exactly those zone assignments (added and removed) in the technician's section. The zone limit still applies. The users list shows each technician's zones.
- Settings: "Stores shown to a technician" now says it is for electrical technicians; refrigeration and AC technicians follow their zones.
- Migration 23: one-time repair — each active refrigeration / AC technician saved with a zone and no assignment there is added to that zone (a zone at its limit is skipped). Additive, safe to run again. staff.zone_id alone still grants nothing to these roles. SQL file 99c (9 checks).

## 1.19.0 — 2026-12-12 (AC faults + technician performance)
- Branch managers report AC faults exactly like refrigeration ones (type → number → comment → photo). Code AC-…; the report goes to the zone's AC technicians (not the refrigeration ones) and the admins; notification "عطل تكييف جديد".
- AC technicians: "AC faults" in their menu and home KPIs; they see, start, repair and resolve the AC faults of their zones only. Refrigeration technicians still see refrigeration faults only (RLS by the unit's section), and neither can work the other's faults (checked in the database).
- Dashboard AC tab: the fault cards are back (AC faults only); their links open the list filtered to AC.
- New admin page "أداء الفنيين / Technician performance" (menu: Refrigeration & AC; also linked from the weekly achievement): per technician, faults resolved, average resolution time (report → closed), started, repairs, audits & periodic service, faults open now in their zones and the oldest one, and the last 8 weeks. Filters: section and period (this week from Saturday, last 4 weeks, 30 / 90 days, custom; at most one year). "Their faults" opens the list of faults the technician resolved in that period.
- Fault list: new filter "resolved by" (?by=&rfrom=&rto=).
- Labels: "Faults" for the admin, "Refrigeration faults" / "AC faults" for each technician; the report form says "unit" instead of "refrigerator".
- Migration 22 (additive, safe to run again; no data changed): report_fault / add_repair / fault permissions by section, fault read policies by the unit's section, tech_performance(p_from, p_to, p_category) for admins, read-only, counted from the permanent fault log, repairs, audits and periodic maintenance. Until it is applied, the app keeps working; AC reports are refused by the database and the performance page says the database needs the update. SQL file 99b (34 checks); SQL file 50 now expects AC reports to be accepted.

## 1.18.0 — 2026-12-12 (dashboard by section)
- Admin dashboard: section tabs at the top — All · Electrical · Refrigeration · AC (URL ?section=). A section shows only its own cards, with its week achievement first; "All" is the saved view as before. Customizing always works on the whole view.
- Week achievement for every section: Electrical = stores inspected this week (as before); Refrigeration = units audited this week; AC = units with periodic maintenance this week (new "Week completion" card, each unit counted once), plus each section's technicians in the team card.
- Refrigeration and AC are no longer mixed: in their tab, fault KPIs, faults by zone / type, recent faults and preventive maintenance are for that section only; their links open the fault list filtered by section (?category=).
- Weekly achievement page: section filter (All · Electrical · Refrigeration · AC).
- The AC section has no fault cards: faults are reported on refrigeration units only (AC units have periodic maintenance). (Changed in 1.19.0.)
- docs/ADMIN_GUIDE_AR.html: admin guide (setup order, equipment codes, QR plates, weekly achievement).
- Migration 21: maint_dashboard(p_zone, p_category) + this week's completion. Read-only, safe to run again. Until it is applied, "All" keeps working; the section tabs for refrigeration / AC say the database needs the update. SQL file 99 (26 checks).

## 1.17.0 — 2026-12-12 (technician role title)
- The "technician" role is now shown as "فني كهرباء / Electrical technician" (was "فني سلامة من الحريق / Fire safety technician") everywhere: staff list and form, the user's own header, notifications and fault history. Display text only: the stored role value stays `technician`, so no database change, accounts and history are untouched.

## 1.16.0 — 2026-12-12 (refrigeration technicians per zone: no fixed limit)
- No fixed number of refrigeration technicians in the code. Each zone has an optional maximum set by the admin in the zone settings (Zones → Edit → "Max refrigeration technicians"); empty = no limit.
- Zones that exist when migration 20 is applied keep today's limit of 2 until the admin changes it. Zones created later have no limit.
- The maximum cannot be set below the technicians already assigned to the zone (remove one first). Allowed range 1–50.
- Zone technicians screen shows each zone's limit ("max N" / "no limit"); when a zone is full it says so and points to the zone settings.
- Backward compatible: until migration 20 is applied, the app keeps the limit of 2 and never sends the new field.
- Migration 20 (additive, safe to run again: a limit the admin set is never reset). SQL file 98 (15 checks); SQL file 40 now sets its zone's limit to 2 explicitly. E2E: zone limit display, edit/clear, and the pre-migration fallback.

## 1.15.0 — 2026-12-12 (one platform design for every technical area)
- The app is no longer branded as fire-safety only: name "إدارة الصيانة والسلامة / Maintenance & Safety" (web title, PWA manifest, Android label; the Android app id is unchanged so installed apps update normally).
- Login: new hero text and illustration (brand pin with a shield, plus fire / refrigeration / AC badges) and the three areas listed under the title.
- One shared brand, a different accent per discipline: fire = ember, refrigeration = ice blue, AC = teal; admin and branch manager keep the brand colour. The accent colours gauges, bars, avatar, the active menu item, the phone's active bottom button and the hero glow; refrigeration and AC also get their own hero gradient. The user's area is shown under the logo (desktop) or under the page title (phone).
- Admin menu grouped by area: General · Fire safety · Refrigeration & AC · Administration (same in the phone's "More" sheet). The phone's bottom bar now has Dashboard, Stores, Fire issues and Refrigeration faults.
- Admin dashboard: each card shows a dot for the area it reports on, and the default layout alternates fire and refrigeration/AC cards. Saved layouts are not changed.
- Migration 19: replaces the seeded default app name only if it is still the original fire-safety name; a name set in Settings is kept. SQL file 97 (6 checks).

## 1.14.0 — 2026-12-12 (role dashboards)
- Branch manager home: KPIs for own-branch refrigeration faults (open, in progress, resolved in 30 days, repeated) and the latest open reports. Each opens the matching filtered list.
- Refrigeration technician home: the same fault KPIs for own zones, plus overdue / due preventive maintenance. Tapping a due KPI narrows the branch list to those units (`?due=overdue|due`, kept on back); each unit opens its audit form.
- AC technician home: overdue / due AC units only (no refrigeration fault figures). With no preventive plan it says so instead of showing zeros.
- Fire-safety technician home: the status chips in the summary open the filtered store list; the filter is kept in the URL.
- All role figures are counted from what RLS returns to the user. New SQL file 95 pins that scope for every role (11 checks).
- SQL test helper hardened: a check that evaluates to NULL now fails instead of passing silently (all 325 checks re-run and pass).

## 1.13.0 — 2026-12-12 (customizable, interactive admin dashboard)
- The admin dashboard is built from widgets: fire-safety completion and KPIs, by zone, weekly trend, by technician, open issues by equipment, store map; refrigeration & AC fault KPIs (open, in progress, repeated within 30 days, average time to resolve), open faults by zone and by unit type, latest open faults; preventive maintenance due (refrigeration and AC, overdue units); weekly achievement of the team; notification health.
- *Customize*: add from the widget library, remove, reorder (drag and drop, or the ↑ ↓ buttons from the keyboard), resize (S / M / L), hide / show, preview, save, cancel (asks before discarding), reset to the default. Named views: save as new, switch, rename, make default, delete.
- Views are stored per user in the database (`dashboard_layouts`, migration 18), so they follow the user to every device. RLS: each user reads only their own views; all writes go through `save_dashboard_layout` / `set_default_dashboard_layout` / `delete_dashboard_layout`, which validate the layout and touch nothing else.
- Every KPI, bar, row and dot opens a filtered list and keeps the dashboard's zone filter: faults (status / zone / type / repeated), stores, issues (new: by equipment), inspections (dates / technician), the new *Preventive maintenance due* list (`/admin/due`), zone and branch pages, unit history. Breadcrumbs back to the dashboard.
- Figures come from the records only: `maint_dashboard()` (admin only) counts faults, due status and notifications in the database. A value that cannot be computed is shown as "—" (for example average time to resolve with no resolved faults), never as 0. Without preventive plans the due widget says so instead of showing zeros.
- 35 new SQL checks (tests/sql/90_dashboard_layout_tests.sql), including user isolation, validation, and a fingerprint check that saving / deleting views changed no operational table and wrote no audit entries. 6 new e2e tests and 5 unit tests.

## 1.12.0 — 2026-12-12 (admin control center: QR plates, drill-down, notification monitor)
- Printable equipment plates per branch (*Equipment plates (QR)*), in the style of the branch metal plates: "DS45 - FR1", "DS45 - Walk in Chiller", "DS45 - Fresh Room", "DS45 - AC 1", with the talabat mart logo and a QR code that opens the unit's history. Scanning needs a signed-in user with access to that unit (RLS still applies). Units can be left out before printing.
- Drill-down: Zones → zone page (technicians of every discipline, branches with open faults) → branch page (fire-safety status, refrigeration/AC units with due status and open faults, people) → unit history. Breadcrumbs on the new pages.
- Admin refrigeration-fault list: zone / branch / status filters kept in the URL, CSV export of the filtered rows.
- Issues and audit-log filters kept in the URL; audit log can be filtered by person (link "Activity" on the staff page).
- Notification monitor (admin): per recipient total / unread / not opened for 24 h / last read, and every notification with its read state. Notifications are in-app only; there is no SMS / push / e-mail channel yet, so there are no "failed deliveries" to show.
- Migration 17: the admin can read every notification (`notif_admin_read`); `notification_overview()` is admin-only. Personal inboxes now filter by recipient. Notifications stay read-only to the app.
- 10 new SQL checks (tests/sql/80_admin_control_tests.sql), 6 new e2e tests (the QR is decoded in the test and must point at the unit).

## 1.11.0 — 2026-12-12 (weekly achievement + permanent weekly archive)
- Weekly achievement per technician, Saturday 00:00 → Friday 23:59 Cairo: fire safety (stores inspected / assigned), refrigeration (units audited / units in the technician's zones), AC (units with periodic maintenance / AC units in the zones). Technicians sharing a zone share the zone's progress; "by me" shows each one's own work. Counters start again every Saturday because they are computed per week; no record is reset or deleted.
- `weekly_snapshots`: finished weeks are archived as they were (targets change later when assignments change). Captured by pg_cron (Friday 22:05 UTC, when installed) and by the admin weekly page (catches up the last 4 finished weeks; late captures are marked). Rows cannot be written by the app.
- Admin *Weekly achievement* page with week navigation and archive; technicians see their own progress on their home page.
- Inspections list filters are now kept in the URL (drill-down links and "back" keep them).
- 23 new SQL checks (tests/sql/70_weekly_achievement_tests.sql), 2 new e2e tests.

## 1.10.0 — 2026-12-12 (refrigeration audit, AC periodic maintenance, preventive plans)
- Refrigeration technician audits a unit following the handwritten sheet: condition (OK / has a problem), refrigerator temperature (text + 1 photo), digital reading (text + 1 photo), periodic maintenance & cleaning (text + 2 photos). Enforced in `submit_asset_audit()`; idempotent; stored per Saturday week. No temperature limits are applied (the sheet defines none). Assumption: "has a problem" needs a description.
- AC technician records periodic maintenance with a photo only (1–4 photos, optional note) — `add_periodic_maintenance()`.
- Preventive maintenance: the admin sets "every N days" per unit type (*Refrigeration & AC equipment → Preventive maintenance plans*). No defaults are shipped. `maintenance_due()` gives each unit in the caller's scope its last service, next due date and status (on schedule / due / overdue / no plan).
- Technician home: units link straight to the audit / service form and are marked due / overdue, with a summary banner. Unit history shows audits with their photos and the due status.
- 32 new SQL checks (tests/sql/60_audit_ac_plans_tests.sql), 3 new e2e tests.

## 1.9.0 — 2026-12-12 (refrigeration faults, photos, notifications, unit history)
- Branch manager reports a fault in four steps: refrigerator type (only types registered at the branch) → number → comment → photo (1–4, mandatory). `report_fault()` checks the branch on the server (a manager cannot report for another branch), is idempotent (`client_id`) and records reporter / branch / zone / unit / time from the login, not from the phone.
- Notifications are stored permanently (`notifications`, read state only): a new fault goes to the zone's refrigeration technicians and every admin (branch, zone, unit, problem, reporter, time); each status change goes to the reporter and the admins. Bell with unread count + inbox page (refreshed every minute and on focus). No push/SMS yet.
- Refrigeration technician / admin: fault list per scope, start repair, record a repair with photos (`add_repair`, kept as corrective maintenance), resolve (details required), notes. Only an admin reopens; the earlier resolution stays in the log (`asset_fault_events`, never edited).
- Unit history page (Dashboard/branch → unit): every fault with photos and timeline, every repair, technicians, and analytics — total faults, open, resolved, repeated faults (within 30 days of the previous one), average days between faults, average repair time, last fault. History follows the unit if it moves to another branch.
- Photos: private Storage bucket `maintenance` (8 MB, JPEG/PNG/WebP), path `<branch>/<unit>/<random>.jpg`, resized to 1600 px on the phone (also drops EXIF/GPS), shown through 1-hour signed links. Storage policies: upload only for units the user may access, view only by whoever may see the unit, delete only by the uploader while the photo is not attached to a record. Failed submissions remove their uploads.
- All new tables are read-only to the app (RLS select only); every write goes through checked functions. Nothing is deleted.
- 46 new SQL checks (tests/sql/50_faults_history_tests.sql), 5 new e2e tests; e2e `login()` now waits for the start page (fixes a CI race).

## 1.8.0 — 2026-12-12 (maintenance roles, zone assignments, equipment registry)
- New roles: **Branch manager** (linked to one branch), **Refrigeration technician**, **AC technician**. The existing *technician* is the Fire Safety Technician and keeps exactly its old access; fire-safety store access (`can_access_store`) is now limited to admins and fire-safety technicians.
- `zone_technicians`: many-to-many technician ↔ zone per discipline; 1–2 refrigeration technicians per zone (enforced, race-safe), any number of AC technicians; role must match the discipline. Admin page *Refrigeration & AC equipment → Zone technicians*.
- `assets`: permanent identity per unit — RE / FR / WC / WF / Fresh numbered 1–15 per type per branch, AC 1, AC 2 … Admin registers units by tapping numbers per branch; can move a unit to another branch, switch it off, or delete it while it has no history.
- One access rule `can_access_assets(store, category)` used by RLS: admin all, branch manager own branch, refrigeration/AC technician only stores in their assigned zones and only their discipline.
- Each role lands on its own start page; maintenance users see their branches and equipment.
- Stores with registered equipment cannot be deleted (`HAS_ASSETS`).
- 42 new SQL checks (tests/sql/40_roles_zones_assets_tests.sql), 6 new e2e tests.

## 1.7.0 — 2026-12-12 (fire alarm audit + Saturday week)
- Fire alarm: the overall system status is no longer chosen — it is calculated from the items (all healthy → "working normally", any faulty item → "fault exists"), in the app and on the server. A client sending a contradicting status is rejected (`AL_STATUS_MISMATCH`), and a table trigger blocks contradicting rows.
- Every alarm item that is not healthy (battery, detectors, MCP, sounders) needs its own comment; the comment field appears for that item only and disappears when it is set back to healthy. Comments are stored per item (`al_*_rmk`) and shown in the inspection detail, equipment status and CSV.
- Alarm issue priority: critical when an item is failed/missing, otherwise high.
- The working week now runs Saturday 00:00 → Friday 23:59 (Africa/Cairo). No record is deleted or rewritten: older rows keep their Sunday `week_start`, and "inspected this week" / the dashboard trend use the inspection date, so they land in the right week. The dashboard shows the week range.
- `scripts/build_setup_all.sh` regenerates `supabase/setup_all.sql` (now includes migrations 10 and 11).
- 22 new SQL tests (tests/sql/30_fire_alarm_and_week_tests.sql), 2 new e2e tests.

## 1.6.0 — 2026-11-21 (security review — docs/SECURITY_REVIEW_2026-11-21.md)
- Missing files under /assets/ now return 404 instead of index.html (small Worker); the app reloads once on a stale chunk after a deploy.
- CSP, COOP and frame-ancestors sent as real HTTP headers; long-lived cache for hashed assets.
- One inspection per store per week holds under concurrent submissions (clear DUPLICATE_WEEK); admin overrides get their own audit row.
- Inspection submit: double-tap guard, timeouts are queued for retry (same client_id → no duplicate), one sync at a time.
- PIN sign-in no longer reveals which accounts exist (unknown accounts lock the same way).
- Sessions: password change ends other sessions; admin reset/deactivate/delete end all sessions; new "Sign out all devices" action.
- Audit log: request IP/user agent, rows cannot be edited/deleted/truncated, exports are audited.
- In-app JSON backup and inspections CSV no longer stop at 1000 rows; backup includes custom equipment tables.
- Dashboard issue KPIs count active stores only. API roles lose TRUNCATE/TRIGGER/REFERENCES.
- 28 new SQL security tests; CI runs every tests/sql file.

## 1.5.0 — 2026-11-21
- Admin full control: delete stores (with a typed confirmation when history exists — history is removed with it), zones (stores become “no zone”), users (Edge Function; users with inspection history must be deactivated instead), issues and inspections. Every delete is audited.
- Zone editor lists the zone's stores; add stores from other zones / unzoned, or remove them from the zone. Stores may have no zone.
- New equipment types from Settings (count or OK/problem, icon, issue priority). Assign them per store (or in bulk) in Equipment setup; they appear as inspection steps, in reports, issues and the dashboard. Built-in types can be renamed/switched off; unused custom types can be deleted.

## 1.4.0 — 2026-11-21
- Formal line icons for every inspected equipment type (powder, CO2, Fire Search, hose cabinet, alarm, pump) in the wizard, issues, dashboard, store cards, settings and equipment status.
- Equipment status page rebuilt: scrollable type pills, summary hero, card rows with coloured result chips.
- Issues: equipment icon badge, priority pill, compact actions (only the next step + resolve).
- Daily database backup to the `backups` branch (one copy, replaced every day; optional AES-256 encryption).
- CI pinned to Ubuntu 24.04 (Playwright dependencies).

## 1.3.0 — 2026-11-21
- Sign in with a PIN (4–6 digits) as an alternative to the password, with mobile number or username. PINs are bcrypt-hashed in a table no app role can read; 5 wrong tries lock it for 15 minutes, 15 disable it until reset. Users set their own PIN (key button); admins can set or remove a user's PIN.
- New Edge Function `pin-login` (anonymous sign-in endpoint).

## 1.2.0 — 2026-11-21
- New visual design: teal→olive hero gradients, white rounded cards, black pill buttons, floating pill navigation, segmented filters; Readex Pro font.
- talabat mart logo on sign-in, sidebar, app icon and splash screen.
- Sign in with the mobile number saved on the user (or username) + password; one number per active user.

## 1.1.0 — 2026-11-20
- Admin option: technicians see only assigned stores (default) or all stores in their zone.
- Fixed endless loading after sign-in; 20 s request timeout; explicit API grants for new Supabase projects.
- Latin digits in the Arabic UI; 360 px layout fixes.

## 1.0.0 — 2026-11-20
### New platform
- Supabase (Postgres + RLS + RPC + Auth + Edge Function) replaces Google Sheets / Apps Script.
- React + TypeScript app with new glass design (Talabat orange/burgundy), Arabic RTL + English, light/dark, desktop sidebar + mobile bubble navigation.
- PWA (installable on iPhone/Android) and Capacitor Android project; CI builds APK/AAB.
- Offline drafts and outbox with idempotent sync.

### Fixed from the pilot
- Issues are now created server-side and always saved (pilot sent an empty list).
- Per-equipment statuses derived correctly (pilot always saved "issue"/"fault").
- Hose-cabinet issues created (pilot compared Arabic values to English).
- Dashboard trend uses real data (pilot chart was hardcoded); no seed/demo inspections.
- Zones, equipment labels and settings are data, not code.
- Stores without base quantities can no longer be inspected as "all zeros = OK".
- Store name/technician name stored once (no drift); history keeps snapshots.
- Inspection date/week from the server clock (Cairo), week Sunday→Saturday.

### Security
- Real authentication (username + strong password, forced change, idle timeout); PINs removed.
- Every table protected by RLS; admin actions enforced in the database, not the browser.
- Insert-only audit log written by triggers with the real actor.
- CSP, no framing, CSV formula-injection protection, no service key in the client.

### Behaviour changes to confirm
- The manual "general status" chips per equipment were removed; status is derived from the counts/choices (removes contradictory entries).
- Fire-alarm components (battery low, detectors dirty, MCP/sounders faulty or missing) now open a **high** issue; a system fault stays **critical**. The pilot only raised an issue for a system fault.
- Hose cabinet: an issue opens when any component is not good **or** fewer cabinets are fully OK than installed.
- Pilot history (11 inspections, 7 issues, audit) is archived in the workbook and not imported.
