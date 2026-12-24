import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { extraDue, extraFaults, login, missingRpc, permsOverride, rpcCalls, setLang, tap, withDeptSettings, writes } from "./mock";

/* Work-flow fixes (migration 42). The database side is tests/sql/99w. */
type Row = Record<string, unknown>;
const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" };
const fx = (n: string) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), "utf8")) as Row[];
/** answers one table or RPC with these rows; writes and preflights go to the ordinary mock */
const answer = (page: Page, url: RegExp, body: unknown, status = 200) => page.route(url, (r) => r.request().method() === "OPTIONS" || (r.request().method() !== "GET" && !url.source.startsWith("rpc")) ? r.fallback()
  : r.fulfill({ status, contentType: "application/json", headers: { ...cors, ...(Array.isArray(body) ? { "content-range": `0-${body.length - 1}/${body.length}` } : {}) }, body: JSON.stringify(body) }));
const go = async (page: Page, hash: string) => { await page.evaluate((h) => { location.hash = h; }, hash); };
const F1 = "f0000001-0000-4000-8000-000000000000"; const ARABIC = /[\u0600-\u06FF]/;

test.beforeEach(({}, info) => {   // eslint-disable-line no-empty-pattern
  test.skip(!["desktop-1440", "android-pixel7"].includes(info.project.name), "one phone and one desktop are enough");
  rpcCalls.length = 0; writes.length = 0; extraFaults.length = 0; extraDue.length = 0; missingRpc.clear();
  for (const k of Object.keys(permsOverride)) delete permsOverride[k as keyof typeof permsOverride];
});

test("dashboard: faults waiting for closing approval and units whose plan is not approved are shown and open their list", async ({ page }) => {
  extraFaults.push({ ...fx("asset_faults")[0], id: "x1", status: "pending_close" });
  extraDue.push({ ...fx("maintenance_due").find((x) => x.category === "refrigeration")!, asset_id: "x2", status: "unapproved" });
  await login(page, "admin"); await go(page, "#/admin?dept=refrigeration");
  const kpi = page.locator("main button.kpi, main .kpi").filter({ hasText: "مستني اعتماد الإغلاق" });
  await expect(kpi.locator(".val")).toHaveText(/^(2|٢)$/);   // one in the fixtures and this one
  const pill = page.getByTestId("due-refrigeration").locator('a[href*="status=unapproved"]');
  await expect(pill).toContainText(/1|١/);
  await tap(kpi); await expect(page).toHaveURL(/#\/faults\?.*status=pending_close/);
});

test("fire issue: only admins and fire technicians can be chosen, with who covers the branch", async ({ page }) => {
  const staff = fx("staff"); const id = (r: string) => String(staff.find((s) => s.role === r && s.active)!.id);
  await login(page, "admin");
  await answer(page, /rpc\/issue_assignees/, [{ staff_id: id("technician"), full_name: "Ayman", role: "technician", covers: true }, { staff_id: id("admin"), full_name: "Boss", role: "admin", covers: true }]);
  await go(page, "#/admin/issues");
  await tap(page.getByRole("button", { name: "تعيين", exact: true }).first());
  const sel = page.getByTestId("issue-assignee");
  await expect(sel.locator("option")).toHaveText(["—", "Ayman · بيغطي الفرع", "Boss · مدير النظام"]);
  await sel.selectOption(id("technician"));
  await page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "update_issue")?.body).toMatchObject({ p_status: "assigned", p_assigned: id("technician") });
});

test("fire issue: the list of people failed to load — an error with retry; before migration 42 the same roles", async ({ page }) => {
  await login(page, "admin");
  await answer(page, /rpc\/issue_assignees/, { code: "P0001", message: "NOT_AUTHORIZED" }, 400);
  await go(page, "#/admin/issues");
  await tap(page.getByRole("button", { name: "تعيين", exact: true }).first());
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("alert")).toBeVisible({ timeout: 15_000 }); await expect(page.getByTestId("issue-assignee")).toHaveCount(0);
  await expect(dlg.getByRole("button", { name: "حفظ" })).toBeDisabled();
  await page.unroute(/rpc\/issue_assignees/); missingRpc.add("issue_assignees");
  await dlg.getByRole("alert").getByRole("button").click();
  const n = fx("staff").filter((s) => s.active && ["admin", "technician"].includes(String(s.role))).length;
  await expect(page.getByTestId("issue-assignee").locator("option")).toHaveCount(n + 1);
});

test("fault page: each permission shows only its own buttons", async ({ page }) => {
  permsOverride.el = ["faults.view", "faults.repair", "equipment.view"];
  await login(page, "el"); await answer(page, /rest\/v1\/asset_faults\?/, { ...fx("asset_faults")[0], assigned_to: null });
  await go(page, `#/faults/${F1}`);
  const acts = page.getByTestId("fault-actions");
  await expect(acts.getByRole("button", { name: "تسجيل إصلاح" })).toBeVisible();
  await expect(acts.getByRole("button")).toHaveCount(1);                       // no start, close or note: the server refuses them
  permsOverride.el = ["faults.view", "faults.reopen"];
  await answer(page, /rest\/v1\/asset_faults\?/, { ...fx("asset_faults")[0], status: "resolved", resolved_at: "2026-12-13T07:30:00+00:00", resolution_notes: "x" });
  await page.reload();
  await expect(acts.getByRole("button")).toHaveCount(1);
  await expect(acts.getByRole("button")).toHaveText("إعادة فتح");
});

test("repair photos: before and after are kept apart on the fault page", async ({ page }) => {
  await login(page, "admin");
  await answer(page, /rest\/v1\/asset_maintenance\?/, [{ id: "m1", performer_name: "Karim", performed_at: "2026-12-12T10:00:00+00:00", notes: "new fan" }]);
  const ph = (slot: string) => ({ ...fx("asset_photos")[0], id: `ph-${slot}`, path: `DS5/x/${slot}.jpg`, record_kind: "maintenance", record_id: "m1", slot });
  await answer(page, /rest\/v1\/asset_photos\?.*record_kind=eq\.maintenance/, [ph("before"), ph("main")]);
  await go(page, `#/faults/${F1}`);
  const box = page.getByTestId("fault-repairs");
  await expect(box.getByLabel("صور قبل الإصلاح 1")).toBeVisible(); await expect(box.getByLabel("صور بعد الإصلاح 1")).toBeVisible();
  await expect(box.locator(".thumb")).toHaveCount(2);
});

test("English: notifications, fire issues and the fault's history have no Arabic labels", async ({ page }) => {
  await login(page, "admin"); await setLang(page, "en");
  await answer(page, /rest\/v1\/asset_fault_events\?/, [...fx("asset_fault_events"), { id: 9, fault_id: F1, kind: "assigned", from_status: null, to_status: null, note: "تعيين: Karim", actor_name: "Boss", actor_role: "admin", at: "2026-12-12T08:00:00+00:00" }]);
  await go(page, "#/inbox");
  await expect(page.getByTestId("inbox")).toContainText("New fault (Refrigeration)"); await expect(page.getByTestId("inbox")).toContainText("Branch: Lebanon Square (DS5)");
  await go(page, "#/admin/issues");
  await expect(page.locator(".issue p").first()).toContainText(/of 5 in total|fully good|Battery/);
  for (const s of await page.locator(".issue p").allTextContents()) if (/total|Battery|Hose/.test(s)) expect(s.split("(")[0]).not.toMatch(ARABIC);
  await go(page, `#/faults/${F1}`);
  await expect(page.getByTestId("fault-log")).toContainText("Assigned to: Karim");
  await expect(page.getByTestId("fault-log")).toContainText("التلاجة مش بتبرد");   // what a person typed is not touched
});

test("plans screen for someone who is not an admin: only their types, with a history that says who", async ({ page }) => {
  permsOverride.mm = ["maintenance.plans"];
  await login(page, "mm");
  await answer(page, /rpc\/my_plan_types/, ["RE"]);
  await answer(page, /rpc\/maintenance_plan_history/, { code: "XX000", message: "SERVER_ERROR" }, 500);
  await go(page, "#/plans");
  await expect(page.getByTestId("plan-RE")).toBeVisible(); await expect(page.getByTestId("plan-AC")).toHaveCount(0);
  await tap(page.getByTestId("plan-RE-history"));
  const hist = page.getByTestId("plan-RE-hist");
  await expect(hist.getByRole("alert")).toBeVisible({ timeout: 15_000 }); await expect(hist).not.toContainText("مفيش تغييرات");
  await page.unroute(/rpc\/maintenance_plan_history/);
  await answer(page, /rpc\/maintenance_plan_history/, [{ id: 1, at: "2026-12-12T08:00:00+00:00", action: "update", actor_name: "Mona", detail: { interval_value: { from: 1, to: 2 } } }]);
  await hist.getByRole("alert").getByRole("button").click();
  await expect(hist).toContainText("Mona"); await expect(hist).toContainText("الفترة: 1 ← 2");
});

test("a deactivated zone technician is marked and takes no place; the branch page does not list them", async ({ page }) => {
  withDeptSettings();
  await login(page, "admin");
  const zt = fx("zone_technicians"); const gone = String(zt.filter((x) => x.discipline === "refrigeration")[1].staff_id);
  await page.route(/rest\/v1\/staff\?/, (r) => r.request().url().includes("auth_user_id") || r.request().method() !== "GET" ? r.fallback()   // the signed-in person
    : r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(fx("staff").map((s) => (s.id === gone ? { ...s, active: false } : s))) }));
  await answer(page, /rest\/v1\/zones\?/, fx("zones").map((z) => ({ ...z, max_refrigeration_techs: 2 })));
  const name = String(fx("staff").find((s) => s.id === gone)!.full_name);
  await go(page, "#/admin/assets?tab=techs"); await page.reload();
  const g = page.getByTestId("zone-Zone 1").getByTestId("zt-refrigeration");
  await expect(g).toContainText(`${name} (موقوف)`); await expect(g.locator("select")).toBeVisible();
  await go(page, "#/admin/branch/DS5");
  await expect(page.getByTestId("branch-units")).toBeVisible(); await expect(page.getByTestId("branch-units")).not.toContainText(name);
});

test("a unit numbered above the type's limit is still shown in the register", async ({ page }) => {
  await login(page, "admin");
  await answer(page, /rest\/v1\/asset_types\?/, fx("asset_types").map((x) => (x.code === "RE" ? { ...x, max_number: 1 } : x)));
  await go(page, "#/admin/assets?store=DS5"); await page.reload();
  const units = fx("assets").filter((a) => a.store_code === "DS5" && a.type_code === "RE").map((a) => Number(a.number));
  expect(Math.max(...units)).toBeGreaterThan(1);
  for (const n of units) await expect(page.getByTestId("reg-RE").getByLabel(new RegExp(`^RE-${n} `))).toBeVisible();
});

test("settings: an equipment type without a name cannot be saved", async ({ page }) => {
  await login(page, "admin"); await go(page, "#/admin/settings");
  const row = page.locator(".eqtype-row").first(); const save = page.getByTestId("eqtypes-save");
  await expect(save).toBeDisabled();                                                    // nothing changed yet
  await row.locator("input.input").first().fill("طفاية جديدة"); await expect(save).toBeEnabled();
  await row.locator("input.input").first().fill("   "); await expect(save).toBeDisabled();
});

test("report: a branch with a quantity of 0 is not shown as healthy", async ({ page }) => {
  await login(page, "admin");
  const base = { ...fx("inspections")[0], co2_good: 0, co2_dmg: 0, co2_miss: 0, co2_status: "ok" };
  await answer(page, /rest\/v1\/inspections\?/, [{ ...base, id: "i1", store_code: "DS1", store_name_snapshot: "No CO2", co2_qty: 0 }, { ...base, id: "i2", store_code: "DS2", store_name_snapshot: "Has CO2", co2_qty: 2, co2_good: 2 }]);
  await go(page, "#/admin/reports"); await page.reload();
  await page.getByRole("tab", { name: /CO2/ }).click(); await page.getByRole("button", { name: /^الكل / }).click();
  await expect(page.locator(".eqrow")).toHaveCount(1); await expect(page.locator(".eqrow")).toContainText("Has CO2");
});

test("weekly: a fire technician's own count is shown when others helped, and no sum when zones overlap", async ({ page }) => {
  await login(page, "admin");
  const w = fx("weekly_achievement") as unknown as { rows: Row[] };
  const rows = w.rows.map((r) => (r.discipline === "fire" ? { ...r, done: 5, by_me: 2, total: 9 } : r));
  await answer(page, /rpc\/weekly_achievement/, { ...w, rows });
  await go(page, "#/admin/weekly"); await page.reload();
  const fire = page.getByTestId("weekly-fire");
  await expect(fire).toContainText(/5\s*\/\s*9/); await expect(fire.getByText(/: 2$/).first()).toBeVisible();
  await answer(page, /rest\/v1\/app_settings\?/, [...fx("app_settings").filter((x) => x.key !== "tech_store_scope"), { key: "tech_store_scope", value: "zone" }]);
  await page.reload(); await expect(fire).toBeVisible();
  await expect(fire.locator("h3 .num")).toHaveCount(0);
});

test("a returned audit sent again does not keep the old review note as an approval", async ({ page }) => {
  const a = { ...fx("checklist_audits")[0], status: "submitted", review_note: "صورة أوضح", reviewer_name: "Boss" };
  await login(page, "admin"); await answer(page, /rest\/v1\/checklist_audits\?/, a);
  await go(page, `#/audits/${a.id}`);
  await expect(page.getByTestId("audit-view")).toBeVisible(); await expect(page.getByTestId("audit-view")).not.toContainText("صورة أوضح");
});

test("the installed app has the same name and colour as the page", async ({ page, request, baseURL }) => {
  await page.goto("./");
  const m = await (await request.get(new URL("manifest.webmanifest", baseURL).href)).json();
  expect(m.name).toBe("Talabat Mart Facilities"); expect(m.short_name).toBe("Talabat Mart Facilities");
  await expect(page).toHaveTitle(m.name);
  expect(await page.locator('meta[name="theme-color"]').first().getAttribute("content")).toBe(m.theme_color);
});
