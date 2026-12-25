import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { adminUsersCalls, adminUsersReply, login, openFilters, rpcCalls, setLang, tableRows, tap, writes } from "./mock";

const Z1 = "716574a7-a41d-48c0-8de4-a7515c5f4ccc", Z2 = "59bd0a55-1cfb-474e-beec-09c16192a227", Z3 = "304895a9-a313-4107-b04e-2e75eb618406";
const BASSEM = "2c59139a-d83b-40c5-bb05-491243931cf9";
const cors = { "access-control-allow-origin": "*" };
test.beforeEach(({}, info) => {
  test.skip(!["desktop-1440", "android-pixel7"].includes(info.project.name), "one phone and one desktop are enough here");
  for (const k of Object.keys(tableRows)) delete tableRows[k];
  adminUsersReply.next = []; adminUsersCalls.length = 0; rpcCalls.length = 0; writes.length = 0;
});
test.afterAll(() => { for (const k of Object.keys(tableRows)) delete tableRows[k]; });
const go = async (page: Page, to: string) => { await page.goto(`./#${to}`); await page.locator("main h1").waitFor(); };
const staffRow = (page: Page, name: string) => page.locator("tr").filter({ hasText: name });
const fail = (page: Page, re: RegExp) => page.route(re, (r) => r.fulfill({ status: 500, contentType: "application/json", headers: cors, body: '{"message":"down"}' }));

test("switching a technician off names their branches and zones, and says when the login was not blocked", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/staff");
  const open = async () => { await page.getByTestId(`staff-menu-${BASSEM}`).click(); await page.getByRole("button", { name: "إيقاف", exact: true }).click(); };
  await open();
  const box = page.getByRole("dialog");
  await expect(box).toContainText("Bassem"); await expect(box).toContainText("فروع بالاسم: 22، مناطق: 1");
  await page.getByTestId("confirm-no").click(); expect(adminUsersCalls).toEqual([]);
  adminUsersReply.next = [{ ok: true, warning: "LOGIN_NOT_BLOCKED" }];
  await open(); await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("staff-warning")).toContainText("حساب الدخول نفسه متقفلش"); await expect(page.locator(".toast.ok")).toHaveCount(0);
  await page.getByTestId("staff-warning").getByRole("button", { name: "حاول تاني" }).click();
  await expect(page.getByTestId("staff-warning")).toHaveCount(0); expect(adminUsersCalls.map((c) => c.active)).toEqual([false, false]);
});

test("a fire technician gets several zones; all of them go in one save", async ({ page }) => {
  tableRows.fire_staff_zones = [{ staff_id: BASSEM, zone_id: Z1, active: true }, { staff_id: BASSEM, zone_id: Z2, active: true }, { staff_id: BASSEM, zone_id: Z3, active: false }];
  await login(page, "admin"); await go(page, "/admin/staff");
  await staffRow(page, "Bassem").getByRole("button", { name: "تعديل" }).click();
  const chips = page.getByTestId("staff-zone-chips"); const dlg = page.getByRole("dialog");
  await expect(chips.getByRole("button", { pressed: true })).toHaveText(["المنطقة 1", "المنطقة 2"]);
  await expect(dlg).toContainText("الفروع المتعيّنة له بالاسم بس");   // the current setting: a zone alone shows no branches
  await chips.getByRole("button", { name: "المنطقة 2" }).click(); await chips.getByRole("button", { name: "المنطقة 3" }).click();
  writes.length = 0; await dlg.getByRole("button", { name: "حفظ" }).click();
  await expect(dlg).toHaveCount(0);
  const p = () => (rpcCalls.find((c) => c.fn === "admin_save_staff")!.body as { p: Record<string, unknown> }).p;
  expect(p()).toMatchObject({ id: BASSEM, role: "technician", zone_id: Z1, zones: [] }); expect([...(p().fire_zones as string[])].sort()).toEqual([Z1, Z3].sort());
});

test("zones that did not load are an error with retry, and nothing can be saved over them", async ({ page }) => {
  await login(page, "admin"); await fail(page, /rest\/v1\/zone_technicians/); await go(page, "/admin/staff");
  await staffRow(page, "Karim").getByRole("button", { name: "تعديل" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("alert")).toBeVisible({ timeout: 15_000 }); await expect(dlg.getByRole("button", { name: "حفظ" })).toBeDisabled();
});

test("changing a role asks first and says what is lost; your own role is locked", async ({ page }) => {
  tableRows.app_settings = [{ key: "tech_store_scope", value: "zone" }];   // the zone itself gives branches
  await login(page, "admin"); await go(page, "/admin/staff");
  await staffRow(page, "Bassem").getByRole("button", { name: "تعديل" }).click();
  await page.getByTestId("staff-role").selectOption("custom"); rpcCalls.length = 0;
  await expect(page.getByTestId("staff-zone-chips")).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByRole("dialog").last()).toContainText("22 فرع"); await expect(page.getByRole("dialog").last()).toContainText("المنطقة 1");
  await page.getByTestId("confirm-no").click(); expect(rpcCalls.some((c) => c.fn === "admin_save_staff")).toBe(false);
  await page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click(); await page.getByTestId("confirm-yes").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const { p } = rpcCalls.find((c) => c.fn === "admin_save_staff")!.body as { p: Record<string, unknown> }; expect(p).toMatchObject({ role: "custom", zone_id: Z1 });   // the zone on the record stays
  await staffRow(page, "Anwer").getByRole("button", { name: "تعديل" }).click();
  await expect(page.getByTestId("staff-role")).toBeDisabled();
});

test("users: search and filters; long password is explained before sending", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/staff");
  await openFilters(page); 
  await page.getByTestId("staff-role-filter").selectOption("refrigeration_tech"); await expect(page.locator("tbody tr")).toHaveCount(2);
  await page.getByTestId("staff-q").fill("mosta"); await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByTestId("staff-status-filter").selectOption("inactive"); await expect(page.locator(".empty")).toBeVisible();
  await page.getByTestId("staff-status-filter").selectOption("");
  await page.locator(".menu-btn").first().click(); await page.getByRole("button", { name: "تغيير كلمة المرور" }).click();
  const dlg = page.getByRole("dialog"); await dlg.locator("input").fill("a1".repeat(40));
  await expect(dlg).toContainText("أقصاها 72"); await expect(dlg.getByRole("button", { name: "حفظ" })).toBeDisabled();
});

test("branch form: an inactive technician stays visible, 0 is asked about, edit is a real button", async ({ page }) => {
  tableRows.staff = [{ id: BASSEM, full_name: "Bassem", role: "technician", zone_id: Z1, active: false, auth_user_id: null }, { id: "b0363663-9676-4595-a92e-4696139c524a", full_name: "Admin", role: "admin", zone_id: null, active: true, auth_user_id: "00000000-0000-0000-0000-00000000000a" }];
  await login(page, "admin"); await go(page, "/admin/stores?q=DS5");
  const edit = page.getByTestId("store-edit-DS5"); await edit.focus(); await page.keyboard.press("Enter");
  const dlg = page.getByRole("dialog").first();
  await expect(page.getByTestId("store-tech").locator("option:checked")).toHaveText("Bassem (موقوف)");
  await dlg.locator('input[type="number"]').first().fill("0"); await dlg.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByRole("dialog").last()).toContainText("(6)"); await page.getByTestId("confirm-no").click();
  expect(rpcCalls.some((c) => c.fn === "admin_save_store")).toBe(false);
  await dlg.getByRole("button", { name: "حفظ" }).click(); await page.getByTestId("confirm-yes").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "admin_save_store")?.body).toMatchObject({ p_store: { assigned_tech_id: BASSEM }, p_changes: [{ type_code: "p6", from: 6, to: 0 }] });
});

test("deleting a branch with records names the numbers", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/stores?q=DS5"); await page.getByTestId("store-edit-DS5").click();
  await page.getByRole("dialog").getByRole("button", { name: "حذف" }).click(); await page.getByTestId("confirm-yes").click();
  await expect(page.getByRole("dialog")).toContainText("فحوصات: 2، أعطال: 1");
});

test("zones: delete, code change and moving branches say what they affect", async ({ page }) => {
  const all = JSON.parse(fs.readFileSync(new URL("./fixtures/v_store_status.json", import.meta.url), "utf8")) as Record<string, unknown>[];
  tableRows.v_store_status = [...all, { ...all.find((s) => s.zone_id === Z1)!, store_code: "DS99", name: "Closed branch", active: false }];
  await login(page, "admin"); await go(page, "/admin/zones");
  const card = page.locator("article.sc").first(); await expect(card).toContainText("22 (+ 1 موقوف)");   // active branches, like the week figures
  await card.getByRole("button", { name: "تعديل" }).click();
  const form = page.getByRole("dialog").first(); const ask = page.getByRole("dialog").last();
  await expect(form).toContainText("حد القسم");
  await form.getByRole("button", { name: "حذف" }).click(); await expect(ask).toContainText("فروعها (23)"); await expect(ask).toContainText("فنيينها (4)");
  await page.getByTestId("confirm-no").click();
  writes.length = 0; await form.getByRole("button", { name: "إزالة" }).first().click(); await page.getByTestId("confirm-no").click(); expect(writes).toEqual([]);
  await form.locator("input").nth(2).fill("NEW"); await form.getByRole("button", { name: "حفظ" }).click();
  await expect(ask).toContainText("«Zone 1» لـ «NEW»"); await page.getByTestId("confirm-no").click(); expect(writes).toEqual([]);
  await form.getByRole("button", { name: "إضافة فروع" }).click();
  await form.locator(".zone-picker input[type=checkbox]").first().check(); await form.locator(".zone-picker input").first().fill("zzzz");
  await expect(page.getByTestId("zone-picked")).toBeVisible();   // still named although the search hides it
  await form.getByRole("button", { name: /نقل للمنطقة/ }).click(); await page.getByTestId("confirm-yes").click();
  await expect.poll(() => writes.filter((w) => w.table === "stores").map((w) => w.body)).toEqual([{ zone_id: Z1 }]);
});

test("branch page: faults and units that failed to load are errors, never \"none\"; the log link is exact", async ({ page }) => {
  await login(page, "admin"); const re = /rest\/v1\/(asset_faults|assets)/; await fail(page, re); await go(page, "/admin/branch/DS5");
  for (const id of ["branch-faults", "branch-units"]) await expect(page.getByTestId(id).getByRole("alert")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("main")).not.toContainText("مفيش أعطال"); await expect(page.locator("main")).not.toContainText("مفيش معدات");
  await page.unroute(re); await page.getByTestId("branch-faults").getByRole("alert").getByRole("button").click(); await expect(page.getByTestId("branch-faults").locator(".rowitem").first()).toBeVisible();
  const req = page.waitForRequest((r) => /rest\/v1\/inspections/.test(r.url()) && r.method() === "GET");
  await tap(page.getByTestId("branch-fire").getByRole("link").first());
  expect(new URL((await req).url()).searchParams.get("store_code")).toBe("eq.DS5");
});

test("a zone's cooling technician opens their department's performance; weekly uses the department's name", async ({ page }) => {
  await login(page, "admin"); await go(page, `/admin/zone/${Z1}`);
  await page.getByTestId("zone-people").getByRole("link", { name: "Karim" }).click();
  await expect(page).toHaveURL(new RegExp(`performance\\?disc=refrigeration&zone=${Z1}`)); await expect(page.locator('[data-staff="Karim"]')).toBeVisible();
  await go(page, "/admin/weekly"); await expect(page.getByTestId("wsec-fire")).toHaveText("السلامة من الحريق");
  await setLang(page, "en"); await expect(page.getByTestId("wsec-fire")).toHaveText("Fire safety");
});

test("teams: removing a member asks with the name and reason, and the reason is used once", async ({ page }) => {
  await login(page, "admin"); await go(page, "/teams");
  await page.getByTestId("tm-reason").fill("نقل لفريق تاني");
  const x = page.getByTestId("team-RF-1").getByRole("button", { name: /إخراج Karim/ }); await x.click();
  await expect(page.getByRole("dialog")).toContainText("Karim"); await expect(page.getByRole("dialog")).toContainText("نقل لفريق تاني");
  await page.getByTestId("confirm-no").click(); expect(rpcCalls.some((c) => c.fn === "remove_team_member")).toBe(false);
  await x.click(); await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("tm-reason")).toHaveValue(""); await expect(x).toBeDisabled();
});

test("equipment grid: leaving warns, the edits are there on return, hidden ones are named, undo clears them", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/equipment");
  const cell = page.locator("tr").filter({ hasText: "DS5" }).first().locator("input[type=number]").first();
  await cell.fill("9"); await page.evaluate(() => { location.hash = "#/admin/zones"; });
  await expect(page.locator(".toast").first()).toContainText("لسه متحفظتش");
  await page.goBack(); await expect(page.getByTestId("eq-restored")).toBeVisible(); await expect(cell).toHaveValue("9");
  await page.locator(".filters input").first().fill("zzzz"); await expect(page.getByTestId("eq-hidden")).toContainText("DS5");
  await page.getByTestId("eq-hidden").getByRole("button").click(); await expect(cell).toHaveValue("9");
  await tap(page.getByTestId("eq-undo").locator("visible=true")); await page.getByTestId("confirm-yes").click(); await expect(cell).toHaveValue("6");
  expect(rpcCalls.some((c) => c.fn === "save_store_quantities")).toBe(false);
});
