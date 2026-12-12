import { test, expect, type Page } from "@playwright/test";
import { login, mockSupabase, rpcCalls, writes } from "./mock";

async function noHorizontalOverflow(page: Page) {
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(sw, "page must not scroll sideways").toBeLessThanOrEqual(cw + 1);
}

test("admin dashboard shows figures from the database", async ({ page }, info) => {
  await login(page, "admin");
  await expect(page.getByRole("heading", { level: 1, name: "لوحة المتابعة" })).toBeVisible();
  await expect(page.getByText("من 66").first()).toBeVisible();
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-dashboard.png`, fullPage: false });
});

test("admin pages render without overflow", async ({ page }, info) => {
  await login(page, "admin");
  for (const [hash, name] of [["#/admin/stores", "stores"], ["#/admin/issues", "issues"], ["#/admin/equipment", "equipment"], ["#/admin/inspections", "inspections"], ["#/admin/staff", "staff"], ["#/admin/settings", "settings"]]) {
    await page.goto(`./${hash}`);
    await expect(page.locator("main h1")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await noHorizontalOverflow(page);
    await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-${name}.png` });
  }
});

test("language switch flips direction and keeps the page", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/stores");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.getByRole("button", { name: "EN" }).first().click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.locator("main h1")).toContainText("Stores");
  await expect(page).toHaveURL(/#\/admin\/stores/);
});

test("technician sees only own stores and can complete an inspection", async ({ page }, info) => {
  await login(page, "tech");
  await expect(page.locator("main h1")).toContainText("(13)");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-tech-stores.png` });
  await page.getByRole("button", { name: /ابدأ الفحص|كمّل المسودة/ }).first().click();
  await expect(page.getByText("المجموع مظبوط")).toBeVisible();
  // break the tally → cannot advance
  await page.locator(".counter").first().getByRole("button", { name: "−" }).click();
  await expect(page.locator(".tally.bad")).toBeVisible();
  await page.getByRole("button", { name: "التالي" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  // mark one as damaged → valid again
  await page.locator(".counter").nth(1).getByRole("button", { name: "+" }).click();
  await expect(page.locator(".tally.ok")).toBeVisible();
  await page.screenshot({ path: `test-results/shots/${info.project.name}-tech-step1.png` });
  // built-in steps + any custom equipment assigned to the store, until the review step
  for (let i = 0; i < 12 && !(await page.getByRole("button", { name: "إرسال الفحص" }).isVisible()); i++) await page.getByRole("button", { name: "التالي" }).click();
  await expect(page.getByText("أعطال هتتفتح تلقائياً")).toBeVisible();
  await noHorizontalOverflow(page);
  await page.getByRole("button", { name: "إرسال الفحص" }).click();
  await expect(page.getByText("INS-TEST-0001")).toBeVisible();
});

test("technician can sign in with mobile/username + PIN", async ({ page }) => {
  await mockSupabase(page, "tech");
  await page.goto("./");
  await page.getByRole("tab", { name: "PIN" }).click();
  await page.getByLabel(/اسم المستخدم/).fill("01012345678");
  await page.getByLabel(/PIN/).fill("1111");
  await page.getByRole("button", { name: "تسجيل الدخول" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel(/PIN/).fill("2580");
  await page.getByRole("button", { name: "تسجيل الدخول" }).click();
  await expect(page.locator("main h1")).toContainText("(13)");
  await expect(page.getByText("فعّل الدخول السريع بـ PIN")).toBeVisible();
});

for (const mode of ["password", "pin"]) test(`sign-in screen fits the screen width (${mode})`, async ({ page }) => {
  await page.addInitScript((m) => localStorage.setItem("fs-login-mode", m), mode);
  await mockSupabase(page, "tech");
  await page.goto("./");
  await page.waitForTimeout(400);
  const overflow = await page.evaluate(() => {
    const card = document.querySelector(".login .box")!.getBoundingClientRect();
    const outOfScreen = [...document.querySelectorAll(".login *")].some((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > innerWidth + 1 || b.left < -1); });
    const outOfCard = [...document.querySelectorAll(".login .box *")].some((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > card.right + 1 || b.left < card.left - 1); });
    return outOfScreen || outOfCard;
  });
  expect(overflow, "no sign-in element may stick out of the screen").toBe(false);
});

test("custom equipment added by the admin appears as an inspection step", async ({ page }) => {
  await login(page, "tech");
  await page.getByRole("button", { name: /ابدأ الفحص|كمّل المسودة/ }).first().click();
  for (let i = 0; i < 12 && !(await page.getByRole("heading", { name: "كشافات الطوارئ" }).isVisible()); i++) await page.getByRole("button", { name: "التالي" }).click();
  await expect(page.getByRole("heading", { name: "كشافات الطوارئ" })).toBeVisible();
  await expect(page.getByText("المجموع مظبوط (3)")).toBeVisible();
});

test("fire alarm: overall status is calculated and a faulty item needs its own comment", async ({ page }, info) => {
  await login(page, "tech");
  await page.getByRole("button", { name: /ابدأ الفحص|كمّل المسودة/ }).first().click();
  for (let i = 0; i < 12 && !(await page.getByRole("heading", { name: "نظام إنذار الحريق" }).isVisible()); i++) await page.getByRole("button", { name: "التالي" }).click();
  // no manual "overall status" choice any more
  await expect(page.getByRole("radiogroup", { name: "الحالة العامة للنظام" })).toHaveCount(0);
  await expect(page.getByTestId("al-overall")).toHaveText("يعمل بشكل طبيعي");
  // one faulty item → overall becomes "fault" and a mandatory comment appears
  await page.getByRole("radiogroup", { name: "أجهزة الإنذار الصوتي" }).getByRole("radio", { name: "خلل" }).click();
  await expect(page.getByTestId("al-overall")).toHaveText("يوجد عطل");
  await expect(page.getByTestId("al-sounders-rmk")).toBeVisible();
  await page.getByRole("button", { name: "التالي" }).click();
  await expect(page.getByRole("alert")).toContainText("اكتب تعليق");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-tech-alarm.png` });
  // back to healthy → comment no longer required
  await page.getByRole("radiogroup", { name: "أجهزة الإنذار الصوتي" }).getByRole("radio", { name: "تعمل" }).click();
  await expect(page.getByTestId("al-sounders-rmk")).toHaveCount(0);
  await expect(page.getByTestId("al-overall")).toHaveText("يعمل بشكل طبيعي");
  // faulty again, with comment → can continue and submit
  await page.getByRole("radiogroup", { name: "أجهزة الإنذار الصوتي" }).getByRole("radio", { name: "خلل" }).click();
  await page.getByTestId("al-sounders-rmk").fill("الجرس في المخزن مش بيضرب");
  await page.getByRole("button", { name: "التالي" }).click();
  for (let i = 0; i < 12 && !(await page.getByRole("button", { name: "إرسال الفحص" }).isVisible()); i++) await page.getByRole("button", { name: "التالي" }).click();
  rpcCalls.length = 0;
  await page.getByRole("button", { name: "إرسال الفحص" }).click();
  await expect(page.getByText("INS-TEST-0001")).toBeVisible();
  const sent = rpcCalls.find((c) => c.fn === "submit_inspection")!.body.p as { al: Record<string, string> };
  expect(sent.al.system).toBe("fault");
  expect(sent.al.sounders_rmk).toBe("الجرس في المخزن مش بيضرب");
  expect(sent.al.battery_rmk).toBeUndefined();
});

test("admin dashboard shows the Saturday → Friday week", async ({ page }) => {
  await login(page, "admin");
  await expect(page.getByTestId("week-range")).toContainText("من السبت");
  await expect(page.getByTestId("week-range")).toContainText("للجمعة");
});

test("admin registers refrigeration / AC units per branch (1–15 per type)", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets");
  await expect(page.locator("main h1")).toContainText("معدات التبريد والتكييف");
  await page.getByTestId("branch-list").getByRole("button", { name: /Lebanon Square/ }).click();
  const re = page.getByTestId("reg-RE");
  await expect(re.getByRole("button")).toHaveCount(15);                               // numbers 1 … 15, never 16
  await expect(re.getByRole("button", { name: "RE-3 مسجّل" })).toHaveAttribute("aria-pressed", "true");
  await expect(re.getByRole("button", { name: "RE-4 مش مسجّل" })).toHaveAttribute("aria-pressed", "false");
  writes.length = 0;
  await re.getByRole("button", { name: "RE-4 مش مسجّل" }).click();
  await expect.poll(() => writes.find((w) => w.table === "assets")?.body).toEqual([{ store_code: "DS5", type_code: "RE", number: 4 }]);
  await expect(page.getByTestId("reg-AC").getByRole("button", { name: "AC 2" })).toBeVisible();
  writes.length = 0;
  await page.getByTestId("reg-AC").getByRole("button", { name: /إضافة تكييف/ }).click();
  await expect.poll(() => writes.find((w) => w.table === "assets")?.body).toEqual([{ store_code: "DS5", type_code: "AC", number: 3 }]);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-assets.png`, fullPage: true });
});

test("admin assigns up to two refrigeration technicians per zone", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?tab=techs");
  const z1 = page.getByTestId("zone-Zone 1");
  await expect(z1.getByTestId("zt-refrigeration")).toContainText("Karim");
  await expect(z1.getByTestId("zt-refrigeration")).toContainText("Mostafa");
  await expect(z1.getByTestId("zt-refrigeration")).toContainText("أقصى عدد فنيين اتنين");
  await expect(z1.getByTestId("zt-refrigeration").getByRole("combobox")).toHaveCount(0);
  await expect(z1.getByTestId("zt-ac")).toContainText("Walid");
  const z2 = page.getByTestId("zone-Zone 2").getByTestId("zt-refrigeration");
  writes.length = 0;
  await z2.getByRole("combobox").selectOption({ label: "Karim" });
  await expect.poll(() => writes.find((w) => w.table === "zone_technicians")?.body)
    .toEqual({ zone_id: "59bd0a55-1cfb-474e-beec-09c16192a227", staff_id: "c1000000-0000-4000-8000-000000000001", discipline: "refrigeration" });
  await noHorizontalOverflow(page);
});

test("admin user form: branch manager needs a branch", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/staff");
  await expect(page.getByText("مدير فرع").first()).toBeAttached();   // role column is hidden in the phone card layout
  await page.getByRole("button", { name: /إضافة مستخدم|إضافة/ }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("combobox").first().selectOption("branch_manager");
  await expect(dlg.getByText("اختار الفرع لمدير الفرع")).toBeVisible();
  await dlg.locator("input").first().fill("New manager");
  await expect(dlg.getByRole("button", { name: "حفظ" })).toBeDisabled();
});

for (const [who, expected, hidden] of [["bm", "Lebanon Square", "Maadi"], ["rf", "Lebanon Square", "AC 1"], ["ac", "AC 1", "RE-1"]] as const) {
  test(`${who}: lands on the maintenance home and sees only own scope`, async ({ page }, info) => {
    await login(page, who);
    await expect(page).toHaveURL(/#\/m$/);
    await expect(page.getByTestId("maint-stores")).toContainText(expected);
    await expect(page.getByTestId("maint-stores")).not.toContainText(hidden);
    // fire-safety and admin pages are not reachable
    await page.goto("./#/tech");
    await expect(page).toHaveURL(/#\/m$/);
    await page.goto("./#/admin/assets");
    await expect(page).toHaveURL(/#\/m$/);
    await noHorizontalOverflow(page);
    await page.screenshot({ path: `test-results/shots/${info.project.name}-${who}-home.png` });
  });
}
