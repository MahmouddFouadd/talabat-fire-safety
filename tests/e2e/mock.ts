import type { Page, Route } from "@playwright/test";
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
/** RPCs to answer as missing (PGRST202), to emulate a database where a migration is not applied yet */
export const missingRpc = new Set<string>();
/** tables that do not exist yet (a migration not applied): reads answer PGRST205 */
export const missingTables = new Set<string>();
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
  const f = (fx("asset_faults") as Row[]).filter((x) => (!zone || x.zone_id === zone) && (!category || catOf(x) === category));
  const d = (fx("maintenance_due") as Row[]).filter((x) => (!zone || x.zone_id === zone) && (!category || x.category === category));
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
    due[c] = { units: l.length, ...Object.fromEntries(["ok", "due", "overdue", "no_plan"].map((k) => [k, l.filter((x) => x.status === k).length])) };
  }
  const notes = fx("notifications") as Row[];
  const unread24 = notes.filter((n) => !n.read_at && ts(n.created_at) < now - day);
  return {
    category, week: { week_start: "2026-12-12", week_end: "2026-12-18", by_category: byCategory },
    faults: { open: f.filter((x) => x.status === "open").length, in_progress: f.filter((x) => x.status === "in_progress").length,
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
      "audit_templates", "checklist_audit_events"].includes(table)) out = [];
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
    if (["select", "order", "limit", "offset"].includes(k) || k.includes(".")) continue;
    const [op, ...restParts] = v.split("."); const rest = restParts.join(".");
    out = out.filter((r) => {
      const x = r[k];
      switch (op) {
        case "eq": return String(x) === rest;
        case "neq": return String(x) !== rest;
        case "gte": return String(x) >= rest;
        case "lte": return String(x) <= rest;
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
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

export async function mockSupabase(page: Page, who: keyof typeof USERS) {
  const uid = USERS[who];
  electrical = who === "el" || pendingElectrical; pendingElectrical = false;
  deptSettings = pendingDeptSettings; pendingDeptSettings = false;
  await page.route(/supabase\.co\//, async (route: Route) => {
    const req = route.request(); const url = new URL(req.url());
    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
      route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname.startsWith("/functions/v1/pin-login")) {
      const b = JSON.parse(req.postData() ?? "{}");
      if (b.pin === "2580") { const s = session(uid); return json({ access_token: s.access_token, refresh_token: s.refresh_token }); }
      return json({ error: "BAD" }, 401);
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
      const fn = url.pathname.split("/").pop()!;
      try { rpcCalls.push({ fn, body: JSON.parse(req.postData() ?? "{}") }); } catch { /* not JSON */ }
      if (fn === "submit_inspection") return json({ id: "11111111-1111-1111-1111-111111111111", code: "INS-TEST-0001", overall: "warn", issues: [{ equipment: "p6", priority: "medium" }], replayed: false });
      if (fn === "update_issue" || fn === "update_fault") return json(null, 204);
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
        if (fn === "access_check") return json({ allowed: true, reason: "role", role: "فني كهرباء" });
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
      if (req.method() !== "GET") {
        let body: unknown = null; try { body = JSON.parse(req.postData() ?? "null"); } catch { /* not JSON */ }
        writes.push({ table, method: req.method(), body, query: url.search });
        // .select().single() after a write: answer with the row (a new one gets an id)
        if ((req.headers()["accept"] ?? "").includes("vnd.pgrst.object")) {
          const id = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "e2e00000-0000-4000-8000-000000000001";
          return json({ ...(body as Record<string, unknown>), id }, req.method() === "POST" ? 201 : 200);
        }
        return json(null, 201);
      }
      if (slowTables[table]) await new Promise((r) => setTimeout(r, slowTables[table]));
      let rows: Record<string, unknown>[] = [];
      if (table === "dashboard_layouts") rows = dashViews.filter((v) => v.staff_id === me_(uid)?.id).map((v) => ({ ...v }));   // RLS: own views
      else try { rows = fx(table); } catch { rows = []; }
      for (const c of missingColumns[table] ?? []) rows = rows.map(({ [c]: _drop, ...r }) => r);
      rows = applyFilters(rows, url.searchParams, uid, table);
      const total = rows.length;
      const offset = Number(url.searchParams.get("offset") ?? 0); const limit = Number(url.searchParams.get("limit") ?? 100000);
      rows = rows.slice(offset, offset + limit);
      const headers: Record<string, string> = { "content-range": `${offset}-${offset + rows.length - 1}/${total}` };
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
