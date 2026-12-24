import { test, expect, type Page, type Route } from "@playwright/test";
import fs from "node:fs";
import { login, rpcCalls, tap, writes } from "./mock";

/* Base quantities must never be replaced by numbers that did not load or that nobody typed.
   Fixture: DS5 has 6 / 0 / 1 / 2, DS4 has 3 emergency lights. The database side is tests/sql/99u. */
const cors = { "access-control-allow-origin": "*" };
const fail = (r: Route) => r.fulfill({ status: 500, contentType: "application/json", headers: cors, body: JSON.stringify({ code: "XX000", message: "SERVER_ERROR" }) });
const refuse = (code: string) => (r: Route) => r.fulfill({ status: 400, contentType: "application/json", headers: cors, body: JSON.stringify({ code: "P0001", message: code }) });
const EQ = /rest\/v1\/store_equipment/; const ITEMS = /rest\/v1\/store_items/;
const sent = (fn: string) => rpcCalls.filter((c) => c.fn === fn).map((c) => c.body);
const direct = () => writes.filter((w) => ["store_equipment", "store_items", "stores"].includes(w.table));
const cell = (page: Page, store: string, type: string) => page.locator("tbody tr").filter({ has: page.locator(`[aria-label^="${store} "]`) }).locator("input").nth(["p6", "co2", "fs", "hc"].indexOf(type));
const save = (page: Page) => page.getByRole("button", { name: /^حفظ/ });
const row = (page: Page, code: string) => page.locator("tr.click").filter({ has: page.getByTestId(`branch-link-${code}`) });

test.beforeEach(() => { rpcCalls.length = 0; writes.length = 0; });

for (const [what, url] of [["fire equipment", EQ], ["added types", ITEMS], ["the list of types", /rest\/v1\/equipment_types/], ["branches", /rest\/v1\/stores\?/]] as const)
  test(`quantities grid: ${what} failed to load — an error with retry, no numbers to edit, nothing saved`, async ({ page }) => {
    await login(page, "admin");
    await page.route(url, fail);
    await page.goto("./#/admin/equipment"); await page.reload();
    await expect(page.locator("main").getByRole("alert")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("main table")).toHaveCount(0); await expect(save(page)).toBeDisabled();
    await page.unroute(url);
    await page.locator("main").getByRole("alert").getByRole("button").click();
    await expect(cell(page, "DS5", "p6")).toHaveValue("6"); await expect(cell(page, "DS5", "hc")).toHaveValue("2");
    expect(direct()).toEqual([]); expect(sent("save_store_quantities")).toEqual([]);
  });

test("quantities grid: internet lost before the page opened — no zeros shown, numbers appear when it is back", async ({ page, context }) => {
  await login(page, "admin");
  // the page's code is already on the device (the service worker keeps it; it is off in tests), its data is not
  const chunk = fs.readdirSync(new URL("../../dist/assets", import.meta.url)).find((f) => /^Equipment-.*\.js$/.test(f));
  await page.evaluate((f) => import(/* @vite-ignore */ `${location.origin}/assets/${f}`), chunk);
  await context.setOffline(true);
  await page.evaluate(() => { location.hash = "#/admin/equipment"; });
  await expect(page.locator("main").getByRole("alert").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("main table")).toHaveCount(0);
  await context.setOffline(false);
  await expect(cell(page, "DS5", "p6")).toHaveValue("6", { timeout: 15_000 });
});

test("quantities grid: slow load — nothing can be edited before the numbers arrive", async ({ page }) => {
  await login(page, "admin");
  await page.route(EQ, async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.fallback(); });
  await page.goto("./#/admin/equipment");
  await expect(page.locator(".spinner").first()).toBeVisible(); await expect(page.locator("main table")).toHaveCount(0);
  await expect(cell(page, "DS5", "p6")).toHaveValue("6");
});

test("quantities grid: only the changed cell is sent, with the number that was on the screen", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/equipment");
  await cell(page, "DS5", "p6").fill("7"); await tap(save(page));
  await expect(page.locator(".toast.ok")).toBeVisible();
  expect(sent("save_store_quantities")).toEqual([{ p_changes: [{ store_code: "DS5", type_code: "p6", from: 6, to: 7 }] }]); expect(direct()).toEqual([]);
});

test("quantities grid: an emptied box blocks saving, and a registered number becomes 0 only after a confirmation", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/equipment");
  await cell(page, "DS5", "p6").fill(""); await expect(save(page)).toBeDisabled();
  await cell(page, "DS5", "p6").fill("0"); await tap(save(page));
  const box = page.getByRole("dialog"); await expect(box).toContainText("DS5");
  await box.getByRole("button", { name: "إلغاء" }).click();
  expect(sent("save_store_quantities")).toEqual([]);
  // the bulk box: empty is not 0 either
  await page.locator(".bulkbar select").selectOption("p6"); await page.locator(".bulkbar input").fill("");
  await expect(page.locator(".bulkbar button")).toBeDisabled();
});

for (const [what, answer] of [["the connection drops", (r: Route) => r.abort()], ["the server refuses", fail]] as const)
  test(`quantities grid: ${what} while saving — the edit stays on the screen and the retry sends the same change`, async ({ page }) => {
    await login(page, "admin");
    await page.goto("./#/admin/equipment");
    await cell(page, "DS5", "p6").fill("7");
    await page.route(/rpc\/save_store_quantities/, answer);
    await tap(save(page)); await expect(page.locator(".toast.bad")).toBeVisible();
    await expect(cell(page, "DS5", "p6")).toHaveValue("7");
    await page.unroute(/rpc\/save_store_quantities/);
    await tap(save(page)); await expect(page.locator(".toast.ok")).toBeVisible();
    expect(sent("save_store_quantities")).toEqual([{ p_changes: [{ store_code: "DS5", type_code: "p6", from: 6, to: 7 }] }]);
  });

test("quantities grid: someone else changed the number — nothing saved, both numbers shown, the second save is on the new number", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/equipment");
  await cell(page, "DS5", "p6").fill("7");
  await page.route(/rpc\/save_store_quantities/, refuse("QTY_CHANGED"));
  const rows = JSON.parse(fs.readFileSync(new URL("./fixtures/store_equipment.json", import.meta.url), "utf8")) as { store_code: string }[];
  await page.route(EQ, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(rows.map((x) => (x.store_code === "DS5" ? { ...x, p6_qty: 9 } : x))) }));
  await tap(save(page));
  await expect(page.getByTestId("qty-moved")).toContainText("DS5"); await expect(cell(page, "DS5", "p6")).toHaveValue("7");
  await page.unroute(/rpc\/save_store_quantities/);
  // the error message stays, but it never covers the page's buttons, even scrolled to the very top
  const msg = page.locator(".toast.bad"); await expect(msg).toBeVisible(); await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(async () => { const m = await msg.boundingBox(); const b = await save(page).boundingBox(); return !!m && !!b && b.y >= m.y + m.height; }).toBe(true);
  await tap(save(page)); await expect(page.locator(".toast.ok")).toBeVisible();
  expect(sent("save_store_quantities")).toEqual([{ p_changes: [{ store_code: "DS5", type_code: "p6", from: 9, to: 7 }] }]);
});

test("branch form: quantities failed to load — said so, and saving the name does not touch them", async ({ page }) => {
  await login(page, "admin");
  await page.route(EQ, fail);
  await page.goto("./#/admin/stores"); await page.reload();
  await row(page, "DS5").locator("td").first().click();
  const box = page.getByRole("dialog");
  await expect(box.getByRole("alert")).toBeVisible({ timeout: 15_000 }); await expect(box.locator('input[type="number"]')).toHaveCount(0);
  await box.locator("input").nth(1).fill("DS5 new name"); await box.getByRole("button", { name: "حفظ" }).click();
  await expect(page.locator(".toast.ok")).toBeVisible();
  const [b] = sent("admin_save_store"); expect(b).toMatchObject({ p_is_new: false, p_store: { store_code: "DS5", name: "DS5 new name" }, p_changes: [] }); expect(direct()).toEqual([]);
});

test("branch form: opened before the quantities arrived — the real numbers appear, and only a typed one is sent", async ({ page }) => {
  await login(page, "admin");
  await page.route(EQ, async (r) => { await new Promise((x) => setTimeout(x, 3000)); await r.fallback(); });
  await page.goto("./#/admin/stores"); await page.reload();
  await row(page, "DS5").locator("td").first().click();
  const n = page.getByRole("dialog").locator('input[type="number"]');
  await expect(n).toHaveCount(0); await expect(n.nth(0)).toHaveValue("6"); await expect(n.nth(3)).toHaveValue("2");
  await n.nth(0).fill(""); await page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByRole("dialog")).toContainText("0–9999"); expect(sent("admin_save_store")).toEqual([]);
  await n.nth(0).fill("8"); await page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click();
  await expect(page.locator(".toast.ok")).toBeVisible();
  expect(sent("admin_save_store")[0].p_changes).toEqual([{ store_code: "DS5", type_code: "p6", from: 6, to: 8 }]);
});

test("technician: quantities that failed to load are an error with retry, not \"not registered\"", async ({ page }) => {
  await login(page, "tech");
  await page.route(EQ, fail);
  await page.reload();
  await expect(page.locator("main").getByRole("alert")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("main")).not.toContainText("الكميات الأساسية");
  await page.unroute(EQ); await page.locator("main").getByRole("alert").getByRole("button").click();
  await expect(page.locator(".sc .eq").first()).toBeVisible();
});

test("sign-in page of a build without a database says it is a preview", async ({ page }) => {
  await page.goto("./"); await expect(page.getByTestId("preview-isolated")).toBeVisible();
});

/* The form and the grid when someone else, or a lost answer, changed the numbers underneath. */
const eqRows = JSON.parse(fs.readFileSync(new URL("./fixtures/store_equipment.json", import.meta.url), "utf8")) as { store_code: string }[];
const eqWith = (p6: number) => (r: Route) => r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(eqRows.map((x) => (x.store_code === "DS5" ? { ...x, p6_qty: p6 } : x))) });
const openForm = async (page: Page) => { await page.goto("./#/admin/stores"); await row(page, "DS5").locator("td").first().click(); return page.getByRole("dialog"); };

test("branch form: someone else changed the number — the typed number stays, and the second save sends it", async ({ page }) => {
  await login(page, "admin");
  const box = await openForm(page); const n = box.locator('input[type="number"]').nth(0);
  await expect(n).toHaveValue("6"); await n.fill("8");
  await page.route(/rpc\/admin_save_store/, refuse("QTY_CHANGED")); await page.route(EQ, async (r) => { await new Promise((x) => setTimeout(x, 1500)); await eqWith(7)(r); });
  await box.getByRole("button", { name: "حفظ" }).click(); await expect(page.locator(".toast.bad")).toBeVisible();
  await box.locator('input[type="number"]').nth(3).fill("5");   // typed while the new numbers are still loading
  await expect(box.getByTestId("qty-moved")).toBeVisible(); await expect(n).toHaveValue("8");
  await page.unroute(/rpc\/admin_save_store/); await box.getByRole("button", { name: "حفظ" }).click();
  await expect(page.locator(".toast.ok")).toBeVisible();
  expect(sent("admin_save_store").map((b) => b.p_changes)).toEqual([[{ store_code: "DS5", type_code: "p6", from: 7, to: 8 }, { store_code: "DS5", type_code: "hc", from: 2, to: 5 }]]);
});

test("branch form: saving without internet fails at once, and nothing is sent later after Cancel", async ({ page, context }) => {
  await login(page, "admin");
  const box = await openForm(page); await box.locator('input[type="number"]').nth(0).fill("8");
  const RPC = /rpc\/admin_save_store/; let tries = 0;   // a routed request is answered even offline, so it is cut here
  await page.route(RPC, (r) => { tries++; return r.abort("internetdisconnected"); });
  await context.setOffline(true); await box.getByRole("button", { name: "حفظ" }).click();
  await expect(page.locator(".toast.bad")).toBeVisible(); await box.getByRole("button", { name: "إلغاء" }).click();
  await page.unroute(RPC); await context.setOffline(false); await page.waitForTimeout(1500);
  expect(tries).toBeLessThanOrEqual(1);   // Safari refuses it before it leaves the page; Chrome tries once
  expect(sent("admin_save_store")).toEqual([]); expect(direct()).toEqual([]);
});

test("quantities grid: saved, but loading again failed — the saved number is shown, not the old one", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/equipment"); await cell(page, "DS5", "p6").fill("7");
  await page.route(EQ, fail); await tap(save(page));
  await expect(page.locator(".toast.ok")).toBeVisible(); await expect(save(page)).toBeDisabled();
  await expect(cell(page, "DS5", "p6")).toHaveValue("7"); await expect(cell(page, "DS5", "hc")).toHaveValue("2");
});

test("quantities grid: locked while saving, so an edit cannot be lost; a lost answer shows the real number", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/equipment"); await cell(page, "DS5", "p6").fill("7");
  await page.route(/rpc\/save_store_quantities/, async (r) => { await new Promise((x) => setTimeout(x, 1200)); await r.abort(); });
  await page.route(EQ, eqWith(7));   // the server did save it
  await tap(save(page)); await expect(cell(page, "DS5", "p6")).toBeDisabled(); await expect(page.locator(".bulkbar button")).toBeDisabled();
  await expect(page.locator(".toast.bad")).toBeVisible(); await expect(cell(page, "DS5", "p6")).toBeEnabled();
  await page.unroute(/rpc\/save_store_quantities/);
  await expect(save(page)).toBeDisabled(); await expect(cell(page, "DS5", "p6")).toHaveValue("7");   // nothing left to save: the 7 is there
  await cell(page, "DS5", "p6").fill("6"); await tap(save(page)); await expect(page.locator(".toast.ok")).toBeVisible();
  expect(sent("save_store_quantities").at(-1)).toEqual({ p_changes: [{ store_code: "DS5", type_code: "p6", from: 7, to: 6 }] });
});
