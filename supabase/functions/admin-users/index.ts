// admin-users — the only place the service-role key is used.
// Actions (admin only): create_login, reset_password, set_active, delete, sign_out_everywhere.
// The service-role key is injected by Supabase at runtime (SUPABASE_SERVICE_ROLE_KEY); it never reaches the app.
import { createClient } from "jsr:@supabase/supabase-js@2.45.4";

const LOGIN_DOMAIN = Deno.env.get("LOGIN_DOMAIN") ?? "fs.local";
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim());

function cors(origin: string | null) {
  const allow = ALLOWED_ORIGINS.includes("*") ? "*" : (origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]);
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "Content-Type": "application/json" } });
}

const USERNAME = /^[a-z0-9._-]{3,32}$/;
function strongPassword(p: unknown): p is string {
  return typeof p === "string" && p.length >= 10 && p.length <= 72 && /[A-Za-z]/.test(p) && /\d/.test(p);
}
const tooLong = (p: unknown) => typeof p === "string" && p.length > 72;

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405, origin);

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // 1. who is calling?
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who, error: whoErr } = await service.auth.getUser(jwt);
  if (whoErr || !who?.user) return json({ error: "NOT_AUTHENTICATED" }, 401, origin);
  const { data: caller } = await service.from("staff").select("id, role, active").eq("auth_user_id", who.user.id).maybeSingle();
  if (!caller || !caller.active || caller.role !== "admin") return json({ error: "NOT_AUTHORIZED" }, 403, origin);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "INVALID_JSON" }, 400, origin); }
  const action = String(body.action ?? "");
  const staffId = String(body.staff_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(staffId)) return json({ error: "INVALID_STAFF_ID" }, 400, origin);

  const { data: target } = await service.from("staff").select("id, username, full_name, role, active, auth_user_id").eq("id", staffId).maybeSingle();
  if (!target) return json({ error: "STAFF_NOT_FOUND" }, 404, origin);

  // End every session of the target login (refresh tokens). Access tokens still expire on their own (≤ 1 h),
  // but every table/RPC also checks staff.active, so a deactivated user loses access at once.
  const endSessions = async (authId: string | null) => {
    if (!authId) return 0;
    const { data, error } = await service.rpc("revoke_user_sessions", { p_user: authId });
    return error ? -1 : Number(data ?? 0);
  };
  // the database keeps the "temporary password" mark where the user cannot edit it (migration 41); an older database answers with an error, which is ignored
  const markTemporary = () => service.rpc("mark_temporary_password", { p_staff: target.id });
  // Sign-in service errors are returned to the admin: staff.active already closes the data, the login itself is a second lock.
  const setBlocked = async (authId: string, blocked: boolean) => {
    try {
      const { error } = await service.auth.admin.updateUserById(authId, { ban_duration: blocked ? "876000h" : "none" });
      if (error) console.error("admin-users ban", error.message);
      return !error;
    } catch (e) { console.error("admin-users ban", e); return false; }
  };
  // Records that keep this person's id: deleting them would empty the link (weekly archive and teams are refused by the database).
  const HISTORY: [string, string][] = [
    ["inspections", "tech_id"], ["issues", "created_by"], ["issues", "assigned_to"], ["issues", "resolved_by"], ["issue_events", "actor_id"],
    ["asset_faults", "reported_by"], ["asset_faults", "assigned_to"], ["asset_faults", "resolved_by"], ["asset_faults", "approved_by"], ["asset_fault_events", "actor_id"],
    ["asset_maintenance", "performed_by"], ["asset_audits", "performed_by"], ["checklist_audits", "performed_by"], ["checklist_audits", "reviewed_by"],
    ["asset_transfers", "moved_by"],
  ];
  const audit = (act: string, detail: Record<string, unknown>) =>
    service.from("audit_logs").insert({ actor_auth: who.user.id, actor_staff: caller.id, action: act, entity: "auth", entity_id: target.id, detail });

  try {
    if (action === "create_login") {
      const username = String(body.username ?? target.username ?? "").toLowerCase().trim();
      if (!USERNAME.test(username)) return json({ error: "INVALID_USERNAME" }, 400, origin);
      if (tooLong(body.password)) return json({ error: "PASSWORD_TOO_LONG" }, 400, origin);
      if (!strongPassword(body.password)) return json({ error: "WEAK_PASSWORD" }, 400, origin);
      if (target.auth_user_id) return json({ error: "LOGIN_EXISTS" }, 409, origin);
      const { data: dup } = await service.from("staff").select("id").eq("username", username).neq("id", target.id).maybeSingle();
      if (dup) return json({ error: "USERNAME_TAKEN" }, 409, origin);
      const { data: created, error } = await service.auth.admin.createUser({
        email: `${username}@${LOGIN_DOMAIN}`, password: body.password, email_confirm: true,
        user_metadata: { staff_id: target.id, must_change_password: true },
      });
      if (error || !created.user) {
        const exists = (error as { code?: string } | null)?.code === "email_exists" || /already (been )?registered|already exists/i.test(error?.message ?? "");
        return json({ error: exists ? "EMAIL_EXISTS" : "CREATE_FAILED", detail: error?.message }, exists ? 409 : 400, origin);
      }
      const { error: linkErr } = await service.from("staff").update({ auth_user_id: created.user.id, username }).eq("id", target.id);
      if (linkErr) {
        await service.auth.admin.deleteUser(created.user.id);
        console.error("admin-users link", linkErr);
        return json({ error: "LINK_FAILED", detail: linkErr.message }, 500, origin);
      }
      await markTemporary();
      await audit("create_login", { username });
      return json({ ok: true, username }, 200, origin);
    }

    if (action === "reset_password") {
      if (!target.auth_user_id) return json({ error: "NO_LOGIN" }, 400, origin);
      if (tooLong(body.password)) return json({ error: "PASSWORD_TOO_LONG" }, 400, origin);
      if (!strongPassword(body.password)) return json({ error: "WEAK_PASSWORD" }, 400, origin);
      const { error } = await service.auth.admin.updateUserById(target.auth_user_id, {
        password: body.password, user_metadata: { staff_id: target.id, must_change_password: true },
      });
      if (error) return json({ error: "RESET_FAILED", detail: error.message }, 400, origin);
      await markTemporary();
      const ended = await endSessions(target.auth_user_id);
      await audit("reset_password", { sessions_ended: ended });
      return json(ended < 0 ? { ok: true, warning: "SESSIONS_NOT_ENDED" } : { ok: true }, 200, origin);
    }

    if (action === "set_active") {
      const active = body.active === true;
      if (target.id === caller.id && !active) return json({ error: "CANNOT_DISABLE_SELF" }, 400, origin);
      const { error } = await service.from("staff").update({ active }).eq("id", target.id);
      if (error) return json({ error: ["LAST_ADMIN", "PHONE_TAKEN", "ZONE_TECH_LIMIT"].find((c) => error.message.includes(c)) ?? "UPDATE_FAILED" }, 400, origin);
      const loginOk = target.auth_user_id ? await setBlocked(target.auth_user_id, !active) : true;
      const ended = active ? 0 : await endSessions(target.auth_user_id);
      await audit(active ? "activate_user" : "deactivate_user", { ...(active ? {} : { sessions_ended: ended }), ...(loginOk ? {} : { login_change_failed: true }) });
      // the status is saved either way; "warning" says what is still open (older app versions ignore it)
      const warning = !loginOk ? (active ? "LOGIN_STILL_BLOCKED" : "LOGIN_NOT_BLOCKED") : ended < 0 ? "SESSIONS_NOT_ENDED" : null;
      return json(warning ? { ok: true, warning } : { ok: true }, 200, origin);
    }

    if (action === "delete") {
      if (target.id === caller.id) return json({ error: "CANNOT_DELETE_SELF" }, 400, origin);
      const found = await Promise.all(HISTORY.map(([table, col]) => service.from(table).select("id").eq(col, target.id).limit(1)));
      if (found.some((r) => (r.data?.length ?? 0) > 0)) return json({ error: "HAS_HISTORY" }, 409, origin);
      // a check that failed is not "no history"
      const failed = found.find((r) => r.error);
      if (failed) { console.error("admin-users history", failed.error); return json({ error: "DELETE_FAILED" }, 500, origin); }
      if (target.role === "admin") {
        const { count: admins } = await service.from("staff").select("id", { count: "exact", head: true }).eq("role", "admin").eq("active", true).neq("id", target.id);
        if ((admins ?? 0) === 0) return json({ error: "LAST_ADMIN" }, 400, origin);
      }
      // the branches are released by the database itself (ON DELETE SET NULL), only when the delete succeeds
      const { error } = await service.from("staff").delete().eq("id", target.id);
      if (error) return json({ error: error.code === "23503" ? "HAS_HISTORY" : "DELETE_FAILED" }, 400, origin);
      if (target.auth_user_id) { await endSessions(target.auth_user_id); await service.auth.admin.deleteUser(target.auth_user_id).catch(() => undefined); }
      await audit("delete_user", { name: target.full_name });
      return json({ ok: true }, 200, origin);
    }

    if (action === "sign_out_everywhere") {
      if (!target.auth_user_id) return json({ error: "NO_LOGIN" }, 400, origin);
      const ended = await endSessions(target.auth_user_id);
      await audit("sign_out_everywhere", { sessions_ended: ended });
      return json({ ok: ended >= 0, sessions_ended: ended }, ended >= 0 ? 200 : 500, origin);
    }

    return json({ error: "UNKNOWN_ACTION" }, 400, origin);
  } catch (e) {
    console.error("admin-users", action, e);
    return json({ error: "SERVER_ERROR" }, 500, origin);
  }
});
