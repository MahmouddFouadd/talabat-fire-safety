import fs from "node:fs";
import path from "node:path";
import { transformWithEsbuild } from "vite";
import { beforeAll, describe, expect, it, vi } from "vitest";

/* Runs the real admin-users function with a stand-in for the Supabase client. */
type Rows = Record<string, Record<string, unknown>[]>;
type Handler = (r: Request) => Promise<Response>;
const T = "00000000-0000-4000-8000-000000000001"; const A = "00000000-0000-4000-8000-00000000000a";
let code = "";
beforeAll(async () => {
  const src = fs.readFileSync(path.resolve("supabase/functions/admin-users/index.ts"), "utf8").replace(/^import .*$/m, "");
  code = (await transformWithEsbuild(src, "admin-users.ts")).code;
});
async function call(body: object, o: { rows?: Rows; failTables?: string[]; ban?: "error" | "throw"; revoke?: boolean } = {}) {
  const rows: Rows = { staff: [{ id: A, role: "admin", active: true, auth_user_id: "ua" }, { id: T, role: "technician", active: true, auth_user_id: "ut", full_name: "Tech" }], ...o.rows };
  const did: string[] = []; const audits: Record<string, unknown>[] = [];
  const from = (table: string) => {
    let list = rows[table] ?? []; let op = "select";
    const b: Record<string, unknown> = {};
    const res = () => (o.failTables?.includes(table) ? { data: null, error: { message: "x" } } : { data: list, error: null, count: list.length });
    const chain = (f: (...a: never[]) => void) => (...a: never[]) => { f(...a); return b; };
    Object.assign(b, {
      select: chain(() => {}), limit: chain(() => {}), eq: chain((k: string, v: unknown) => { list = list.filter((r) => r[k] === v); }), neq: chain((k: string, v: unknown) => { list = list.filter((r) => r[k] !== v); }),
      update: chain((v: object) => { op = `update ${JSON.stringify(v)}`; }), delete: chain(() => { op = "delete"; }), insert: chain((v: Record<string, unknown>) => { audits.push(v); }),
      maybeSingle: async () => ({ data: list[0] ?? null }),
      then: (ok: (v: unknown) => void) => { if (op !== "select") did.push(`${table} ${op}`); ok(res()); },
    });
    return b;
  };
  const client = { from, rpc: async () => (o.revoke === false ? { data: null, error: { message: "x" } } : { data: 1, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: "ua" } } }), admin: { deleteUser: async () => ({}), updateUserById: async () => { if (o.ban === "throw") throw new Error("down"); return { error: o.ban === "error" ? { message: "down" } : null }; } } } };
  let handler!: Handler;
  new Function("Deno", "createClient", code)({ env: { get: () => "x" }, serve: (h: Handler) => { handler = h; } }, () => client);
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const r = await handler(new Request("http://x/", { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ staff_id: T, ...body }) }));
  quiet.mockRestore();
  return { status: r.status, body: await r.json() as Record<string, unknown>, did, audits };
}

describe("admin-users: switching a user off", () => {
  it("answers as before when everything worked", async () => {
    expect((await call({ action: "set_active", active: false })).body).toEqual({ ok: true });
    expect((await call({ action: "set_active", active: true })).body).toEqual({ ok: true });
  });
  it("saves the status and says so when the login was not blocked", async () => {
    for (const ban of ["error", "throw"] as const) {
      const r = await call({ action: "set_active", active: false }, { ban });
      expect(r.status).toBe(200); expect(r.body).toEqual({ ok: true, warning: "LOGIN_NOT_BLOCKED" });
      expect(r.did).toEqual(['staff update {"active":false}']); expect(r.audits[0].detail).toMatchObject({ login_change_failed: true });
    }
    expect((await call({ action: "set_active", active: true }, { ban: "error" })).body).toEqual({ ok: true, warning: "LOGIN_STILL_BLOCKED" });
  });
  it("says when open sessions could not be ended", async () => {
    expect((await call({ action: "set_active", active: false }, { revoke: false })).body).toEqual({ ok: true, warning: "SESSIONS_NOT_ENDED" });
    expect((await call({ action: "reset_password", password: "abcdefghi1" }, { revoke: false })).body).toEqual({ ok: true, warning: "SESSIONS_NOT_ENDED" });
  });
});
describe("admin-users: deleting a user", () => {
  it("is refused with a fault report, a repair or an inspection, and when a check failed", async () => {
    for (const [table, col] of [["inspections", "tech_id"], ["asset_faults", "reported_by"], ["asset_maintenance", "performed_by"], ["issues", "assigned_to"]]) {
      const r = await call({ action: "delete" }, { rows: { [table]: [{ id: "1", [col]: T }] } });
      expect(r.status).toBe(409); expect(r.body).toEqual({ error: "HAS_HISTORY" }); expect(r.did).toEqual([]);
    }
    const f = await call({ action: "delete" }, { failTables: ["asset_faults"] });
    expect(f.body).toEqual({ error: "DELETE_FAILED" }); expect(f.did).toEqual([]);
  });
  it("works for a user without records", async () => {
    const r = await call({ action: "delete" }, { rows: { asset_faults: [{ id: "1", reported_by: A }] } });
    expect(r.body).toEqual({ ok: true }); expect(r.did).toEqual(["staff delete"]);
  });
});
it("admin-users: a password over 72 characters has its own answer", async () => {
  expect((await call({ action: "reset_password", password: "a1".repeat(40) })).body).toEqual({ error: "PASSWORD_TOO_LONG" });
  expect((await call({ action: "reset_password", password: "short1" })).body).toEqual({ error: "WEAK_PASSWORD" });
});
