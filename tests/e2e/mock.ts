import type { Page, Route } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/* Deterministic Supabase stand-in for UI tests. Fixtures are exported from a database
   built with the real migrations (see docs/TEST_REPORT.md). RLS itself is tested in tests/sql. */
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures");
const fx = (n: string) => JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), "utf8"));

export const USERS = {
  admin: "00000000-0000-0000-0000-00000000000a",
  tech: "00000000-0000-0000-0000-000000000002",
  bm: "00000000-0000-0000-0000-0000000000b1",
  rf: "00000000-0000-0000-0000-0000000000c1",
  ac: "00000000-0000-0000-0000-0000000000d1",
};
const LOGIN: Record<keyof typeof USERS, string> = { admin: "admin01", tech: "tech002", bm: "bm1", rf: "rf1", ac: "ac1" };
type Row = Record<string, unknown>;

/** Same rule as public.can_access_assets(): which stores / categories a maintenance user may see. */
function maintScope(uid: string): { stores: Set<string>; category: string | null } | null {
  const me = (fx("staff") as Row[]).find((s) => s.auth_user_id === uid);
  if (!me || me.role === "admin" || me.role === "technician") return null;
  if (me.role === "branch_manager") return { stores: new Set(me.branch_code ? [String(me.branch_code)] : []), category: null };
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
    else if (["assets", "asset_faults", "asset_maintenance", "asset_audits"].includes(table))
      out = out.filter((r) => scope.stores.has(String(r.store_code)) && (!scope.category || r.category === undefined || r.category === scope.category));
    else if (!["zones", "app_settings", "equipment_types", "notifications", "asset_fault_events", "asset_photos", "maintenance_plans"].includes(table)) out = [];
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
      if (fn === "report_fault") return json({ id: "f0000001-0000-4000-8000-000000000000", code: "RF-261212-NEW01", replayed: false, notified: 3 });
      if (fn === "add_repair") return json({ id: "m0000009-0000-4000-8000-000000000000", replayed: false });
      if (fn === "mark_notifications_read") return json(1);
      if (fn === "submit_asset_audit") return json({ id: "a1000009-0000-4000-8000-000000000000", replayed: false, week_start: "2026-12-12" });
      if (fn === "add_periodic_maintenance") return json({ id: "m0000010-0000-4000-8000-000000000000", replayed: false });
      if (fn === "capture_weekly_snapshots") return json(0);
      if (fn === "notification_overview") {
        const me = (fx("staff") as Row[]).find((x) => x.auth_user_id === uid);
        return me?.role === "admin" ? json(fx(fn)) : json({ code: "P0001", message: "NOT_AUTHORIZED" }, 400);
      }
      if (fn === "weekly_achievement") {
        const w = fx(fn) as { rows: Row[] }; const me = (fx("staff") as Row[]).find((x) => x.auth_user_id === uid);
        return json(me?.role === "admin" ? w : { ...w, rows: w.rows.filter((r) => r.staff_id === me?.id) });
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
      if (req.method() !== "GET") {
        let body: unknown = null; try { body = JSON.parse(req.postData() ?? "null"); } catch { /* not JSON */ }
        writes.push({ table, method: req.method(), body, query: url.search });
        return json(null, 201);
      }
      let rows: Record<string, unknown>[] = [];
      try { rows = fx(table); } catch { rows = []; }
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
