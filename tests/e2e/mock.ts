import { expect, type Locator, type Page, type Route } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/* Deterministic Supabase stand-in for UI tests. Fixtures are exported from a database
   built with the real migrations (see docs/TEST_REPORT.md). RLS itself is tested in tests/sql. */
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures");
/** the electrical example (a custom-role electrician, a board, its assigned fault) is added only where a test asks for it,
    so the figures of every other test stay the same: login(page, "el"), or withElectrical() before login */
let electrical = false;
export function withElectrical() { pendingElectrical = true; }
let pendingElectrical = false;
/** department behaviour settings (migration 34) — only where a test asks for them: withDeptSettings() before login.
    Values are what the migration seeds (refrigeration / AC = the previous fixed behaviour, others = defaults). */
let deptSettings = false; let pendingDeptSettings = false;
export function withDeptSettings() { pendingDeptSettings = true; }
const DEPT_SEED: Record<string, Row> = {
  refrigeration: { unit_check: "weekly_audit", weekly_target: true, fault_prefix: "RF", zone_techs: true, zone_tech_limit: null, builtin_role: "refrigeration_tech", notify_name_ar: "تبريد" },
  ac: { unit_check: "periodic", weekly_target: true, fault_prefix: "AC", zone_techs: true, zone_tech_limit: null, builtin_role: "ac_tech", notify_name_ar: "تكييف" },
};
const fx = (n: string) => {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), "utf8"));
  const rows = n === "departments" && deptSettings
    ? (raw as Row[]).map((d) => ({ unit_check: "periodic", weekly_target: false, fault_prefix: null, zone_techs: false, zone_tech_limit: null, builtin_role: null, notify_name_ar: null, ...d, ...DEPT_SEED[String(d.code)] }))
    : raw;
  const extra = path.join(dir, `${n}_el.json`);
  return electrical && Array.isArray(rows) && fs.existsSync(extra) ? [...rows, ...JSON.parse(fs.readFileSync(extra, "utf8"))] : rows;
};

export const USERS = {
  admin: "00000000-0000-0000-0000-00000000000a",
  tech: "00000000-0000-0000-0000-000000000002",
  bm: "00000000-0000-0000-0000-0000000000b1",
  rf: "00000000-0000-0000-0000-0000000000c1",
  ac: "00000000-0000-0000-0000-0000000000d1",
  mm: "00000000-0000-0000-0000-0000000000e1",
  /** "custom" role: an electrician on the admin-built role electrical_tech (zone 1, electrical, assigned faults only) */
  el: "00000000-0000-0000-0000-0000000000f1",
};
const LOGIN: Record<keyof typeof USERS, string> = { admin: "admin01", tech: "tech002", bm: "bm1", rf: "rf1", ac: "ac1", mm: "mm1", el: "et1" };
type Row = Record<string, unknown>;

/** dashboard views "stored on the server": shared by every page / browser context of a test worker,
    so a view saved in one session is there in the next (reset with resetDashViews()). */
export const dashViews: Row[] = [];
export function resetDashViews() { dashViews.length = 0; }
/** emulate a database where a migration is not applied yet: drop these columns from the rows of these tables */
export const missingColumns: Record<string, string[]> = {};
/** my_access answered with these permissions instead (by USERS key), to emulate roles / DENYs from the admin */
export const permsOverride: Partial<Record<keyof typeof USERS, string[]>> = {};
/** tables answered slowly (ms), to test what the app does while data is still loading */
export const slowTables: Record<string, number> = {};
/** fire issues assigned to a user (my_fire_issues); work_on_issue changes them */
export const myFireIssues: Partial<Record<keyof typeof USERS, Row[]>> = {};
/** fire issues of a branch (fire_branch, migration 44); report_fire_issue adds to them. DS5 is the branch of "bm" */
export const fireIssues: Record<string, Row[]> = {};
export function resetFireIssues() {
  for (const k of Object.keys(fireIssues)) delete fireIssues[k];
  const base = { store_code: "DS5", store_name: "Lebanon Square", resolved_at: null, resolution_notes: null, seen_count: 1, last_seen_at: null, reporter: "Hany (Lebanon Square)", assignee: null, photos: [], events: [] };
  fireIssues.DS5 = [
    { ...base, id: "f1000001-0000-4000-8000-000000000000", issue_code: "INS-261212-DS5-01", equipment: "p6", description: "1 تالفة · من إجمالي 5 · محتاجة شحن", priority: "medium", status: "assigned", created_at: "2026-12-12T09:00:00+00:00", seen_count: 3,
      assignee: "Ayman", reporter: "Ayman", photos: [{ path: "DS5/fire/one.jpg", slot: "report" }],
      events: [{ id: 1, from_status: "assigned", to_status: "assigned", note: "لسه موجودة في الفحص INS-261219-DS5: 1 تالفة · من إجمالي 5", at: "2026-12-19T09:00:00+00:00", by: "Ayman" }] },
    { ...base, id: "f1000002-0000-4000-8000-000000000000", issue_code: "FIR-261210-AB12CD", equipment: "al", description: "سارينة الإنذار مش شغالة", priority: "high", status: "resolved", created_at: "2026-12-10T09:00:00+00:00",
      resolved_at: "2026-12-15T09:00:00+00:00", resolution_notes: "اتغيّرت السارينة", photos: [{ path: "DS5/fire/two.jpg", slot: "report" }, { path: "DS5/fire/three.jpg", slot: "repair" }] },
  ];
}
resetFireIssues();
/** RPCs to answer as missing (PGRST202), to emulate a database where a migration is not applied yet */
export const missingRpc = new Set<string>();
/** work already received, by its client id */
export const workDone = new Map<string, unknown>();
/** RPC → the refusal the database answers with (ACCESS_CHANGED …) */
export const rpcRefuse: Record<string, string> = {};
/** a password given by the admin that is still in use (my_password_is_temporary) */
export const tempPassword = { on: false };
/** tables that do not exist yet (a migration not applied): reads answer PGRST205 */
export const missingTables = new Set<string>();
/** faults and due units counted by the dashboard besides the fixtures */
export const extraFaults: Row[] = []; export const extraDue: Row[] = [];
/** rows a test needs instead of a table's fixture, and the answer of the admin-users function; both reset by the test */
export const tableRows: Record<string, Row[]> = {};
export const adminUsersCalls: Row[] = [];
export const adminUsersReply: { next: Row[] } = { next: [] };
/** tables whose reads fail with a server error (not "missing"), to test the error + retry of a screen */
export const brokenTables = new Set<string>();
const me_ = (uid: string) => (fx("staff") as Row[]).find((x) => x.auth_user_id === uid);
/** department of a catalog type (faults carry the type, not the department) */
const deptOfType = (code: string) => String((fx("asset_types") as Row[]).find((x) => x.code === code)?.department ?? "refrigeration");
/** same list as public._legacy_perms */
const BUILTIN: Record<string, string[]> = {
  branch_manager: ["equipment.view", "equipment.history", "faults.view", "faults.report", "audits.view", "photos.view", "photos.upload"],
  refrigeration_tech: ["equipment.view", "equipment.history", "faults.view", "faults.receive", "faults.update", "faults.repair", "maintenance.view", "audits.view", "audits.perform", "photos.view", "photos.upload"],
  ac_tech: ["equipment.view", "equipment.history", "faults.view", "faults.receive", "faults.update", "faults.repair", "maintenance.view", "maintenance.perform", "audits.view", "audits.perform", "photos.view", "photos.upload"],
  maintenance_manager: ["equipment.view", "equipment.history", "faults.view", "faults.update", "faults.assign", "faults.close", "faults.reopen", "maintenance.view", "audits.view", "audits.approve", "photos.view", "photos.upload", "reports.performance", "team.view"],
};

/** maint_dashboard computed from the fault / due fixtures with the server's rules (zone filter included) */
function maintDashboard(zone: string | null, category: string | null = null) {
  const zones = fx("zones") as Row[]; const now = Date.now(); const day = 86400_000;
  const catOf = (x: Row) => deptOfType(String(x.type_code));   // a fault belongs to its unit's department
  const f = [...(fx("asset_faults") as Row[]), ...extraFaults].filter((x) => (!zone || x.zone_id === zone) && (!category || catOf(x) === category));
  const d = [...(fx("maintenance_due") as Row[]), ...extraDue].filter((x) => (!zone || x.zone_id === zone) && (!category || x.category === category));
  // this week's completion: active units (each once); asset_week_done.json = units audited / serviced this week
  const storeZone = new Map((fx("stores") as Row[]).filter((s) => s.active).map((s) => [String(s.store_code), s.zone_id]));
  const units = (fx("assets") as Row[]).filter((a) => a.active && storeZone.has(String(a.store_code)) && (!zone || storeZone.get(String(a.store_code)) === zone) && (!category || a.category === category));
  const doneIds = new Set(fx("asset_week_done") as string[]);
  const byCategory: Record<string, Row> = {};
  for (const c of ["refrigeration", "ac"]) { const l = units.filter((a) => a.category === c); if (l.length) byCategory[c] = { units: l.length, done: l.filter((a) => doneIds.has(String(a.id))).length }; }
  const ts = (v: unknown) => Date.parse(String(v));
  const resolved90 = f.filter((x) => x.status === "resolved" && ts(x.resolved_at) >= now - 90 * day);
  const prev = new Map<string, number>(); let repeat = 0;
  for (const x of [...(fx("asset_faults") as Row[])].sort((a, b) => ts(a.reported_at) - ts(b.reported_at))) {
    const p = prev.get(String(x.asset_id));
    if (p !== undefined && ts(x.reported_at) - p <= 30 * day && ts(x.reported_at) >= now - 30 * day && (!zone || x.zone_id === zone) && (!category || catOf(x) === category)) repeat++;
    prev.set(String(x.asset_id), ts(x.reported_at));
  }
  const active = f.filter((x) => x.status !== "resolved");
  const cnt = <T,>(l: T[], k: (x: T) => string) => l.reduce((m, x) => m.set(k(x), (m.get(k(x)) ?? 0) + 1), new Map<string, number>());
  const byZone = cnt(active, (x) => String(x.zone_id));
  const types = new Set(f.map((x) => String(x.type_code)));
  const due: Record<string, Row> = {};
  for (const c of ["refrigeration", "ac"]) {
    const l = d.filter((x) => x.category === c); if (!l.length) continue;
    due[c] = { units: l.length, ...Object.fromEntries(["ok", "due", "overdue", "no_plan", "unapproved"].map((k) => [k, l.filter((x) => x.status === k).length])) };
  }
  const notes = fx("notifications") as Row[];
  const unread24 = notes.filter((n) => !n.read_at && ts(n.created_at) < now - day);
  return {
    category, week: { week_start: "2026-12-12", week_end: "2026-12-18", by_category: byCategory },
    faults: { open: f.filter((x) => x.status === "open").length, in_progress: f.filter((x) => x.status === "in_progress").length,
      pending_close: f.filter((x) => x.status === "pending_close").length,
      resolved_30d: f.filter((x) => x.status === "resolved" && ts(x.resolved_at) >= now - 30 * day).length, reported_30d: f.filter((x) => ts(x.reported_at) >= now - 30 * day).length,
      repeat_30d: repeat, resolved_90d: resolved90.length,
      avg_resolution_hours: resolved90.length ? Math.round((resolved90.reduce((a, x) => a + ts(x.resolved_at) - ts(x.reported_at), 0) / resolved90.length / 3600_000) * 10) / 10 : null },
    by_zone: [...byZone].map(([id, n]) => { const z = zones.find((x) => x.id === id)!; return { id, code: z.code, name_ar: z.name_ar, name_en: z.name_en, active: n }; }).sort((a, b) => b.active - a.active),
    by_type: [...types].map((tc) => ({ type_code: tc, active: active.filter((x) => x.type_code === tc).length, last_90d: f.filter((x) => x.type_code === tc && ts(x.reported_at) >= now - 90 * day).length })),
    due,
    overdue_units: d.filter((x) => x.status === "overdue" || x.status === "due").sort((a, b) => String(b.status).localeCompare(String(a.status))).slice(0, 8)
      .map((x) => ({ asset_id: x.asset_id, label: x.label, store_code: x.store_code, store_name: x.store_name, category: x.category, days_overdue: x.days_overdue, status: x.status })),
    recent: active.sort((a, b) => ts(b.reported_at) - ts(a.reported_at)).slice(0, 6)
      .map((x) => ({ id: x.id, fault_code: x.fault_code, asset_label: x.asset_label, store_code: x.store_code, status: x.status, reported_at: x.reported_at, description: x.description })),
    notifications: { unread_24h: unread24.length, recipients_24h: new Set(unread24.map((n) => n.recipient_id)).size, sent_7d: notes.filter((n) => ts(n.created_at) >= now - 7 * day).length },
  };
}

/** Same rule as public.can_access_assets(): which stores / categories a maintenance user may see. */
function maintScope(uid: string): { stores: Set<string>; category: string | null } | null {
  const me = (fx("staff") as Row[]).find((s) => s.auth_user_id === uid);
  if (!me || me.role === "admin" || me.role === "technician") return null;
  if (me.role === "branch_manager") return { stores: new Set(me.branch_code ? [String(me.branch_code)] : []), category: null };
  if (me.role === "maintenance_manager") return { stores: new Set((fx("stores") as Row[]).map((s) => String(s.store_code))), category: null };   // fixture scope: all zones
  if (me.role === "custom") {   // role electrical_tech (role_scopes.json): electrical, zone 1
    const z = (fx("role_scopes") as Row[]).filter((x) => x.role_id === "r00000e1-0000-4000-8000-000000000000" && x.kind === "zone" && x.effect === "allow").map((x) => x.value);
    return { stores: new Set((fx("stores") as Row[]).filter((s) => z.includes(s.zone_id)).map((s) => String(s.store_code))), category: "electrical" };
  }
  const d = me.role === "ac_tech" ? "ac" : "refrigeration";
  const zones = new Set((fx("zone_technicians") as Row[]).filter((z) => z.staff_id === me.id && z.discipline === d).map((z) => z.zone_id));
  return { stores: new Set((fx("stores") as Row[]).filter((s) => zones.has(s.zone_id)).map((s) => String(s.store_code))), category: d };
}

function b64(o: object) { return Buffer.from(JSON.stringify(o)).toString("base64url"); }
function session(uid: string) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const user = { id: uid, aud: "authenticated", role: "authenticated", email: "x@fs.local", user_metadata: {}, app_metadata: {} };
  return { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: uid, exp, role: "authenticated" })}.sig`, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "r", user };
}

function applyFilters(rows: Record<string, unknown>[], params: URLSearchParams, uid: string, table: string) {
  let out = rows;
  // emulate RLS for the technician on the tables the tech UI reads
  const scope = maintScope(uid);
  if (scope) {
    const me = (fx("staff") as Row[]).find((s) => s.auth_user_id === uid)!;
    if (table === "stores" || table === "v_store_status") out = out.filter((r) => scope.stores.has(String(r.store_code)));
    else if (table === "staff") out = out.filter((r) => r.auth_user_id === uid);
    else if (table === "zone_technicians") out = out.filter((r) => r.staff_id === me.id);
    else if (["assets", "asset_faults", "asset_maintenance", "asset_audits", "checklist_audits"].includes(table))
      // faults carry no category column: they belong to their unit's type's department (catalog)
      out = out.filter((r) => scope.stores.has(String(r.store_code)) && (!scope.category
        || (table === "asset_faults" ? deptOfType(String(r.type_code)) === scope.category : r.category === undefined || r.category === scope.category))
        // "assigned to them only": a custom user sees the faults assigned to them
        && (table !== "asset_faults" || me.role !== "custom" || r.assigned_to === me.id));
    else if (!["zones", "departments", "asset_types", "permissions", "label_templates", "label_settings", "label_defaults", "label_type_defaults", "asset_transfers", "access_roles", "app_settings", "equipment_types", "notifications", "asset_fault_events", "asset_photos", "maintenance_plans", "dashboard_layouts",
      "audit_templates", "checklist_audit_events"].includes(table)
      // a team manager reads the teams (teams_read / team_members_read)
      && !(table.startsWith("team") && (permsOverride[(Object.keys(USERS) as (keyof typeof USERS)[]).find((k) => USERS[k] === uid)!] ?? []).includes("team.manage"))) out = [];
  }
  if (table === "notifications") {
    const me = (fx("staff") as Row[]).find((s) => s.auth_user_id === uid);
    // RLS: own rows; the admin may read every row (notif_admin_read)
    if (me?.role !== "admin") out = out.filter((r) => r.recipient_id === me?.id);
  }
  if (uid === USERS.tech) {
    const me = (fx("staff") as { id: string; auth_user_id: string }[]).find((s) => s.auth_user_id === uid)!.id;
    if (table === "stores" || table === "v_store_status") out = out.filter((r) => r.assigned_tech_id === me);
    if (table === "staff") out = out.filter((r) => r.auth_user_id === uid);
  }
  for (const [k, v] of params) {
    if (k === "or") {   // or=(a.ilike."*x*",b.ilike."*x*")
      const any = [...v.matchAll(/(\w+)\.ilike\."\*([^"]*)\*"/g)];
      if (any.length) out = out.filter((r) => any.some(([, c, x]) => String(r[c] ?? "").toLowerCase().includes(x.toLowerCase())));
      continue;
    }
    if (["select", "order", "limit", "offset"].includes(k) || k.includes(".")) continue;
    const [op, ...restParts] = v.split("."); const rest = restParts.join(".");
    out = out.filter((r) => {
      const x = r[k];
      switch (op) {
        case "eq": return String(x) === rest;
        case "neq": return String(x) !== rest;
        case "gte": return String(x) >= rest;
        case "lte": return String(x) <= rest;
        case "lt": return Date.parse(String(x)) < Date.parse(rest);
        case "ilike": return String(x ?? "").toLowerCase().includes(rest.replace(/\*/g, "").toLowerCase());
        case "in": return rest.replace(/[()]/g, "").split(",").includes(String(x));
        case "not": return !rest.replace(/^in\.|[()]/g, "").split(",").includes(String(x));
        default: return true;
      }
    });
  }
  return out;
}

/** request bodies of RPC calls and table writes, newest last (for asserting what the app sends) */
export const rpcCalls: { fn: string; body: Record<string, unknown> }[] = [];
export const writes: { table: string; method: string; body: unknown; query: string }[] = [];
/** storage object paths uploaded / removed in the bucket */
export const uploads: string[] = [];
export const removed: string[] = [];
/** the only database address in a test build: it does not exist, so even an unmocked request reaches nobody (src/lib/buildTarget.ts) */
export const DB = /(isolated\.invalid|\.supabase\.co)\//;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

export async function mockSupabase(page: Page, who: keyof typeof USERS) {
  const uid = USERS[who];
  electrical = who === "el" || pendingElectrical; pendingElectrical = false;
  deptSettings = pendingDeptSettings; pendingDeptSettings = false;
  await page.route(DB, async (route: Route) => {
    const req = route.request(); const url = new URL(req.url());
    let work: string | null = null;      // answering submit_work: its functions without an answer return the id of the record
    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => {
      if (work && status < 300) { status = 200; body = { id: work, replayed: false, ...(body as object) }; workDone.set(work, body); }
      return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: JSON.stringify(body) });
    };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname.startsWith("/functions/v1/pin-login")) {
      const b = JSON.parse(req.postData() ?? "{}");
      if (b.pin === "2580") { const s = session(uid); return json({ access_token: s.access_token, refresh_token: s.refresh_token }); }
      return json({ error: "BAD" }, 401);
    }
    if (url.pathname.startsWith("/functions/v1/admin-users")) {
      adminUsersCalls.push(JSON.parse(req.postData() ?? "{}") as Row);
      return json(adminUsersReply.next.shift() ?? { ok: true });
    }
    if (url.pathname.startsWith("/auth/v1/token")) return json(session(uid));
    if (url.pathname.startsWith("/auth/v1/user")) return json(session(uid).user);
    if (url.pathname.startsWith("/auth/v1/logout")) return route.fulfill({ status: 204 });
    if (url.pathname.startsWith("/storage/v1/")) {
      const rest = url.pathname.replace("/storage/v1/", "");
      if (rest.startsWith("object/sign/") && req.method() === "POST") {
        const b = JSON.parse(req.postData() ?? "{}") as { paths?: string[] };
        return json((b.paths ?? []).map((p) => ({ path: p, signedURL: `/object/sign/maintenance/${p}?token=t`, error: null })));
      }
      if (rest.startsWith("object/sign/")) return route.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PNG });
      if (rest.startsWith("object/maintenance") && req.method() === "DELETE") {
        const b = JSON.parse(req.postData() ?? "{}") as { prefixes?: string[] };
        removed.push(...(b.prefixes ?? []));
        return json([]);
      }
      if (rest.startsWith("object/maintenance/") && req.method() === "POST") {
        const p = decodeURIComponent(rest.replace("object/maintenance/", ""));
        uploads.push(p);
        return json({ Key: `maintenance/${p}`, Id: "x" });
      }
      return route.fulfill({ status: 404 });
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      let fn = url.pathname.split("/").pop()!;
      try { rpcCalls.push({ fn, body: JSON.parse(req.postData() ?? "{}") }); } catch { /* not JSON */ }
      // migration 43 (tests/sql/99x checks the real function): the same work once, through the functions that existed before
      if (fn === "submit_work") {
        if (missingRpc.has(fn)) return json({ code: "PGRST202", message: `Could not find the function public.${fn}` }, 404);
        const { p } = rpcCalls[rpcCalls.length - 1].body as { p: { client_id: string; kind: string; body: Row } };
        if (workDone.has(p.client_id)) return json({ ...(workDone.get(p.client_id) as object), replayed: true });
        work = p.client_id;
        fn = { fault: "report_fault", repair: "add_repair", audit: "submit_asset_audit", periodic: "add_periodic_maintenance", checklist: "save_checklist_audit", faultnote: "update_fault", issue: "work_on_issue", fire: "report_fire_issue" }[p.kind]!;
        rpcCalls.push({ fn, body: p.kind === "faultnote" ? { p_fault: p.body.fault_id, p_status: p.body.status, p_note: p.body.note } : p.kind === "issue" ? { p_issue: p.body.issue_id, p_status: p.body.status, p_note: p.body.note }
          : { p: { client_id: p.client_id, ...p.body, ...(p.kind === "checklist" ? { submit: true } : {}) } } });
      }
      if (fn === "submit_inspection") return json({ id: "11111111-1111-1111-1111-111111111111", code: "INS-TEST-0001", overall: "warn", issues: [{ equipment: "p6", priority: "medium" }], replayed: false });
      if (["save_store_quantities", "admin_save_store"].includes(fn)) return json(fn === "save_store_quantities" ? 1 : null);   // tests/sql/99u checks the real functions
      if (rpcRefuse[fn]) return json({ code: "P0001", message: rpcRefuse[fn] }, 400);
      // migration 41 (tests/sql/99v checks the real functions)
      if (fn === "my_password_is_temporary") return json(tempPassword.on);
      if (fn === "save_settings") return json(1);
      if (fn === "admin_save_staff") return json("e2e00000-0000-4000-8000-000000000001");
      if (fn === "admin_delete_inspection" || fn === "log_event") return json(null);
      if (fn === "update_issue" || fn === "update_fault") return json(null, 204);
      // migration 39 (tests/sql/99t checks the real functions)
      if (["team_people", "my_fire_issues", "work_on_issue"].includes(fn) && missingRpc.has(fn)) return json({ code: "PGRST202", message: `Could not find the function public.${fn}` }, 404);
      if (fn === "team_people") {
        const me = me_(uid)!; const all = fx("staff") as Row[]; const tms = fx("team_members") as Row[]; const manage = me.role === "admin" || (permsOverride[who] ?? []).includes("team.manage");
        const seen = new Set<string>(); const candidates: Record<string, string[]> = {};
        for (const tm of fx("teams") as Row[]) {
          tms.filter((x) => x.team_id === tm.id).forEach((x) => seen.add(String(x.staff_id)));
          const cur = tms.filter((x) => x.team_id === tm.id && !x.left_at).map((x) => x.staff_id);
          candidates[String(tm.id)] = manage ? all.filter((s) => s.active && s.role !== "admin" && s.id !== me.id && !cur.includes(s.id)).map((s) => String(s.id)) : [];
          candidates[String(tm.id)].forEach((x) => seen.add(x));
        }
        return json({ candidates, people: Object.fromEntries(all.filter((s) => seen.has(String(s.id))).map((s) => [s.id, { name: s.full_name, role: s.role, active: s.active }])) });
      }
      if (["fire_branch", "report_fire_issue"].includes(fn) && missingRpc.has(fn)) return json({ code: "PGRST202", message: `Could not find the function public.${fn}` }, 404);
      if (fn === "fire_branch") {
        const store = String((rpcCalls[rpcCalls.length - 1].body as { p_store: string }).p_store);
        return json({ equipment: ["p6", "co2", "hc", "al"], issues: fireIssues[store] ?? [] });
      }
      if (fn === "report_fire_issue") {
        const { p } = rpcCalls[rpcCalls.length - 1].body as { p: Row & { store_code: string; photos: string[] } };
        const was = (fireIssues[p.store_code] ?? []).find((x) => x.id === p.issue_id && x.status !== "resolved");
        if (was) { was.seen_count = Number(was.seen_count) + 1; (was.events as Row[]).push({ id: 99, from_status: was.status, to_status: was.status, note: p.description, at: "2026-12-20T10:00:00+00:00", by: "Hany" }); return json({ id: was.id, code: was.issue_code, same: true }); }
        const row = { ...fireIssues.DS5[0], id: "f1000009-0000-4000-8000-000000000000", issue_code: "FIR-261220-NEW001", store_code: p.store_code, equipment: p.equipment, description: p.description, status: "open", priority: p.urgent ? "high" : "medium", seen_count: 1, assignee: null, events: [], photos: p.photos.map((path) => ({ path, slot: "report" })) };
        (fireIssues[p.store_code] ??= []).push(row); return json({ id: row.id, code: row.issue_code, same: false });
      }
      if (fn === "my_fire_issues") return json(myFireIssues[who] ?? []);
      if (fn === "work_on_issue") {
        const b = rpcCalls[rpcCalls.length - 1].body as { p_issue: string; p_status: string; p_note: string | null };
        const i = (myFireIssues[who] ?? []).find((x) => x.id === b.p_issue);
        if (!i) return json({ code: "P0001", message: "ISSUE_NOT_FOUND" }, 400);
        if (b.p_status === "resolved" && !b.p_note) return json({ code: "P0001", message: "RESOLUTION_NOTES_REQUIRED" }, 400);
        (i.events as Row[]).push({ id: (i.events as Row[]).length + 1, from_status: i.status, to_status: b.p_status, note: b.p_note, at: "2026-12-20T10:00:00+00:00", by: "Ayman" });
        i.status = b.p_status; if (b.p_status === "resolved") i.resolution_notes = b.p_note;
        return json(null, 204);
      }
      if (fn === "save_checklist_audit") {
        const p = (rpcCalls[rpcCalls.length - 1].body as { p: { submit?: boolean; create_fault?: boolean } }).p;
        // answers with the audit in the fixtures, so the app can open the saved audit
        return json({ id: "ca000001-0000-4000-8000-000000000000", code: "AU-261217-NEW01", status: p.submit ? "submitted" : "draft", result: p.submit ? (p.create_fault ? "fault" : "ok") : null,
          fault_id: null, fault_code: p.create_fault ? "RF-261217-NEW02" : null, replayed: false });
      }
      if (fn === "review_checklist_audit") {
        if (me_(uid)?.role !== "admin") return json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        const b = rpcCalls[rpcCalls.length - 1].body as { p_id: string; p_decision: string };
        return json({ id: b.p_id, status: b.p_decision === "approve" ? "approved" : "returned" });
      }
      if (fn === "save_audit_template") return json("7a000009-0000-4000-8000-000000000000");
      if (fn === "save_maintenance_plan") return me_(uid)?.role === "admin" ? json(null, 204) : json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
      if (fn === "delete_maintenance_plan") return me_(uid)?.role === "admin" ? json(true) : json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
      if (fn === "review_fault_close") {
        const b = rpcCalls[rpcCalls.length - 1].body as { p_fault: string; p_decision: string };
        return json({ id: b.p_fault, status: b.p_decision === "approve" ? "resolved" : "in_progress" });
      }
      if (fn === "store_impact" || fn === "admin_set_store_active") {
        if (me_(uid)?.role !== "admin") return json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        const code = String((rpcCalls[rpcCalls.length - 1].body as { p_store: string }).p_store);
        const st = (fx("stores") as Row[]).find((x) => x.store_code === code);
        const n = (t: string) => (fx(t) as Row[]).filter((x) => x.store_code === code).length;
        return json({ store_code: code, name: st?.name, active: fn === "admin_set_store_active" ? true : st?.active, assets: code === "DS99" ? 14 : n("assets"),
          assets_active: code === "DS99" ? 14 : n("assets"), faults: n("asset_faults"), faults_open: 0, maintenance: 0, audits: 0, inspections: 0, changed: fn === "admin_set_store_active" });
      }
      if (fn === "my_team") {
        const scope = maintScope(uid);
        return json((fx("staff") as Row[]).filter((x) => x.role === "refrigeration_tech" || x.role === "ac_tech")
          .filter((x) => !scope || (fx("zone_technicians") as Row[]).some((z) => z.staff_id === x.id))
          .map((x) => ({ staff_id: x.id, full_name: x.full_name, role: x.role, active: x.active, zones: ["Zone 1"] })));
      }
      if (fn === "admin_reset_settings") return json(4);
      // QR labels (migration 36): label data in the caller's scope, templates through RPCs
      if (fn === "label_data" || fn === "save_label_template" || fn === "archive_label_template" || fn === "set_label_default") {
        if (missingRpc.has(fn)) return json({ code: "PGRST202", message: `Could not find the function public.${fn}` }, 404);
        const me = me_(uid)!; const b = rpcCalls[rpcCalls.length - 1].body as Row;
        const perms = permsOverride[who] ?? (me.role === "custom" ? (fx("role_permissions") as Row[]).map((x) => String(x.permission)) : []);
        const need = fn === "label_data" ? "labels.print" : "labels.templates";
        if (me.role !== "admin" && !perms.includes(need)) return json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        if (fn !== "label_data") {
          if (String((b.p as Row)?.reason ?? "").trim().length < 3) return json({ code: "P0001", message: "REASON_REQUIRED" }, 400);
          if (fn === "save_label_template" && (b.p as Row)?.spec && ((b.p as Row).spec as Row).version !== 2) return json({ code: "P0001", message: "INVALID_LABEL_SPEC: version" }, 400);
          return json(fn === "save_label_template" ? (b.p as Row).id ?? "1b000009-0000-4000-8000-000000000000" : null);
        }
        const scope = me.role === "admin" ? null : maintScope(uid);
        const stores = fx("stores") as Row[]; const types = fx("asset_types") as Row[];
        const units = (fx("assets") as Row[]).filter((a) => a.active && (!b.p_store || a.store_code === b.p_store)
            && (!scope || (scope.stores.has(String(a.store_code)) && (!scope.category || a.category === scope.category))))
          .map((a) => ({ id: a.id, store_code: a.store_code, store_name: stores.find((x) => x.store_code === a.store_code)?.name ?? a.store_code, category: a.category,
            type_code: a.type_code, number: a.number, label: a.label, name: a.name ?? null,
            type_name_ar: types.find((x) => x.code === a.type_code)?.name_ar ?? null, type_name_en: types.find((x) => x.code === a.type_code)?.name_en ?? null,
            dept_name_ar: (fx("departments") as Row[]).find((x) => x.code === a.category)?.name_ar ?? null, dept_name_en: (fx("departments") as Row[]).find((x) => x.code === a.category)?.name_en ?? null }));
        return json({ resolver: (fx("label_settings") as Row[])[0].resolver_url, units });
      }
      // teams (migration 35): reason required; the database checks scope and leads
      if (fn === "save_team" || fn === "add_team_member" || fn === "remove_team_member") {
        const me = me_(uid)!; const b = rpcCalls[rpcCalls.length - 1].body as Row;
        if (String((b.p as Row)?.reason ?? "").trim().length < 3) return json({ code: "P0001", message: "REASON_REQUIRED" }, 400);
        if (me.role !== "admin" && !(permsOverride[who] ?? []).includes("team.manage")) return json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        return json(fn === "save_team" ? (b.p as Row).id ?? "7e000009-0000-4000-8000-000000000000" : fn === "add_team_member" ? 9 : null);
      }
      // roles, permissions and scopes (migration 33)
      if (fn === "my_access") {
        if (missingRpc.has(fn)) return json({ code: "PGRST202", message: "Could not find the function public.my_access" }, 404);
        const me = me_(uid)!;
        const over = permsOverride[who];
        if (over) return json({ role: me.role, perms: over, dynamic: true });
        const all = (fx("permissions") as Row[]).map((p) => String(p.code));
        const mine = me.role === "custom" ? (fx("role_permissions") as Row[]).map((x) => String(x.permission)) : me.role === "admin" ? all : BUILTIN[String(me.role)] ?? [];
        return json({ role: me.role, perms: mine, dynamic: me.role === "custom" });
      }
      if (["save_access_role", "set_staff_access", "access_preview", "access_check", "assign_fault", "eligible_assignees", "access_history"].includes(fn)) {
        const me = me_(uid)!; const b = rpcCalls[rpcCalls.length - 1].body as Record<string, unknown>;
        const adminOnly = ["save_access_role", "set_staff_access", "access_check", "access_history"].includes(fn);
        if (adminOnly && me.role !== "admin") return json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        if ((fn === "save_access_role" || fn === "set_staff_access") && String((b.p as Row)?.reason ?? "").trim().length < 3) return json({ code: "P0001", message: "REASON_REQUIRED" }, 400);
        if (fn === "save_access_role") return json({ id: (b.p as Row).id ?? "r00000e9-0000-4000-8000-000000000000", code: (b.p as Row).code });
        if (fn === "set_staff_access") return json({ staff_id: (b.p as Row).staff_id });
        if (fn === "assign_fault") return me.role === "admin" || me.role === "maintenance_manager" ? json({ id: b.p_fault, changed: true }) : json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        if (fn === "eligible_assignees") return json((fx("staff") as Row[]).filter((x) => x.role === "custom").map((x) => ({ staff_id: x.id, full_name: x.full_name, role: x.role })));
        if (fn === "access_check") return json({ allowed: true, reason: "role", role: "فني كهرباء", role_en: "Electrical technician" });
        if (fn === "access_preview") {
          const who = (fx("staff") as Row[]).find((x) => x.id === b.p_staff)!;
          const rp = new Set((fx("role_permissions") as Row[]).map((x) => String(x.permission)));
          return json({ staff: { id: who.id, full_name: who.full_name, role: who.role, active: who.active }, limits: [],
            roles: who.role === "custom" ? [{ id: "r00000e1-0000-4000-8000-000000000000", code: "electrical_tech", name_ar: "فني كهرباء", name_en: "Electrical technician", active: true }] : [],
            permissions: (fx("permissions") as Row[]).map((p) => {
              const builtin = (BUILTIN[String(who.role)] ?? []).includes(String(p.code)); const viaRole = who.role === "custom" && rp.has(String(p.code));
              return { ...p, builtin, user: null, user_scope: [], roles: viaRole ? [{ name_ar: "فني كهرباء", name_en: "Electrical technician", active: true, effect: "allow", scope: [] }] : [],
                effective: builtin || viaRole ? "allow" : "none" };
            }) });
        }
        return json(fx(fn));
      }
      if (fn === "report_fault") {
        const b = rpcCalls[rpcCalls.length - 1].body as { p?: { asset_id?: string } };
        const ac = (fx("assets") as Row[]).find((a) => a.id === b.p?.asset_id)?.type_code === "AC";
        return json({ id: "f0000001-0000-4000-8000-000000000000", code: ac ? "AC-261212-NEW01" : "RF-261212-NEW01", replayed: false, notified: ac ? 2 : 3 });
      }
      if (fn === "tech_performance") {
        if (me_(uid)?.role !== "admin" && me_(uid)?.role !== "maintenance_manager") return json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        if (missingRpc.has(fn)) return json({ code: "PGRST202", message: "Could not find the function public.tech_performance" }, 404);
        const b = rpcCalls[rpcCalls.length - 1].body as { p_from: string; p_to: string; p_category: string | null };
        if (b.p_from > b.p_to) return json({ code: "P0001", message: "INVALID_RANGE" }, 400);
        return json({ from: b.p_from, to: b.p_to, category: b.p_category, techs: techPerformance(b.p_category) });
      }
      if (fn === "add_repair") return json({ id: "m0000009-0000-4000-8000-000000000000", replayed: false });
      if (fn === "mark_notifications_read") return json(1);
      if (fn === "submit_asset_audit") return json({ id: "a1000009-0000-4000-8000-000000000000", replayed: false, week_start: "2026-12-12" });
      if (fn === "add_periodic_maintenance") return json({ id: "m0000010-0000-4000-8000-000000000000", replayed: false });
      if (fn === "capture_weekly_snapshots") return json(0);
      if (fn === "maint_dashboard") {
        if (me_(uid)?.role !== "admin") return json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        const b = rpcCalls[rpcCalls.length - 1].body;
        return json(maintDashboard((b.p_zone as string | null) ?? null, (b.p_category as string | null) ?? null));
      }
      if (fn === "save_dashboard_layout" || fn === "delete_dashboard_layout" || fn === "set_default_dashboard_layout") {
        const me = me_(uid)!; const b = rpcCalls[rpcCalls.length - 1].body as { p_id: string | null; p_name?: string; p_layout?: unknown; p_make_default?: boolean };
        const mine = dashViews.filter((v) => v.staff_id === me.id);
        const err = (m: string) => json({ code: "P0001", message: m }, 400);
        const setDefault = (id: string) => { for (const v of dashViews) if (v.staff_id === me.id) v.is_default = v.id === id; };
        if (fn === "delete_dashboard_layout") {
          const i = dashViews.findIndex((v) => v.id === b.p_id && v.staff_id === me.id); if (i < 0) return err("NOT_FOUND");
          const [gone] = dashViews.splice(i, 1); const rest = dashViews.filter((v) => v.staff_id === me.id);
          if (gone.is_default && rest[0]) rest[0].is_default = true;
          return json(null, 204);
        }
        if (fn === "set_default_dashboard_layout") { if (!mine.some((v) => v.id === b.p_id)) return err("NOT_FOUND"); setDefault(b.p_id!); return json(null, 204); }
        const name = String(b.p_name ?? "").trim();
        if (mine.some((v) => v.name === name && v.id !== b.p_id)) return err("NAME_TAKEN");
        let v = mine.find((x) => x.id === b.p_id);
        if (b.p_id && !v) return err("NOT_FOUND");
        if (!v) { v = { id: `d${String(dashViews.length + 1).padStart(7, "0")}-0000-4000-8000-000000000000`, staff_id: me.id, is_default: false, created_at: new Date().toISOString() }; dashViews.push(v); }
        Object.assign(v, { name, layout: b.p_layout, updated_at: new Date().toISOString() });
        if (b.p_make_default || !dashViews.some((x) => x.staff_id === me.id && x.is_default)) setDefault(String(v.id));
        return json(v.id);
      }
      if (fn === "notification_overview") {
        const me = (fx("staff") as Row[]).find((x) => x.auth_user_id === uid);
        return me?.role === "admin" ? json(fx(fn)) : json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
      }
      if (fn === "weekly_achievement") {
        const w = fx(fn) as { rows: Row[] }; const me = (fx("staff") as Row[]).find((x) => x.auth_user_id === uid);
        return json(me?.role === "admin" ? w : { ...w, rows: w.rows.filter((r) => r.staff_id === me?.id) });
      }
      // moving a unit (migration 37): reason, a different active branch, the admin or equipment.edit
      if (fn === "transfer_asset") {
        const me = me_(uid)!; const b = (rpcCalls[rpcCalls.length - 1].body as { p: Row }).p;
        if (me.role !== "admin" && !(permsOverride[who] ?? []).includes("equipment.edit")) return json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        if (String(b.reason ?? "").trim().length < 3) return json({ code: "P0001", message: "REASON_REQUIRED" }, 400);
        const a = (fx("assets") as Row[]).find((x) => x.id === b.asset_id);
        if (!a) return json({ code: "P0001", message: "ASSET_NOT_FOUND" }, 400);
        if (a.store_code === b.to_store) return json({ code: "P0001", message: "SAME_STORE" }, 400);
        const n = Number(b.number ?? a.number);
        return json({ id: a.id, store_code: b.to_store, number: n, label: `${a.type_code}-${n}` });
      }
      // deleting a branch that has records: the server asks for the typed confirmation first
      if (fn === "admin_delete_store") {
        if (me_(uid)?.role !== "admin") return json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
        return json((rpcCalls[rpcCalls.length - 1].body as Row).p_force ? { deleted: true } : { needs_force: true, inspections: 2, issues: 1 });
      }
      // equipment search and the paginated unit history (migration 38): same scope as the unit pages
      if (fn === "search_equipment" || fn === "asset_overview" || fn === "asset_timeline") {
        if (missingRpc.has(fn)) return json({ code: "PGRST202", message: `Could not find the function public.${fn}` }, 404);
        const b = rpcCalls[rpcCalls.length - 1].body as Row;
        const r = fn === "search_equipment" ? searchEquipment(uid, b.p as Row) : fn === "asset_overview" ? assetOverview(uid, String(b.p_asset)) : assetTimeline(uid, b.p as Row);
        return "error" in r ? json({ code: "P0001", message: r.error }, 400) : json(r);
      }
      // migration 42 (tests/sql/99w checks the real functions)
      if (["issue_assignees", "my_plan_types", "maintenance_plan_history"].includes(fn)) {
        if (missingRpc.has(fn)) return json({ code: "PGRST202", message: `Could not find the function public.${fn}` }, 404);
        if (fn === "my_plan_types") return json((fx("asset_types") as Row[]).filter((x) => x.kind === "type").map((x) => x.code));
        if (fn === "maintenance_plan_history") return json((fx("audit_logs") as Row[]).filter((x) => x.entity === "maintenance_plans" && x.entity_id === (rpcCalls[rpcCalls.length - 1].body as Row).p_type)
          .map((x) => ({ ...x, actor_name: (fx("staff") as Row[]).find((s) => s.id === x.actor_staff)?.full_name ?? null })));
        return json((fx("staff") as Row[]).filter((x) => x.active && ["admin", "technician"].includes(String(x.role))).map((x) => ({ staff_id: x.id, full_name: x.full_name, role: x.role, covers: x.role === "admin" })));
      }
      if (fn === "maintenance_due") {
        // same scope rule as the server: stores the user may see, and the user's discipline
        const scope = maintScope(uid); const cat = (rpcCalls[rpcCalls.length - 1].body.p_category as string | null) ?? null;
        return json((fx(fn) as Row[]).filter((r) => (!cat || r.category === cat) && (!scope || (scope.stores.has(String(r.store_code)) && (!scope.category || r.category === scope.category)))));
      }
      return json(fx(fn));
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.split("/").pop()!;
      if (missingTables.has(table)) return json({ code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` }, 404);
      if (req.method() !== "GET" && req.method() !== "HEAD") {   // HEAD = a count only
        let body: unknown = null; try { body = JSON.parse(req.postData() ?? "null"); } catch { /* not JSON */ }
        writes.push({ table, method: req.method(), body, query: url.search });
        // .select().single() after a write: answer with the row (a new one gets an id)
        if ((req.headers()["accept"] ?? "").includes("vnd.pgrst.object")) {
          const id = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "e2e00000-0000-4000-8000-000000000001";
          return json({ ...(body as Record<string, unknown>), id }, req.method() === "POST" ? 201 : 200);
        }
        // .update().select(): the changed rows come back
        if (req.method() === "PATCH" && (req.headers()["prefer"] ?? "").includes("return=representation")) return json([body]);
        return json(null, 201);
      }
      if (brokenTables.has(table)) return json({ code: "XX000", message: "internal error" }, 500);
      if (slowTables[table]) await new Promise((r) => setTimeout(r, slowTables[table]));
      let rows: Record<string, unknown>[] = [];
      if (table === "dashboard_layouts") rows = dashViews.filter((v) => v.staff_id === me_(uid)?.id).map((v) => ({ ...v }));   // RLS: own views
      else try { rows = fx(table); } catch { rows = []; }
      if (tableRows[table]) rows = tableRows[table];
      for (const c of missingColumns[table] ?? []) rows = rows.map(({ [c]: _drop, ...r }) => r);
      rows = applyFilters(rows, url.searchParams, uid, table);
      const total = rows.length;
      const offset = Number(url.searchParams.get("offset") ?? 0); const limit = Number(url.searchParams.get("limit") ?? 100000);
      rows = rows.slice(offset, offset + limit);
      const headers: Record<string, string> = { "content-range": `${offset}-${offset + rows.length - 1}/${total}`, "access-control-expose-headers": "content-range" };
      if ((req.headers()["accept"] ?? "").includes("vnd.pgrst.object")) return rows[0] ? json(rows[0], 200, headers) : json({ code: "PGRST116", message: "none" }, 406);
      return json(rows, 200, headers);
    }
    return route.fulfill({ status: 404 });
  });
}

export async function login(page: Page, who: keyof typeof USERS) {
  await mockSupabase(page, who);
  await page.goto("./");
  await page.getByLabel(/اسم المستخدم|Username/).fill(LOGIN[who]);
  await page.getByLabel(/كلمة المرور|Password/).fill("Test-password-123");
  await page.getByRole("button", { name: /تسجيل الدخول|Sign in/ }).click();
  // wait until signed in (the role's start page is showing), so a following page.goto cannot race the session save
  await page.locator("main h1").waitFor();
}

/** tap a control after bringing it to the middle of the screen. Phones have a docked bottom bar; WebKit does not scroll
 *  an element that is already (partly) on screen, so a button at the end of a form can sit under the bar. A person
 *  scrolls a little; the test does the same. */
export async function tap(l: Locator) {
  await l.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await l.click();
}

/** switch the interface language from the account sheet (language, appearance, PIN and sign-out live there) */
export async function setLang(page: Page, lang: "ar" | "en") {
  await page.getByTestId("account").click();
  await page.getByRole("dialog").getByRole("button", { name: lang === "en" ? "EN" : "ع", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** tech_performance: fixed figures for the three cold-chain technicians (the SQL tests check the real counting) */
function techPerformance(category: string | null) {
  const weeks = (r: number[]) => r.map((n, i) => ({ week_start: `2026-${i < 4 ? "10" : "11"}-${String(3 + 7 * (i % 4)).padStart(2, "0")}`, resolved: n, service: n + 1 }));
  const rows = [
    { name: "Karim", discipline: "refrigeration", zones: ["Zone 1"], resolved: 3, avg_hours: 5.5, started: 4, notes: 2, repairs: 3, service: 9, open_now: 1, oldest_open_days: 0, weeks: weeks([0, 1, 2, 0, 1, 3, 2, 3]) },
    { name: "Mostafa", discipline: "refrigeration", zones: ["Zone 2"], resolved: 0, avg_hours: null, started: 0, notes: 0, repairs: 0, service: 0, open_now: 0, oldest_open_days: null, weeks: weeks([0, 0, 0, 0, 0, 0, 0, 0]) },
    { name: "Walid", discipline: "ac", zones: ["Zone 1"], resolved: 1, avg_hours: 50, started: 1, notes: 0, repairs: 1, service: 1, open_now: 1, oldest_open_days: 2, weeks: weeks([0, 0, 0, 0, 0, 0, 1, 1]) },
  ];
  const staff = fx("staff") as Row[];
  return rows.filter((r) => !category || r.discipline === category)
    .map((r) => ({ staff_id: staff.find((s) => s.full_name === r.name)!.id, active: true, ...r }));
}

/* ── migration 38 stand-ins, built from the fixtures (tests/sql/99s checks the real functions) ── */
const inScope = (uid: string, a: Row) => { const sc = maintScope(uid); return !sc || (sc.stores.has(String(a.store_code)) && (!sc.category || a.category === sc.category)); };
const norm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
function searchEquipment(uid: string, p: Row): Row | { error: string } {
  const store = String(p.store ?? "").trim().toLowerCase(); const q = String(p.q ?? "").trim(); const ql = q.toLowerCase();
  const limit = Math.min(Math.max(Number(p.limit ?? 25), 1), 100); const offset = Math.max(Number(p.offset ?? 0), 0);
  if (q.length > 80 || store.length > 60) return { error: "INVALID_INPUT" };
  const stores = fx("stores") as Row[]; const types = fx("asset_types") as Row[]; const zones = fx("zones") as Row[]; const depts = fx("departments") as Row[];
  const faults = fx("asset_faults") as Row[];
  const exact = stores.some((s) => String(s.store_code).toLowerCase() === store);
  const prefix = !exact && stores.some((s) => String(s.store_code).toLowerCase().startsWith(store));
  const rows = (fx("assets") as Row[]).filter((a) => {
    const st = stores.find((s) => s.store_code === a.store_code); const ty = types.find((t) => t.code === a.type_code);
    const code = String(a.store_code).toLowerCase();
    if (store && !(exact ? code === store : prefix ? code.startsWith(store) : String(st?.name ?? "").toLowerCase().includes(store))) return false;
    if (p.type && a.type_code !== p.type) return false;
    if (p.dept && a.category !== p.dept) return false;
    if (p.active === "active" && !a.active) return false;
    if (p.active === "inactive" && a.active) return false;
    if (q && !(a.id === q || String(a.number) === q || String(a.label).toLowerCase().includes(ql) || (norm(q) && norm(a.label).includes(norm(q)))
      || String(a.name ?? "").toLowerCase().includes(ql) || String(a.serial_no ?? "").toLowerCase().includes(ql)
      || String(ty?.name_ar ?? "").includes(q) || String(ty?.name_en ?? "").toLowerCase().includes(ql))) return false;
    return inScope(uid, a);
  }).sort((x, y) => String(x.store_code).localeCompare(String(y.store_code)) || String(x.type_code).localeCompare(String(y.type_code)) || Number(x.number) - Number(y.number));
  return { total: rows.length, limit, offset, rows: rows.slice(offset, offset + limit).map((a) => {
    const st = stores.find((s) => s.store_code === a.store_code); const z = zones.find((x) => x.id === st?.zone_id);
    const ty = types.find((t) => t.code === a.type_code); const d = depts.find((x) => x.code === a.category);
    const fs = faults.filter((f) => f.asset_id === a.id);
    return { id: a.id, store_code: a.store_code, store_name: st?.name ?? a.store_code, store_active: st?.active ?? true, zone_code: z?.code ?? null, zone_ar: z?.name_ar ?? null, zone_en: z?.name_en ?? null,
      category: a.category, dept_ar: d?.name_ar ?? null, dept_en: d?.name_en ?? null, type_code: a.type_code, type_ar: ty?.name_ar ?? null, type_en: ty?.name_en ?? null,
      number: a.number, label: a.label, name: a.name ?? null, serial_no: a.serial_no ?? null, brand: null, model: null, active: a.active,
      open_faults: fs.filter((f) => f.status !== "resolved").length, last_fault_at: fs.map((f) => String(f.reported_at)).sort().pop() ?? null, can_history: true };
  }) };
}
/** the unit's records: the full-history fixture for FR-1 (a0000004), the fault tables for any other unit */
function unitRecords(id: string) {
  const full = fx("asset_history_full") as Row & { asset: Row; faults: Row[]; maintenance: Row[]; audits: Row[] };
  if (full.asset.id === id) return { faults: full.faults, maintenance: full.maintenance, audits: full.audits };
  const ev = fx("asset_fault_events") as Row[]; const ph = fx("asset_photos") as Row[];
  return { faults: (fx("asset_faults") as Row[]).filter((f) => f.asset_id === id).map((f) => ({ id: f.id, code: f.fault_code, description: f.description, status: f.status,
    store_code: f.store_code, reporter: f.reporter_name, reported_at: f.reported_at, resolved_at: f.resolved_at, resolution_notes: f.resolution_notes,
    photos: ph.filter((x) => x.record_kind === "fault" && x.record_id === f.id).map((x) => x.path),
    events: ev.filter((e) => e.fault_id === f.id).map((e) => ({ kind: e.kind, from: e.from_status, to: e.to_status, note: e.note, actor: e.actor_name, role: e.actor_role, at: e.at })) })),
    maintenance: [] as Row[], audits: [] as Row[] };
}
function unitOf(uid: string, id: string): Row | { error: string } {
  const a = (fx("assets") as Row[]).find((x) => x.id === id);
  if (!a) return { error: "ASSET_NOT_FOUND" };
  return inScope(uid, a) ? a : { error: "NOT_AUTHORIZED" };
}
const transfersOf = (id: string) => (missingTables.has("asset_transfers") ? [] : (fx("asset_transfers") as Row[]).filter((t) => t.asset_id === id));
const checklistsOf = (id: string) => (fx("checklist_audits") as Row[]).filter((c) => c.asset_id === id && c.status !== "draft");
function assetOverview(uid: string, id: string): Row | { error: string } {
  const a = unitOf(uid, id); if ("error" in a) return a as { error: string };
  const full = fx("asset_history_full") as Row & { asset: Row; stats: Row };
  const r = unitRecords(id); const st = (fx("stores") as Row[]).find((s) => s.store_code === a.store_code); const z = (fx("zones") as Row[]).find((x) => x.id === st?.zone_id);
  const ty = (fx("asset_types") as Row[]).find((t) => t.code === a.type_code);
  const due = full.asset.id === id ? full.due : (fx("maintenance_due") as Row[]).find((d) => d.asset_id === id) ?? null;
  const stats = full.asset.id === id ? full.stats : { faults: r.faults.length, open: r.faults.filter((f) => f.status !== "resolved").length, resolved: r.faults.filter((f) => f.status === "resolved").length,
    repeats_30d: 0, avg_days_between: null, avg_resolution_hours: null, last_fault_at: r.faults.map((f) => String(f.reported_at)).sort().pop() ?? null, repairs: 0, periodic: 0 };
  return { asset: a, type: ty ? { name_ar: ty.name_ar, name_en: ty.name_en } : null,
    store: st ? { store_code: st.store_code, name: st.name, zone_code: z?.code ?? null, zone_ar: z?.name_ar ?? null, zone_en: z?.name_en ?? null } : null,
    technicians: full.asset.id === id ? full.technicians : [], stats, due,
    counts: { fault: r.faults.length, maintenance: r.maintenance.filter((m) => !m.fault_id).length, audit: r.audits.length, checklist: checklistsOf(id).length, transfer: transfersOf(id).length } };
}
function assetTimeline(uid: string, p: Row): Row | { error: string } {
  const id = String(p.asset); const a = unitOf(uid, id); if ("error" in a) return a as { error: string };
  const kinds = (p.kinds as string[] | undefined) ?? ["fault", "maintenance", "audit", "checklist", "transfer"]; const fst = String(p.fault_status ?? "all");
  const limit = Math.min(Math.max(Number(p.limit ?? 20), 1), 50);
  const r = unitRecords(id);
  const sorted = [...r.faults].sort((x, y) => String(x.reported_at).localeCompare(String(y.reported_at)));
  const gap = (f: Row) => { const i = sorted.indexOf(f); return i > 0 ? (Date.parse(String(f.reported_at)) - Date.parse(String(sorted[i - 1].reported_at))) / 86400_000 : null; };
  const staffName = (sid: unknown) => (fx("staff") as Row[]).find((x) => x.id === sid)?.full_name ?? null;
  const raw = fx("asset_faults") as Row[];
  let e: { kind: string; at: string; rid: string; data: Row }[] = [];
  if (kinds.includes("fault")) e.push(...r.faults.map((f) => {
    const g = gap(f); const row = raw.find((x) => x.id === f.id) ?? {};
    return { kind: "fault", at: String(f.reported_at), rid: String(f.id), data: { ...f, asset_label: a.label, recurring: g !== null && g <= 30, gap_days: g === null ? null : Math.round(g * 10) / 10,
      assigned_to: staffName(row.assigned_to), assigned_at: row.assigned_at ?? null, assigned_by: staffName(row.assigned_by), close_requested_at: row.close_requested_at ?? null,
      approver: row.approver_name ?? null, approved_at: row.approved_at ?? null, resolved_by: staffName(row.resolved_by), source_audit_id: null,
      repairs: r.maintenance.filter((m) => m.fault_id === f.id) } };
  }).filter((x) => fst === "all" || (fst === "open" ? x.data.status !== "resolved" : fst === "resolved" ? x.data.status === "resolved" : x.data.recurring)));
  if (fst === "all") {
    if (kinds.includes("maintenance")) e.push(...r.maintenance.filter((m) => !m.fault_id).map((m) => ({ kind: "maintenance", at: String(m.at), rid: String(m.id), data: { ...m, store_code: a.store_code } })));
    if (kinds.includes("audit")) e.push(...r.audits.map((x) => ({ kind: "audit", at: String(x.at), rid: String(x.id), data: { ...x, store_code: a.store_code } })));
    if (kinds.includes("checklist")) e.push(...checklistsOf(id).map((c) => ({ kind: "checklist", at: String(c.submitted_at ?? c.started_at), rid: String(c.id), data: { id: c.id, code: c.audit_code,
      template_ar: c.template_name_ar, template_en: c.template_name_en, status: c.status, result: c.result, by: c.performer_name, at: c.submitted_at ?? c.started_at,
      reviewer: c.reviewer_name ?? null, reviewed_at: c.reviewed_at ?? null, fault_id: c.fault_id ?? null, store_code: c.store_code } })));
    if (kinds.includes("transfer")) e.push(...transfersOf(id).map((t) => ({ kind: "transfer", at: String(t.moved_at), rid: `t${t.id}`, data: { ...t, at: t.moved_at, by: staffName(t.moved_by) } })));
  }
  e.sort((x, y) => Date.parse(y.at) - Date.parse(x.at) || y.rid.localeCompare(x.rid));
  if (p.before_at) e = e.filter((x) => Date.parse(x.at) < Date.parse(String(p.before_at)) || (Date.parse(x.at) === Date.parse(String(p.before_at)) && x.rid < String(p.before_id)));
  const page = e.slice(0, limit); const more = e.length > limit;
  return { entries: page, has_more: more, next: more ? { before_at: page[page.length - 1].at, before_id: page[page.length - 1].rid } : null };
}

/** removes what the device keeps for opening without internet (src/lib/deviceCache.ts), as after a day or on a new device */
export const forgetCopy = (page: Page) => page.evaluate(() => new Promise<void>((ok) => {
  const o = indexedDB.open("keyval-store"); o.onsuccess = () => {
    const s = o.result.transaction("keyval", "readwrite").objectStore("keyval"); const q = s.getAllKeys();
    q.onsuccess = () => { q.result.filter((k) => /^off(q:|staff)/.test(String(k))).forEach((k) => s.delete(k)); s.transaction.oncomplete = () => { o.result.close(); ok(); }; };
  };
}));

/** On a phone the lists of a filter are behind one button: open it. On a wide screen they are always in view. */
export async function openFilters(page: Page) {
  await page.locator(".fbox-btn").first().waitFor({ state: "attached" });
  const b = page.locator('.fbox-btn[aria-expanded="false"]:visible').first();
  if (await b.count()) await b.click();
}
