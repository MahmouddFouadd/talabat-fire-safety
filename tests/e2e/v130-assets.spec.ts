import { expect, test, type Page } from "@playwright/test";
import { brokenTables, login, missingTables, permsOverride, setLang, writes } from "./mock";

/* Units registry, equipment catalog and QR labels: confirmations, load errors, permissions. */
test.beforeEach(({}, info) => {
  test.skip(!["desktop-1440", "android-pixel7"].includes(info.project.name), "one desktop and one phone are enough");
  writes.length = 0;
});
test.afterEach(() => { brokenTables.clear(); missingTables.clear(); delete permsOverride.el; });
const assetWrites = () => writes.filter((w) => w.table === "assets");
/** answer a table with changed rows (the fixture rows pass through fn) */
async function patchRows(page: Page, table: string, fn: (rows: Record<string, unknown>[]) => Record<string, unknown>[]) {
  await page.route(new RegExp(`rest/v1/${table}(\\?|$)`), async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const name = `./fixtures/${table}.json`;
    const fs = await import("node:fs"); const rows = JSON.parse(fs.readFileSync(new URL(name, import.meta.url), "utf8"));
    await r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(fn(rows)) });
  });
}

test("a tap on an empty number asks first; cancel registers nothing", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?store=DS5");
  await page.getByTestId("reg-RE").getByRole("button", { name: /^RE-4 / }).click();
  await expect(page.getByTestId("reg-what")).toContainText("RE-4");
  await expect(page.getByTestId("reg-what")).toContainText("Lebanon Square");
  await page.getByRole("button", { name: "إلغاء" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(assetWrites()).toEqual([]);
});

test("a type with many numbers takes the number written on the unit; used and out-of-range numbers are refused", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?store=DS5");
  await page.getByTestId("reg-add-AC").click();
  const n = page.getByTestId("reg-number"); const ok = page.getByTestId("reg-confirm");
  await n.fill("2"); await expect(ok).toBeDisabled(); await expect(page.getByRole("dialog")).toContainText("الرقم ده مسجّل بالفعل");
  for (const bad of ["0", "100", "1.5", ""]) { await n.fill(bad); await expect(ok).toBeDisabled(); }
  await n.fill("5"); await expect(page.getByTestId("reg-what")).toContainText("AC 5");
  await n.press("Enter");
  await expect.poll(() => assetWrites()[0]?.body).toEqual([{ store_code: "DS5", type_code: "AC", number: 5 }]);
});

test("a failed catalog or department load is an error with retry, not a shorter list; a missing table still uses the built-in list", async ({ page }) => {
  await login(page, "admin");
  for (const table of ["asset_types", "departments"]) {
    brokenTables.add(table);
    await page.goto("./#/admin/assets?store=DS5"); await page.reload();
    await expect(page.locator("main .banner.bad")).toBeVisible();
    await expect(page.getByTestId("reg-RE")).toHaveCount(0);
    brokenTables.clear();
    await page.locator("main .banner.bad").getByRole("button").click();
    await expect(page.getByTestId("reg-DB")).toBeVisible();
  }
  brokenTables.add("departments");
  await page.goto("./#/admin/maintenance-settings"); await page.reload();
  await expect(page.getByTestId("sec-departments").locator(".banner.bad").getByRole("button")).toBeVisible();
  await expect(page.getByTestId("dept-ac")).toHaveCount(0);
  await page.goto("./#/plans"); await page.reload();
  await expect(page.locator("main .banner.bad").getByRole("button")).toBeVisible();
  brokenTables.clear(); brokenTables.add("asset_types");
  await page.goto("./#/faults?dept=refrigeration&status=all"); await page.reload();
  await expect(page.locator("main .banner.bad")).toBeVisible();                                   // not "no faults"
  brokenTables.clear(); missingTables.add("asset_types");
  await page.goto("./#/admin/assets?store=DS5"); await page.reload();
  await expect(page.getByTestId("reg-RE")).toBeVisible();
});

test("the unit form lets each person change only what the database accepts", async ({ page }) => {
  permsOverride.el = ["equipment.view", "equipment.activate"];
  await login(page, "el");
  await page.goto("./#/admin/assets?store=DS5");
  await page.getByTestId("reg-DB").getByRole("button", { name: /^DB-1 / }).click();
  await expect(page.getByTestId("asset-perm-note")).toBeVisible();
  await expect(page.getByTestId("asset-name")).toBeDisabled();
  await page.getByTestId("asset-active").uncheck();
  await page.getByTestId("asset-save").click();
  await expect.poll(() => assetWrites()[0]?.body).toEqual({ active: false });
  writes.length = 0;
  permsOverride.el = ["equipment.view", "equipment.edit"];
  await page.reload();
  await page.getByTestId("reg-DB").getByRole("button", { name: /^DB-1 / }).click();
  await expect(page.getByTestId("asset-active")).toBeDisabled();
  await page.getByTestId("asset-name").fill("لوحة الدور الأرضي");
  await page.getByTestId("asset-save").click();
  await expect.poll(() => assetWrites()[0]?.body).toEqual(expect.objectContaining({ name: "لوحة الدور الأرضي" }));
  expect(assetWrites()[0].body).not.toHaveProperty("active");
  writes.length = 0;
  permsOverride.el = ["equipment.view", "equipment.register"];
  await page.reload();
  await page.getByTestId("reg-DB").getByRole("button", { name: /^DB-1 / }).click();
  await expect(page.getByTestId("asset-save")).toHaveCount(0);
});

test("repeated or unnamed extra data stops the save with a message", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?store=DS5");
  await page.getByTestId("reg-RE").getByRole("button", { name: /^RE-2 / }).click();
  const add = page.getByTestId("asset-add-spec"); const inp = page.getByTestId("asset-specs").locator("input");
  await add.click(); await add.click();
  await inp.nth(0).fill("القدرة"); await inp.nth(1).fill("1"); await inp.nth(2).fill("القدرة"); await inp.nth(3).fill("2");
  await page.getByTestId("asset-save").click();
  await expect(page.locator(".toast.bad")).toContainText("متكرر");
  await inp.nth(2).fill("");
  await page.getByTestId("asset-save").click();
  await expect(page.locator(".toast.bad").last()).toContainText("من غير اسم");
  expect(assetWrites()).toEqual([]);
  await inp.nth(2).fill("الجهد");
  await page.getByTestId("asset-save").click();
  await expect.poll(() => assetWrites()[0]?.body).toEqual(expect.objectContaining({ specs: { "القدرة": "1", "الجهد": "2" } }));
});

test("branches: no result is said, an inactive branch is marked, and the department filter is visible inside the branch", async ({ page }) => {
  await login(page, "admin");
  await patchRows(page, "stores", (rows) => rows.map((s) => (s.store_code === "DS7" ? { ...s, active: false } : s)));
  await page.goto("./#/admin/assets"); await page.reload();
  await expect(page.getByTestId("branch-list").getByRole("button", { name: /Agouza/ })).toContainText("موقوف");
  await page.getByRole("searchbox").fill("zzzz");
  await expect(page.locator(".empty")).toContainText("مفيش فروع");
  await page.goto("./#/admin/assets?store=DS5&dept=ac");
  await expect(page.getByTestId("reg-filter")).toContainText("التكييف");
  await expect(page.getByTestId("reg-RE")).toHaveCount(0);
  await page.getByTestId("reg-filter-clear").click();
  await expect(page.getByTestId("reg-RE")).toBeVisible();
  await expect(page.getByTestId("reg-filter")).toHaveCount(0);
});

test("removing a zone technician asks first and names the person, department and zone", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?tab=techs");
  const x = page.getByTestId("zone-Zone 1").getByTestId("zt-refrigeration").getByRole("button", { name: /إزالة Karim/ });
  await x.click();
  await expect(page.getByRole("dialog")).toContainText("Karim");
  await page.getByTestId("confirm-no").click();
  expect(writes.filter((w) => w.table === "zone_technicians")).toEqual([]);
  await x.click(); await page.getByTestId("confirm-yes").click();
  await expect.poll(() => writes.filter((w) => w.table === "zone_technicians").map((w) => w.method)).toEqual(["DELETE"]);
});

test("the plans tab marks a switched-off plan", async ({ page }) => {
  await login(page, "admin");
  await patchRows(page, "maintenance_plans", (rows) => rows.map((p) => (p.type_code === "RE" ? { ...p, active: false } : p)));
  await page.goto("./#/admin/assets?tab=plans"); await page.reload();
  await expect(page.getByTestId("plan-RE")).toContainText("موقوف");
  await expect(page.getByTestId("plan-RE")).not.toContainText("معتمد");
  await expect(page.getByTestId("plan-FR")).not.toContainText("موقوف");
});

test("switching a category off asks first and says what stays on; names stop at 80 letters", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?tab=catalog");
  await page.getByTestId("cat-dept-electrical").click();
  await page.getByTestId("cat-toggle-PWR").click();
  await expect(page.getByRole("dialog")).toContainText("لوحة توزيع");
  await page.getByTestId("confirm-no").click();
  expect(writes.filter((w) => w.table === "asset_types")).toEqual([]);
  await page.getByTestId("cat-toggle-PWR").click(); await page.getByTestId("confirm-yes").click();
  await expect.poll(() => writes.find((w) => w.table === "asset_types")?.body).toEqual({ active: false });
  await expect(page.getByTestId("cat-del-DB")).toContainText("حذف");
  await page.getByTestId("cat-add-type").click();
  await page.getByTestId("cat-ar").fill("ا".repeat(100));
  expect((await page.getByTestId("cat-ar").inputValue()).length).toBe(80);
});

const A5 = "1b000002-0000-4000-8000-000000000000"; const THERMAL = "1b000003-0000-4000-8000-000000000000";
test("labels: a failed template or defaults load shows an error and nothing can be printed", async ({ page }) => {
  await login(page, "admin");
  for (const table of ["label_templates", "label_defaults", "asset_types"]) {
    brokenTables.add(table);
    await page.goto("./#/admin/labels?store=DS5"); await page.reload();
    await expect(page.locator("main .banner.bad")).toBeVisible();
    await expect(page.getByTestId("label-page")).toHaveCount(0);
    await expect(page.getByTestId("print")).toHaveCount(0);
    brokenTables.clear();
    await page.locator("main .banner.bad").getByRole("button").click();
    await expect(page.getByTestId("label-page").first()).toBeVisible();
    await expect(page.getByTestId("print")).toBeVisible();
  }
});

test("labels: in automatic mode the edit button opens the template really used, or asks when there are several", async ({ page }) => {
  await login(page, "admin");
  await patchRows(page, "label_defaults", () => [{ department: "ac", template_id: A5 }]);
  await page.goto("./#/admin/labels?store=DS5"); await page.reload();
  await page.getByTestId("tpl-edit").click();
  await page.getByTestId(`pick-tpl-${A5}`).click();
  await expect(page.getByRole("dialog")).toContainText("مصمم الملصقات");
  await expect(page.getByRole("dialog").locator("input").first()).toHaveValue("A5 أبيض");
  await patchRows(page, "label_defaults", () => [{ department: "ac", template_id: THERMAL }, { department: "refrigeration", template_id: THERMAL }]);
  await page.reload();
  await page.getByTestId("tpl-edit").click();                                                       // one template for all: opened at once
  await expect(page.getByRole("dialog").locator("input").first()).toHaveValue("حراري 100×70");
});

test("labels: a printed name does not depend on which units are selected; Arabic labels use the Arabic name", async ({ page }) => {
  await login(page, "admin");
  await page.route(/rpc\/label_data/, async (r) => {
    const u = (n: number) => ({ id: `a0000099-0000-4000-8000-00000000000${n}`, store_code: "DS5", store_name: "Lebanon Square", category: "refrigeration", type_code: "WC", number: n, label: `WC-${n}`,
      name: null, type_name_ar: "غرفة تبريد", type_name_en: "Walk-in cooler", dept_name_ar: "التبريد", dept_name_en: "Refrigeration" });
    await r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ resolver: "https://talabat-maintenan.mafsm1133.workers.dev", units: [u(1), u(2)] }) });
  });
  await page.goto("./#/admin/labels?store=DS5");
  await expect(page.getByTestId("plate-WC-1")).toContainText("Walk in Chiller 1");
  await page.getByRole("button", { name: "WC-2", exact: true }).click();
  await expect(page.getByTestId("plate-WC-2")).toHaveCount(0);
  await expect(page.getByTestId("plate-WC-1")).toContainText("Walk in Chiller 1");
  await patchRows(page, "label_templates", (rows) => rows.map((x) => ({ ...x, spec: { ...(x.spec as object), lang: "ar", dir: "rtl" } })));
  await page.reload();
  await expect(page.getByTestId("plate-WC-1")).toContainText("غرفة تبريد 1");
});

test("labels: the permanent QR address changes only after a dialog with a try link", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/labels?store=DS5");
  await expect(page.locator('main a[href="#/admin/branch/DS5"]')).toHaveCount(1);
  await page.getByTestId("resolver-card").locator("summary").click();
  await page.getByTestId("resolver-url").fill("https://qr.example.com");
  await page.getByTestId("resolver-save").click();
  await expect(page.getByTestId("resolver-try")).toHaveAttribute("href", "https://qr.example.com/u/a0000001-0000-4000-8000-000000000000");
  await page.getByRole("button", { name: "إلغاء" }).click();
  expect(writes.filter((w) => w.table === "label_settings")).toEqual([]);
});

test("labels: someone who is not the administrator sees the branch name as text", async ({ page }) => {
  permsOverride.el = ["equipment.view", "labels.print"];
  await login(page, "el");
  await page.goto("./#/admin/labels?store=DS5");
  await expect(page.getByTestId("plate-DB-1")).toBeVisible();
  await expect(page.locator('main a[href*="/admin/branch/"]')).toHaveCount(0);
});

test("the new dialogs and catalog rows fit a 320 px phone in both languages", async ({ page }) => {
  await login(page, "admin");
  await page.setViewportSize({ width: 320, height: 700 });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".modal")].every((m) => m.scrollWidth <= m.clientWidth + 1))).toBe(true);
  for (const lang of ["ar", "en"] as const) {
    await page.goto("./#/admin"); await setLang(page, lang);
    await page.goto("./#/admin/assets?store=DS5&dept=ac");
    await page.getByTestId("reg-add-AC").click(); await fits(); await page.keyboard.press("Escape");
    await page.goto("./#/admin/assets?tab=catalog"); await page.getByTestId("cat-dept-electrical").click(); await fits();
    await page.screenshot({ path: `test-results/shots/v130-catalog-320-${lang}.png` });
    await page.goto("./#/admin/labels?store=DS5");
    await page.getByTestId("resolver-card").locator("summary").click();
    await page.getByTestId("resolver-url").fill("https://a-very-long-address-for-labels.maintenance.example.com");
    await page.getByTestId("resolver-save").click(); await fits();
    await page.screenshot({ path: `test-results/shots/v130-resolver-320-${lang}.png` });
    await page.keyboard.press("Escape");
  }
});
