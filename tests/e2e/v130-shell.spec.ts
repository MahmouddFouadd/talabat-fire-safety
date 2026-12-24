import { expect, test, type Page } from "@playwright/test";
import { dashViews, login, mockSupabase, permsOverride, resetDashViews, tap } from "./mock";

test.beforeEach(({}, info) => { test.skip(!["desktop-1440", "android-pixel7"].includes(info.project.name), "one desktop and one phone are enough"); });

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: JSON.stringify(body) });
/** every menu entry, from the rail (desktop) or the bottom bar and its "More" sheet (phone) */
async function menu(page: Page) {
  const names = (sel: string) => page.locator(sel).evaluateAll((l) => l.map((a) => a.getAttribute("aria-label") ?? a.textContent?.trim() ?? ""));
  const all = await names(".rail .navi:visible, .bnav button:visible");
  const more = page.getByTestId("bnav-more");
  if (await more.isVisible()) {
    await more.click();
    all.push(...await names(".modal .navi"));
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  return all.map((x) => x.replace(/\d+$/, ""));
}
async function signInForm(page: Page, id: string, secret: string, pin = false) {
  if (pin) await page.getByRole("tab", { name: "PIN" }).click();
  await page.locator("form input:not([type=checkbox])").first().fill(id);
  await page.locator("form input:not([type=checkbox])").nth(1).fill(secret);
}
const account = (page: Page) => page.getByTestId("account").click();

test("the menu follows the permissions the person really has", async ({ page }) => {
  permsOverride.rf = ["equipment.view", "faults.view", "reports.performance", "labels.templates"];        // audits denied, two screens given
  try {
    await login(page, "rf");
    await expect.poll(() => menu(page)).toEqual(expect.arrayContaining(["أعطال التبريد", "أداء الفنيين", "لوحات المعدات (QR)", "الإشعارات"]));
    expect(await menu(page)).not.toContain("الفحوصات");
    await page.goto("./#/audits");
    await expect(page.locator(".toast", { hasText: "مش مسموحة لحسابك" })).toBeVisible();                       // sent home, and told why
    await expect(page).toHaveURL(/#\/m$/);
    await page.goto("./#/admin/labels");
    await expect(page).toHaveURL(/#\/admin\/labels$/);
  } finally { delete permsOverride.rf; }
});

test("a technician with team.manage opens the teams", async ({ page }) => {
  permsOverride.tech = ["team.manage"];
  try {
    await login(page, "tech");
    await expect.poll(() => menu(page)).toContain("الفرق");
    await page.goto("./#/teams");
    await expect(page.locator("main h1")).toContainText("الفرق");
    await expect(page).toHaveURL(/#\/teams/);
  } finally { delete permsOverride.tech; }
});

test("sign-in remembers the number only when asked, and never a failed one", async ({ page }) => {
  await mockSupabase(page, "tech");
  await page.goto("./");
  const id = page.locator("form input:not([type=checkbox])").first();
  await signInForm(page, "01000000000", "1111", true);
  await page.getByTestId("login-remember").check();
  await page.locator(".lbtn").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.reload();
  await expect(id).toHaveValue("");
  for (const keep of [false, true]) {
    await signInForm(page, "tech002", "2580", true);
    await page.getByTestId("login-remember").setChecked(keep);
    await page.locator(".lbtn").click();
    await page.locator("main h1").waitFor();
    await account(page);
    await page.getByTestId("sign-out").click();
    await expect(page.locator(".lbtn")).toBeVisible();
    await page.reload();
    await expect(id).toHaveValue(keep ? "tech002" : "");
  }
});

test("a locked PIN says until when, or that a new PIN is needed", async ({ page }) => {
  await mockSupabase(page, "tech");
  let until: string | undefined = "infinity";
  await page.route(/functions\/v1\/pin-login/, (r) => (r.request().method() === "OPTIONS" ? r.fallback() : r.fulfill(json({ error: "LOCKED", until }, 423))));
  await page.goto("./");
  await signInForm(page, "tech002", "1111", true);
  await page.locator(".lbtn").click();
  await expect(page.getByRole("alert")).toContainText("احفظ PIN جديد");
  until = new Date(Date.now() + 15 * 60_000).toISOString();
  await page.locator(".lbtn").click();
  await expect(page.getByRole("alert")).toContainText(/بعد الساعة \d/);
});

test("sign out: this device by default, every device after a question", async ({ page }) => {
  await login(page, "tech");
  const scopes: (string | null)[] = [];
  page.on("request", (r) => { if (r.url().includes("/auth/v1/logout")) scopes.push(new URL(r.url()).searchParams.get("scope")); });
  await account(page);
  await page.getByTestId("sign-out-all").click();
  await page.getByTestId("confirm-no").click();
  expect(scopes).toEqual([]);
  await page.getByTestId("sign-out").click();
  await expect(page.locator(".lbtn")).toBeVisible();
  expect(scopes).not.toContain("global");
  await login(page, "tech");
  await account(page);
  await page.getByTestId("sign-out-all").click();
  await page.getByTestId("confirm-yes").click();
  await expect(page.locator(".lbtn")).toBeVisible();
  expect(scopes).toContain("global");
});

test("a person changes their own password; a wrong current one or a refusal is explained", async ({ page }) => {
  await login(page, "tech");
  let current = false; let updates = 0;
  await page.route(/auth\/v1\/token\?grant_type=password/, (r) => (current || r.request().method() === "OPTIONS" ? r.fallback() : r.fulfill(json({ code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400))));
  await page.route(/auth\/v1\/user/, (r) => {
    if (r.request().method() !== "PUT") return r.fallback();
    return ++updates === 1 ? r.fulfill(json({ code: "same_password", error_code: "same_password", msg: "New password should be different" }, 422)) : r.fallback();
  });
  await account(page);
  await page.getByTestId("my-password").click();
  const save = page.getByTestId("pw-save"); const err = page.getByRole("dialog").getByRole("alert");
  await page.getByTestId("pw-current").fill("Old-password-1");
  await page.getByTestId("pw-new").fill("a1".repeat(37)); await page.getByTestId("pw-again").fill("a1".repeat(37));
  await save.click();
  await expect(err).toContainText("72");
  await page.getByTestId("pw-new").fill("New-password-22"); await page.getByTestId("pw-again").fill("New-password-22");
  await save.click();
  await expect(err).toContainText("الحالية غلط");
  expect(updates).toBe(0);
  current = true;
  await save.click();
  await expect(err).toContainText("غير القديمة");
  await save.click();
  await expect(page.locator(".toast.ok")).toContainText("كلمة المرور اتغيّرت");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("main h1")).toBeVisible();
});

test("PIN window: a failed read is an error, removing asks first", async ({ page }) => {
  await login(page, "rf");
  let ok = false; const removed: string[] = [];
  await page.route(/rpc\/my_pin_status/, (r) => (r.request().method() === "OPTIONS" ? r.fallback() : ok ? r.fulfill(json({ has_pin: true, locked: false })) : r.fulfill(json({ message: "boom" }, 400))));
  await page.route(/rpc\/clear_my_pin/, (r) => { if (r.request().method() === "OPTIONS") return r.fallback(); removed.push(r.request().url()); return r.fulfill(json(null)); });
  await account(page);
  await page.getByRole("dialog").getByRole("button", { name: /PIN/ }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /حاول تاني|إعادة/ })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("pin-state")).toHaveCount(0);
  ok = true;
  await page.getByRole("dialog").getByRole("button", { name: /حاول تاني|إعادة/ }).click();
  await expect(page.getByTestId("pin-state")).toBeVisible();
  await page.getByTestId("pin-remove").click();
  await page.getByTestId("confirm-no").click();
  expect(removed).toEqual([]);
  await page.getByTestId("pin-remove").click();
  await page.getByTestId("confirm-yes").click();
  await expect.poll(() => removed.length).toBeGreaterThan(0);
});

test("a form asks before it is lost; an untouched one closes; Tab stays inside and focus comes back", async ({ page }) => {
  await login(page, "tech");
  const openForm = async () => { await account(page); await page.getByTestId("my-password").click(); await expect(page.getByTestId("pw-current")).toBeFocused(); };
  await openForm();
  for (let i = 0; i < 9; i++) { await page.keyboard.press("Tab"); expect(await page.evaluate(() => !!document.activeElement?.closest(".modal"))).toBe(true); }
  for (let i = 0; i < 9; i++) { await page.keyboard.press("Shift+Tab"); expect(await page.evaluate(() => !!document.activeElement?.closest(".modal"))).toBe(true); }
  await page.keyboard.press("Escape");                                                                     // nothing typed
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openForm();
  await page.getByTestId("pw-current").fill("typed");
  await page.locator(".overlay").first().click({ position: { x: 4, y: 4 } });
  await page.getByTestId("confirm-no").click();
  await expect(page.getByTestId("pw-current")).toHaveValue("typed");
  await page.keyboard.press("Escape");
  await page.getByTestId("confirm-yes").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await account(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("account")).toBeFocused();
});

test("an error message stays until it is closed", async ({ page }) => {
  await login(page, "tech");
  await page.route(/auth\/v1\/logout/, (r) => (r.request().method() === "OPTIONS" ? r.fallback() : r.fulfill(json({ msg: "boom" }, 500))));
  await account(page);
  await page.getByTestId("sign-out-all").click();
  await page.getByTestId("confirm-yes").click();
  const bad = page.locator(".toast.bad");
  await expect(bad).toBeVisible();
  await page.waitForTimeout(4500);
  await expect(bad).toBeVisible();
  await expect(page.locator("main h1")).toBeVisible();                                                      // still signed in
  await bad.getByRole("button", { name: "إغلاق" }).click();
  await expect(bad).toHaveCount(0);
});

test("dashboard: a draft survives leaving the screen; failed views block customizing", async ({ page }) => {
  resetDashViews();
  await login(page, "admin");
  await page.getByTestId("dash-edit").click();
  await tap(page.getByTestId("remove-fire_kpis"));
  await page.goto("./#/admin/stores");
  await expect(page.locator("main h1")).toContainText("الفروع");
  await page.goto("./#/admin");
  await expect(page.getByTestId("dash-save")).toBeVisible();
  await expect(page.getByTestId("w-fire_kpis")).toHaveCount(0);
  expect(dashViews).toHaveLength(0);
  await page.getByTestId("dash-cancel").click();
  await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("w-fire_kpis")).toBeVisible();
  await page.route(/dashboard_layouts/, (r) => (r.request().method() === "OPTIONS" ? r.fallback() : r.fulfill(json({ message: "boom" }, 400))));
  await page.reload();
  await expect(page.getByTestId("dash-edit")).toBeDisabled();
  await expect(page.locator(".banner.bad, .errbox, [role=alert]").first()).toBeVisible({ timeout: 15_000 });
});

test("dashboard: numbers open the list they count, and company-wide cards say so", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin?section=refrigeration");
  const act = page.locator("[data-testid^='active-']").first(); const last = page.locator("[data-testid^='last90-']").first();
  await expect(act).toBeVisible();
  expect(await act.getAttribute("href")).not.toContain("from=");
  expect(await last.getAttribute("href")).toMatch(/status=all.*from=|from=.*status=all/);
  await expect(page.locator(".whole")).toHaveCount(0);
  await page.goto("./#/admin?zone=716574a7-a41d-48c0-8de4-a7515c5f4ccc");
  await expect(page.locator(".whole").first()).toContainText("كل المناطق");
  await page.goto("./#/admin/stores?status=done");
  await expect(page.locator("main select").filter({ has: page.locator("option[value=done]") })).toHaveValue("done");
});

test("the app font comes from the app itself", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => { if (/googleapis|gstatic/.test(r.url())) outside.push(r.url()); });
  await login(page, "tech");
  expect(await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.family.includes("Readex") && f.status === "loaded").length; })).toBeGreaterThan(0);
  expect(outside).toEqual([]);
});
