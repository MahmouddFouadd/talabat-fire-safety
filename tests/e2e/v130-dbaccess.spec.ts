import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { login, openFilters, mockSupabase, permsOverride, rpcCalls, rpcRefuse, setLang, tap, tempPassword } from "./mock";

/* Access, sign-in and settings fixes (migration 41). The database side is tests/sql/99v. */
test.beforeEach(({}, info) => {
  test.skip(!["desktop-1440", "android-pixel7"].includes(info.project.name), "two sizes are enough here");
  rpcCalls.length = 0; tempPassword.on = false;
});
test.afterEach(() => { for (const k of Object.keys(rpcRefuse)) delete rpcRefuse[k]; tempPassword.on = false; delete permsOverride.el; });

const sent = (fn: string) => rpcCalls.filter((c) => c.fn === fn).map((c) => c.body);
const cors = { "access-control-allow-origin": "*" };
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
const save = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "حفظ", exact: true });

test("editing a role sends the copy it was opened with; somebody else's change is refused with a clear message", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/access");
  await page.getByTestId("role-edit-electrical_tech").click();
  await page.getByTestId("perm-faults.assign-allow").click();
  await page.getByTestId("role-reason").fill("test reason");
  rpcRefuse.save_access_role = "ACCESS_CHANGED";
  await page.getByTestId("role-save").click();
  await expect(page.getByText(/حد تاني غيّر البيانات دي/)).toBeVisible();
  await expect(page.getByTestId("role-reason")).toHaveValue("test reason");                 // still open, nothing lost
  const p = (sent("save_access_role")[0] as { p: { base: { updated_at: string; permissions: { code: string }[] }; permissions: { code: string }[] } }).p;
  expect(p.base.updated_at).toBeTruthy();
  expect(p.base.permissions.map((x) => x.code)).not.toContain("faults.assign");
  expect(p.permissions.map((x) => x.code)).toContain("faults.assign");
});

test("a user's access is sent with the copy it was opened with", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/access?tab=users&staff=c1000000-0000-4000-8000-000000000001");
  await page.getByTestId("user-edit").click();
  await page.getByTestId("user-reason").fill("test reason");
  await page.getByTestId("user-save").click();
  await expect.poll(() => sent("set_staff_access").length).toBe(1);
  expect((sent("set_staff_access")[0] as { p: { base: object } }).p.base).toEqual({ roles: [], permissions: [], scopes: [] });
});

test("role names follow the language and match the users list; label printing brings equipment.view", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/access");
  await expect(page.getByTestId("role-technician")).toContainText("فني كهرباء");
  await setLang(page, "en");
  await expect(page.getByTestId("role-technician")).toContainText("Electrical technician");
  await page.getByTestId("role-edit-electrical_tech").click();
  await expect(page.getByRole("dialog").getByRole("heading").first()).not.toContainText(/[\u0600-\u06FF]/);
  await page.keyboard.press("Escape");
  await page.getByTestId("role-new").click();
  await page.getByTestId("perm-labels.print-allow").click();
  await expect(page.getByTestId("perm-equipment.view-allow")).toHaveAttribute("aria-pressed", "true");
});

test("general settings: only the changed value is saved, with the value it had", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/settings");
  const overdue = page.locator('input[type="number"]').first();
  const was = Number(await overdue.inputValue());
  await overdue.fill(String(was + 1));
  await tap(page.getByRole("button", { name: "حفظ", exact: true }).first());
  await expect.poll(() => sent("save_settings").length).toBe(1);
  expect(sent("save_settings")[0]).toEqual({ p_changes: [{ key: "overdue_days", from: was, to: was + 1 }] });
});

test("a user is saved in one request; a refused zone leaves the form open with the reason", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/staff");
  await page.locator("tr").filter({ hasText: "Karim" }).getByRole("button", { name: "تعديل" }).click();
  await page.getByTestId("staff-zone-chips").getByRole("button").nth(1).click();
  rpcRefuse.admin_save_staff = "ZONE_TECH_LIMIT";
  await save(page).click();
  await expect(page.getByText(/الزون وصلت للحد الأقصى/)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeVisible();
  delete rpcRefuse.admin_save_staff;
  await save(page).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(sent("admin_save_staff")).toHaveLength(2);
});

test("a zone used in access rules is not deleted: the message names who uses it", async ({ page }) => {
  rpcRefuse.admin_delete_zone = "ZONE_IN_USE: فني كهرباء";
  await login(page, "admin");
  await page.goto("./#/admin/zones");
  await page.getByRole("button", { name: "تعديل" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /حذف|مسح/ }).first().click();
  await page.getByTestId("confirm-yes").click();
  await expect(page.getByText(/امسحها: فني كهرباء/)).toBeVisible();
});

test("a temporary password marked only in the database still asks for a new one", async ({ page }) => {
  tempPassword.on = true;
  await mockSupabase(page, "rf"); await page.goto("./");
  await page.getByLabel(/اسم المستخدم/).fill("rf1"); await page.getByLabel(/كلمة المرور/).fill("Test-password-123");
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await expect(page.locator("form.box h1")).toContainText("كلمة");
  await expect(page.locator('input[autocomplete="new-password"]').first()).toBeVisible();
});

test("deleting an inspection names it, counts its faults and asks for a reason", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/inspections");
  await page.locator("tr.click").first().click();
  await page.getByRole("dialog").getByRole("button", { name: "حذف" }).click();
  await expect(page.getByTestId("confirm-yes")).toBeDisabled();
  await expect(page.getByRole("dialog").last()).toContainText(/INS-/);
  await page.getByTestId("confirm-input").fill("entered twice");
  await page.getByTestId("confirm-yes").click();
  await expect.poll(() => sent("admin_delete_inspection")[0]).toMatchObject({ p_reason: "entered twice" });
});

test("exporting faults is logged first; without the log there is no file", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/faults");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("faults-export").click()]);
  expect(fs.readFileSync((await file.path())!, "utf8")).toContain("كود الفرع");
  expect(sent("log_event")[0]).toMatchObject({ p_action: "export_csv", p_detail: { table: "asset_faults" } });
  rpcRefuse.log_event = "NOT_AUTHORIZED";
  let files = 0; page.on("download", () => { files++; });
  await page.getByTestId("faults-export").click();
  await expect(page.getByText(/مش مسموح لك/)).toBeVisible();
  expect(files).toBe(0);
});

test("audit log: branch and unit beside the record, and a branch filter", async ({ page }) => {
  await login(page, "admin");
  await page.route(/rest\/v1\/audit_logs/, async (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { ...cors, "content-range": "0-0/1", "access-control-expose-headers": "content-range" },
    body: JSON.stringify([{ id: 1, at: "2026-12-20T10:00:00+00:00", actor_staff: null, action: "update", entity: "asset_plan_overrides", entity_id: "a0000002-0000-4000-8000-000000000000", store_code: "DS5", unit_label: "RE-2", detail: { active: { from: true, to: false } } }]) }));
  await page.goto("./#/admin/audit");
  await expect(page.locator("main tbody tr").first()).toContainText("RE-2 · DS5");
  await openFilters(page); 
  const [req] = await Promise.all([page.waitForRequest((q) => q.url().includes("audit_logs") && q.url().includes("DS5")), page.getByTestId("audit-store").selectOption("DS5")]);
  expect(decodeURIComponent(req.url())).toContain("or=(store_code.eq.DS5,entity_id.eq.DS5)");
  await fits(page);
});

test("notifications: older ones can be opened", async ({ page }) => {
  await login(page, "rf");
  await page.route(/rest\/v1\/notifications/, async (r) => {
    const n = Number(new URL(r.request().url()).searchParams.get("limit") ?? 0);
    await r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(Array.from({ length: Math.min(n, 250) }, (_, i) => ({ id: i + 1, recipient_id: "x", kind: "fault_new", title: `N${i + 1}`, body: "", created_at: "2026-12-12T07:30:00+00:00", read_at: "2026-12-12T08:30:00+00:00" }))) });
  });
  await page.goto("./#/inbox"); await page.reload();
  await expect(page.locator(".notif")).toHaveCount(200);
  await tap(page.getByTestId("inbox-more"));
  await expect(page.locator(".notif")).toHaveCount(250);
  await expect(page.getByTestId("inbox-more")).toHaveCount(0);
});

test("labels: the default template cannot be switched off; no visible branch is explained", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/labels");
  await page.getByTestId("tpl-edit").click();
  await page.getByTestId("pick-tpl-1b000001-0000-4000-8000-000000000000").click();   // several templates: it asks which
  await expect(page.getByTestId("lt-default")).toBeDisabled();
  await expect(page.getByTestId("lt-default")).toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByTestId("tpl-duplicate").click();
  await page.getByTestId("pick-tpl-1b000001-0000-4000-8000-000000000000").click();   // several templates: it asks which
  await expect(page.getByTestId("lt-default")).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.route(/rest\/v1\/stores\?/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: "[]" }));
  await page.reload();
  await expect(page.getByTestId("label-no-branches")).toBeVisible();
  await fits(page);
});
