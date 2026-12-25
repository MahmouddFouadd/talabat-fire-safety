import { ROUTES } from "./routes";
import { test, expect, type Page } from "@playwright/test";
import jsQR from "jsqr";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DB, dashViews, forgetCopy, login, openFilters, setLang, tap, missingColumns, missingRpc, missingTables, mockSupabase, myFireIssues, permsOverride, removed, resetDashViews, rpcCalls, slowTables, uploads, withDeptSettings, withElectrical, writes } from "./mock";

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
  await setLang(page, "en");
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
  await tap(page.getByRole("button", { name: "التالي" }));
  await expect(page.getByRole("alert")).toBeVisible();
  // mark one as damaged → valid again
  await page.locator(".counter").nth(1).getByRole("button", { name: "+" }).click();
  await expect(page.locator(".tally.ok")).toBeVisible();
  await page.screenshot({ path: `test-results/shots/${info.project.name}-tech-step1.png` });
  // built-in steps + any custom equipment assigned to the store, until the review step
  for (let i = 0; i < 12 && !(await page.getByRole("button", { name: "إرسال الفحص" }).isVisible()); i++) await tap(page.getByRole("button", { name: "التالي" }));
  await expect(page.getByText("أعطال هتتفتح تلقائياً")).toBeVisible();
  await noHorizontalOverflow(page);
  await page.getByRole("button", { name: "إرسال الفحص" }).click();
  await page.getByTestId("confirm-yes").click();                                                    // sections nobody touched are named before sending
  await expect(page.getByText("INS-TEST-0001")).toBeVisible();
});

test("technician can sign in with mobile/username + PIN", async ({ page }) => {
  await mockSupabase(page, "tech");
  await page.goto("./");
  const helper = page.locator(".sub").first();
  const passwordHelper = "سجّل دخولك باسم المستخدم وكلمة المرور";                              // the configured public message (fixture public_settings)
  await expect(helper).toHaveText(passwordHelper);
  await page.getByRole("tab", { name: "PIN" }).click();
  await expect(helper).toHaveText("ادخل الـ PIN مع رقم موبايلك أو اسم المستخدم.");              // QA-001: PIN mode names the PIN
  await page.getByRole("tab", { name: "كلمة المرور" }).click();
  await expect(helper).toHaveText(passwordHelper);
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

test("fire technician: notifications inbox; an issue update opens the issue, and from it the branch", async ({ page }) => {
  await login(page, "tech");
  await page.route(/rest\/v1\/issues\?.*id=eq\.i0000007/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ id: "i0000007-0000-4000-8000-000000000000", issue_code: "ISS-0007", store_code: "DS1", equipment: "al", description: "السرينة مش شغالة", priority: "high", status: "assigned", assigned_to: "x", created_at: "2026-12-12T08:00:00+00:00", resolved_at: null, resolution_notes: null }) }));
  await expect(page.getByTestId("bell")).toHaveAccessibleName(/\(1\)/);
  await page.getByTestId("bell").click();
  await expect(page).toHaveURL(/#\/inbox$/);
  await expect(page.getByTestId("inbox")).toContainText("ISS-0007");
  await expect(page.getByTestId("inbox")).toContainText("روح الفرع بكرة");
  await page.getByTestId("inbox").getByRole("button").first().click();
  await expect(page).toHaveURL(/#\/inbox\?issue=i0000007/);
  await expect(page.getByTestId("issue-read")).toContainText("السرينة");
  await page.getByTestId("issue-inspect").click();
  await expect(page).toHaveURL(/#\/tech\/inspect\/DS1$/);
  await noHorizontalOverflow(page);
});

test("custom equipment added by the admin appears as an inspection step", async ({ page }) => {
  await login(page, "tech");
  await page.getByRole("button", { name: /ابدأ الفحص|كمّل المسودة/ }).first().click();
  for (let i = 0; i < 12 && !(await page.getByRole("heading", { name: "كشافات الطوارئ" }).isVisible()); i++) await tap(page.getByRole("button", { name: "التالي" }));
  await expect(page.getByRole("heading", { name: "كشافات الطوارئ" })).toBeVisible();
  await expect(page.getByText("المجموع مظبوط (3)")).toBeVisible();
});

test("fire alarm: overall status is calculated and a faulty item needs its own comment", async ({ page }, info) => {
  await login(page, "tech");
  await page.getByRole("button", { name: /ابدأ الفحص|كمّل المسودة/ }).first().click();
  for (let i = 0; i < 12 && !(await page.getByRole("heading", { name: "نظام إنذار الحريق" }).isVisible()); i++) await tap(page.getByRole("button", { name: "التالي" }));
  // no manual "overall status" choice any more
  await expect(page.getByRole("radiogroup", { name: "الحالة العامة للنظام" })).toHaveCount(0);
  await expect(page.getByTestId("al-overall")).toHaveText("يعمل بشكل طبيعي");
  // one faulty item → overall becomes "fault" and a mandatory comment appears
  await page.getByRole("radiogroup", { name: "أجهزة الإنذار الصوتي" }).getByRole("radio", { name: "خلل" }).click();
  await expect(page.getByTestId("al-overall")).toHaveText("يوجد عطل");
  await expect(page.getByTestId("al-sounders-rmk")).toBeVisible();
  await tap(page.getByRole("button", { name: "التالي" }));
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
  await tap(page.getByRole("button", { name: "التالي" }));
  for (let i = 0; i < 12 && !(await page.getByRole("button", { name: "إرسال الفحص" }).isVisible()); i++) await tap(page.getByRole("button", { name: "التالي" }));
  rpcCalls.length = 0;
  await page.getByRole("button", { name: "إرسال الفحص" }).click();
  await page.getByTestId("confirm-yes").click();                                                    // sections nobody touched are named before sending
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
  await expect(page.locator("main h1")).toContainText("سجل المعدات");
  await page.getByTestId("branch-list").getByRole("button", { name: /Lebanon Square/ }).click();
  const re = page.getByTestId("reg-RE");
  await expect(re.getByRole("button")).toHaveCount(15);                               // numbers 1 … 15, never 16
  await expect(re.getByRole("button", { name: "RE-3 مسجّل" })).toHaveAttribute("aria-pressed", "true");
  await expect(re.getByRole("button", { name: "RE-4 مش مسجّل" })).toHaveAttribute("aria-pressed", "false");
  writes.length = 0;
  await re.getByRole("button", { name: "RE-4 مش مسجّل" }).click();
  await page.getByTestId("reg-confirm").click();                                      // a new unit is confirmed first
  await expect.poll(() => writes.find((w) => w.table === "assets")?.body).toEqual([{ store_code: "DS5", type_code: "RE", number: 4 }]);
  await expect(page.getByTestId("reg-AC").getByRole("button", { name: "AC 2" })).toBeVisible();
  writes.length = 0;
  await page.getByTestId("reg-AC").getByRole("button", { name: /إضافة تكييف/ }).click();
  await expect(page.getByTestId("reg-number")).toHaveValue("3");                      // the first free number, can be changed
  await page.getByTestId("reg-confirm").click();
  await expect.poll(() => writes.find((w) => w.table === "assets")?.body).toEqual([{ store_code: "DS5", type_code: "AC", number: 3 }]);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-assets.png`, fullPage: true });
});

test("admin assigns refrigeration technicians up to the zone's own limit", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?tab=techs");
  const z1 = page.getByTestId("zone-Zone 1");
  await expect(z1.getByTestId("zt-refrigeration")).toContainText("Karim");
  await expect(z1.getByTestId("zt-refrigeration")).toContainText("Mostafa");
  // Zone 1 keeps the limit of 2 it had before the setting existed, and it is full
  await expect(z1.getByTestId("zt-limit")).toHaveText("(الحد 2)");
  await expect(z1.getByTestId("zt-refrigeration")).toContainText("المنطقة دي وصلت للحد الأقصى لفنيين القسم");
  await expect(z1.getByTestId("zt-refrigeration").getByRole("combobox")).toHaveCount(0);
  // Zone 3 has no limit: the add list stays available
  const z3 = page.getByTestId("zone-Zone 3");
  await expect(z3.getByTestId("zt-limit")).toHaveText("(بدون حد)");
  await expect(z3.getByTestId("zt-refrigeration").getByRole("combobox")).toHaveCount(1);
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
  await expect(page.getByText("فني كهرباء").first()).toBeAttached();   // the "technician" role is shown as electrical technician
  await expect(page.getByText("فني سلامة من الحريق")).toHaveCount(0);
  await page.getByRole("button", { name: /إضافة مستخدم|إضافة/ }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("combobox").first().selectOption("branch_manager");
  await expect(dlg.getByText("اختار الفرع لمدير الفرع")).toBeVisible();
  await dlg.locator("input").first().fill("New manager");
  await expect(dlg.getByRole("button", { name: "حفظ" })).toBeDisabled();
});

test("admin user form: refrigeration / AC technicians get one or more zones, shown under Zone technicians", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/staff");
  const karimRow = page.locator("tr").filter({ hasText: "Karim" });
  await expect(karimRow.getByTestId("staff-zones")).toHaveText(/Zone 1|المنطقة 1/);                // from the zone assignments
  await karimRow.getByRole("button", { name: "تعديل" }).click();
  const dlg = page.getByRole("dialog");
  const chips = dlg.getByTestId("staff-zone-chips");
  await expect(chips.getByRole("button", { pressed: true })).toHaveCount(1);                      // Zone 1, his current assignment
  await chips.getByRole("button").nth(1).click();                                                 // + Zone 2
  await chips.getByRole("button").nth(3).click();                                                 // + Zone 4
  writes.length = 0; rpcCalls.length = 0;
  await dlg.getByRole("button", { name: "حفظ", exact: true }).click();
  // the user and all their zones go in one request (tests/sql/99v checks what the database does with it)
  const sent = () => rpcCalls.filter((c) => c.fn === "admin_save_staff").map((c) => (c.body as { p: { id?: string; role: string; zone_id: string; zones: string[] } }).p);
  await expect.poll(() => sent().length).toBe(1);
  expect(sent()[0]).toMatchObject({ id: "c1000000-0000-4000-8000-000000000001", role: "refrigeration_tech" });
  expect(sent()[0].zones).toHaveLength(3);                                                         // Zone 1 kept
  expect(sent()[0].zones).toEqual(expect.arrayContaining(["59bd0a55-1cfb-474e-beec-09c16192a227", "f5b13008-68a2-4ef5-a2dc-c0557bec20a4"]));
  expect(writes.some((w) => w.table === "zone_technicians" || w.table === "staff")).toBe(false);

  // a new AC technician with Zone 2: the assignment is written for the new person, in the AC section
  await page.getByRole("button", { name: /إضافة مستخدم|إضافة/ }).first().click();
  const d2 = page.getByRole("dialog");
  await d2.locator("input").first().fill("New AC tech");
  await d2.getByRole("combobox").first().selectOption("ac_tech");
  await d2.getByTestId("staff-zone-chips").getByRole("button").nth(1).click();
  writes.length = 0;
  await d2.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect.poll(() => sent().length).toBe(2);
  expect(sent()[1]).toMatchObject({ role: "ac_tech", zone_id: "59bd0a55-1cfb-474e-beec-09c16192a227", zones: ["59bd0a55-1cfb-474e-beec-09c16192a227"] });
  expect(sent()[1].id).toBeUndefined();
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

const JPEG = { name: "fault.jpg", mimeType: "image/jpeg", buffer: Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64") };

test("branch manager reports a fault: type → number → comment → photo", async ({ page }, info) => {
  await login(page, "bm");
  await page.getByTestId("home-report").click();
  await expect(page).toHaveURL(/#\/faults\/new$/);
  // only types registered for the branch are offered: the five refrigeration types and AC
  await expect(page.getByTestId("fault-type").getByRole("button")).toHaveCount(6);
  await page.getByTestId("fault-type").getByRole("button", { name: /تلاجة تبريد/ }).click();
  await expect(page.getByTestId("fault-number").getByRole("button")).toHaveCount(3);
  await page.getByTestId("fault-number").getByRole("button", { name: "RE-2" }).click();
  await page.getByTestId("fault-desc").fill("التلاجة مش بتبرد");
  rpcCalls.length = 0; uploads.length = 0;
  await page.getByTestId("fault-send").click();
  await expect(page.getByText("لازم صورة واحدة على الأقل.").first()).toBeVisible();     // photo is mandatory
  expect(rpcCalls.find((c) => c.fn === "report_fault")).toBeUndefined();
  await page.getByTestId("fault-photos-input").setInputFiles(JPEG);
  await expect(page.getByTestId("fault-photos").locator("img")).toHaveCount(1);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-bm-report.png`, fullPage: true });
  await page.getByTestId("fault-send").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "report_fault")?.body).toBeTruthy();
  const p = rpcCalls.find((c) => c.fn === "report_fault")!.body.p as { asset_id: string; description: string; photos: string[]; client_id: string };
  expect(p.asset_id).toBe("a0000002-0000-4000-8000-000000000000");
  expect(p.description).toBe("التلاجة مش بتبرد");
  expect(p.photos).toHaveLength(1);
  expect(p.photos[0]).toMatch(/^DS5\/a0000002-0000-4000-8000-000000000000\/[0-9a-f-]{36}\.jpg$/);
  expect(uploads).toEqual(p.photos);                                         // uploaded to the private bucket first
  expect(p.client_id).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page).toHaveURL(/#\/faults\/f0000001/);
  await expect(page.getByTestId("fault-card")).toContainText("RE-2");
});

test("branch manager: a failed report removes the uploaded photos", async ({ page }) => {
  await login(page, "bm");
  await page.route(/rest\/v1\/rpc\/submit_work/, (r) => r.fulfill({ status: 400, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ code: "P0001", message: "PHOTO_NOT_UPLOADED" }) }));
  await page.goto("./#/faults/new");
  await page.getByTestId("fault-type").getByRole("button", { name: /تلاجة تجميد/ }).click();
  await page.getByTestId("fault-number").getByRole("button", { name: "FR-1" }).click();
  await page.getByTestId("fault-desc").fill("x");
  await page.getByTestId("fault-photos-input").setInputFiles(JPEG);
  uploads.length = 0; removed.length = 0;
  await page.getByTestId("fault-send").click();
  await expect(page.getByText("الصورة مترفعتش. حاول تاني.")).toBeVisible();
  await expect.poll(() => removed).toEqual(uploads);
  expect(uploads).toHaveLength(1);
  await expect(page).toHaveURL(/#\/faults\/new$/);
});

test("refrigeration technician: zone faults, notification, repair and resolve", async ({ page }, info) => {
  await login(page, "rf");
  await expect(page.getByTestId("bell")).toHaveAccessibleName(/\(1\)/);     // one unread notification
  await page.getByTestId("bell").click();
  await expect(page.getByTestId("inbox")).toContainText("عطل تبريد جديد — Lebanon Square · RE-2");
  await expect(page.getByTestId("inbox")).not.toContainText("FR-1");          // other people's notifications are not shown
  await page.goto("./#/faults");
  await expect(page.getByTestId("fault-list")).toContainText("RE-2");
  await expect(page.getByTestId("fault-list")).not.toContainText("Maadi");    // another zone
  await page.getByTestId("fault-list").getByRole("link").first().click();
  await expect(page.getByTestId("fault-log")).toContainText("اتبلّغ عن العطل");
  await expect(page.getByTestId("fault-card").locator("img")).toHaveCount(1); // photo through a signed link
  await expect.poll(() => page.getByTestId("fault-card").locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);   // allowed by the CSP
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-rf-fault.png`, fullPage: true });
  rpcCalls.length = 0;
  await page.getByTestId("fault-actions").getByRole("button", { name: /تسجيل إصلاح/ }).click();
  await page.getByTestId("repair-notes").fill("تغيير ريليه الكمبروسر");
  await page.getByTestId("repair-photos-input").setInputFiles(JPEG);
  await page.getByTestId("repair-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "add_repair")?.body).toBeTruthy();
  const r = rpcCalls.find((c) => c.fn === "add_repair")!.body.p as { fault_id: string; notes: string; photos: string[] };
  expect(r.fault_id).toBe("f0000001-0000-4000-8000-000000000000");
  expect(r.notes).toBe("تغيير ريليه الكمبروسر");
  expect(r.photos).toHaveLength(1);
  // Settings → fault closing "manager" (the default): the technician asks to close; the server turns "resolved" into a request
  await page.getByTestId("fault-actions").getByRole("button", { name: "اطلب الإغلاق" }).click();
  await expect(page.getByTestId("status-save")).toBeDisabled();               // resolution notes required
  await page.getByTestId("status-note").fill("اتصلحت واتجربت");
  await page.getByTestId("status-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "update_fault")?.body)
    .toEqual({ p_fault: "f0000001-0000-4000-8000-000000000000", p_status: "resolved", p_note: "اتصلحت واتجربت" });
});

test("unit history shows every fault, repair and the analytics", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
  const st = page.getByTestId("history-stats");
  await expect(st).toContainText("إجمالي الأعطال");
  await expect(st).toContainText("أعطال متكررة (خلال 30 يوم)");
  const faults = page.getByTestId("history-entries").locator("> li[data-kind='fault']");
  await expect(faults).toHaveCount(3);
  await expect(faults.first()).toContainText("تغيير مروحة المكثف");
  await expect(page.getByTestId("history-entries")).toContainText("إصلاح بواسطة Karim");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-unit-history.png`, fullPage: true });
});

test("branch manager reports an AC fault the same way; it goes to the AC technicians", async ({ page }) => {
  await login(page, "bm");
  await page.goto("./#/faults/new");
  await page.getByTestId("fault-type").getByRole("button", { name: /تكييف/ }).click();
  await expect(page.getByTestId("fault-number").getByRole("button")).toHaveCount(2);
  await page.getByTestId("fault-number").getByRole("button", { name: "AC 2" }).click();
  await page.getByTestId("fault-desc").fill("التكييف مش بيبرد");
  await page.getByTestId("fault-photos-input").setInputFiles(JPEG);
  await expect(page.getByText("لفني القسم المسؤول عن الزون (تبريد أو تكييف)")).toBeVisible();
  rpcCalls.length = 0; uploads.length = 0;
  await page.getByTestId("fault-send").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "report_fault")?.body).toBeTruthy();
  const p = rpcCalls.find((c) => c.fn === "report_fault")!.body.p as { asset_id: string; photos: string[] };
  expect(p.asset_id).toBe("a0000009-0000-4000-8000-000000000000");
  expect(p.photos[0]).toMatch(/^DS5\/a0000009-0000-4000-8000-000000000000\//);
  await expect(page.getByText("AC-261212-NEW01")).toBeVisible();                                 // the code the server gave
});

test("AC technician works AC faults only; refrigeration faults stay out of reach", async ({ page }, info) => {
  await login(page, "ac");
  await expect(page.locator('a[href$="#/faults"]').first()).toBeAttached();                      // in the AC technician's menu now
  await page.goto("./#/faults");
  await expect(page.getByRole("heading", { name: "أعطال التكييف" }).first()).toBeVisible();
  const list = page.getByTestId("fault-list");
  await expect(list.locator(".rowitem")).toHaveCount(1);
  await expect(list).toContainText("AC 1");
  await expect(list).not.toContainText("RE-2");
  await list.locator(".rowitem").first().click();
  await expect(page.getByTestId("fault-actions")).toBeVisible();                                 // can record a repair and resolve
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-ac-fault.png`, fullPage: true });
  await page.goto("./#/faults/f0000001-0000-4000-8000-000000000000");                            // a refrigeration fault: RLS returns nothing
  await expect(page.getByTestId("fault-card")).toHaveCount(0);
  await page.goto("./#/faults/new");                                                              // reporting is the branch manager's
  await expect(page).toHaveURL(/#\/m$/);
});

test("refrigeration technician audits a unit with the sheet's readings and photos", async ({ page }, info) => {
  await login(page, "rf");
  await expect(page.getByTestId("due-summary")).toContainText("متأخرة");               // preventive plan: overdue units flagged
  await page.getByRole("link", { name: /^RE-1 — المراجعة الأسبوعية \(متأخرة\)/ }).first().click();
  await expect(page).toHaveURL(/#\/service\/a0000001/);
  const f = page.getByTestId("audit-form");
  rpcCalls.length = 0;
  await tap(page.getByTestId("audit-save"));
  await expect(f.getByText("اختار الحالة.")).toBeVisible();
  expect(rpcCalls.find((c) => c.fn === "submit_asset_audit")).toBeUndefined();
  await f.getByRole("button", { name: "بها مشكلة" }).click();
  await page.getByTestId("audit-notes").fill("الكاوتش مقطوع");
  await page.getByTestId("audit-temp").fill("6°C");
  await page.getByTestId("audit-temp-photo-input").setInputFiles(JPEG);
  await page.getByTestId("audit-digital").fill("5.9");
  await page.getByTestId("audit-digital-photo-input").setInputFiles(JPEG);
  await page.getByTestId("audit-cleaning").fill("تنظيف المكثف");
  await page.getByTestId("audit-cleaning-photo-input").setInputFiles(JPEG);
  await tap(page.getByTestId("audit-save"));
  await expect(f.getByText("مطلوب صورتين.")).toBeVisible();                             // cleaning needs two photos
  await page.getByTestId("audit-cleaning-photo-input").setInputFiles({ ...JPEG, name: "c2.jpg" });
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-rf-audit.png`, fullPage: true });
  uploads.length = 0;
  await tap(page.getByTestId("audit-save"));
  await expect.poll(() => rpcCalls.find((c) => c.fn === "submit_asset_audit")?.body).toBeTruthy();
  const p = rpcCalls.find((c) => c.fn === "submit_asset_audit")!.body.p as Record<string, unknown>;
  expect(p).toMatchObject({ asset_id: "a0000001-0000-4000-8000-000000000000", condition: "problem", notes: "الكاوتش مقطوع", temp_reading: "6°C", digital_reading: "5.9", cleaning_notes: "تنظيف المكثف" });
  expect([(p.temp_photos as string[]).length, (p.digital_photos as string[]).length, (p.cleaning_photos as string[]).length]).toEqual([1, 1, 2]);
  expect(uploads).toHaveLength(4);
  await expect(page).toHaveURL(/#\/asset\/a0000001/);
});

test("AC technician records periodic maintenance with a photo only", async ({ page }) => {
  await login(page, "ac");
  await page.getByRole("link", { name: /^AC 1 — تسجيل صيانة دورية/ }).click();
  rpcCalls.length = 0;
  await page.getByTestId("ac-save").click();
  await expect(page.getByTestId("ac-form").getByText("لازم صورة واحدة على الأقل.")).toBeVisible();
  await page.getByTestId("ac-photo-input").setInputFiles(JPEG);
  await page.getByTestId("ac-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "add_periodic_maintenance")?.body).toBeTruthy();
  const p = rpcCalls.find((c) => c.fn === "add_periodic_maintenance")!.body.p as { asset_id: string; photos: string[]; notes: string | null };
  expect(p.asset_id).toBe("a0000008-0000-4000-8000-000000000000");
  expect(p.photos).toHaveLength(1);
  expect(p.notes).toBeNull();
});

test("admin sets preventive maintenance intervals; unit history shows audits and due status", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?tab=plans");                             // the old tab is read-only and points to the settings page
  await expect(page.getByTestId("plan-RE")).toContainText("محتاجة اعتماد");
  await page.getByTestId("open-maint-settings").click();
  await expect(page).toHaveURL(/#\/admin\/maintenance-settings/);
  await expect(page.getByTestId("plans-unapproved")).toBeVisible();          // today's values are not treated as approved
  await expect(page.getByTestId("plan-RE-needs")).toBeVisible();
  rpcCalls.length = 0;
  await page.getByTestId("plan-FR").getByRole("spinbutton").fill("2");
  await page.getByTestId("plan-FR").getByLabel("وحدة الفترة FR").selectOption("week");
  await page.getByTestId("plan-FR-approved").check();
  await page.getByTestId("plan-FR-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_maintenance_plan")?.body.p).toMatchObject(
    { type_code: "FR", interval_value: 2, interval_unit: "week", approved: true, active: true, due_basis: "last_service", change_effect: "immediate" });
  await noHorizontalOverflow(page);
  await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
  await expect(page.getByTestId("history-due")).toContainText("مستحقة");
  const audit = page.getByTestId("history-entries").locator("> li[data-kind='audit']");
  await expect(audit).toContainText("4°C");
  await expect(audit).toContainText("حرارة الراجع");
  await expect(audit.locator("img")).toHaveCount(4);
});

test("admin weekly achievement: Saturday → Friday, all disciplines, drill-down keeps filters", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/admin/weekly");
  await expect(page.getByTestId("weekly-range")).toContainText("2026-12-12");
  await expect(page.getByTestId("weekly-range")).toContainText("2026-12-18");
  await expect(page.getByTestId("weekly-refrigeration")).toContainText("Karim");
  await expect(page.getByTestId("weekly-refrigeration")).toContainText("Mostafa");          // two technicians in one zone
  await expect(page.getByTestId("weekly-ac").getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  await expect(page.getByTestId("weekly-fire").getByRole("progressbar")).toHaveAttribute("aria-valuenow", "38");
  await expect.poll(() => rpcCalls.some((c) => c.fn === "capture_weekly_snapshots")).toBe(true);   // finished weeks archived on visit
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-weekly.png`, fullPage: true });
  await page.getByTestId("weekly-fire").getByRole("link", { name: /Ayman/ }).click();
  await expect(page).toHaveURL(/#\/admin\/inspections\?tech=131d2d1e-4afc-48f8-8142-fc8394bf8f0e&from=2026-12-12&to=2026-12-18/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/admin\/weekly/);
});

test("refrigeration technician sees only own weekly progress", async ({ page }) => {
  await login(page, "rf");
  await expect(page.getByTestId("my-week")).toHaveCount(1);
  await expect(page.getByTestId("my-week")).toContainText("4");
  await expect(page.getByTestId("my-week")).toContainText("بإيدي: 3");
});

/* ── admin control center ── */
test("admin prints equipment plates with a QR that opens the unit history", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/admin/labels");
  await page.getByTestId("label-branch").selectOption("DS5");
  await expect(page).toHaveURL(/#\/admin\/labels\?store=DS5/);
  await expect(page.getByTestId("plate-RE-1")).toContainText("DS5 - RE1");
  await expect(page.getByTestId("plate-WC-1")).toContainText("DS5 - Walk in Chiller");     // single room: no number, as on the metal plate
  await expect(page.getByTestId("plate-Fresh-1")).toContainText("DS5 - Fresh Room");
  await expect(page.getByTestId("plate-AC 1")).toContainText("DS5 - AC 1");
  const qr = page.getByTestId("plate-RE-1").getByRole("img", { name: /QR DS5 - RE1/ });
  await expect(qr).toBeVisible();
  // rasterise the SVG in the browser and decode it: the QR must open this unit's history page
  const px = await qr.evaluate(async (svg) => {
    const img = new Image(); const n = 300;
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    await img.decode();
    const c = document.createElement("canvas"); c.width = n; c.height = n;
    const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, n, n); g.drawImage(img, 0, 0, n, n);
    return Array.from(g.getImageData(0, 0, n, n).data);
  });
  const decoded = jsQR(Uint8ClampedArray.from(px), 300, 300);
  // the permanent address: resolver + /u/<unit id> only (no branch, number or name), from the server's label data
  expect(decoded?.data).toBe("https://talabat-maintenan.mafsm1133.workers.dev/u/a0000001-0000-4000-8000-000000000000");
  await expect(page.getByTestId("print")).toContainText("9");
  await page.getByRole("button", { name: "RE-3" }).click();                                    // leave one unit out of the print
  await expect(page.getByTestId("plate-RE-3")).toHaveCount(0);
  await expect(page.getByTestId("print")).toContainText("8");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-labels.png`, fullPage: true });
});

/** page sizes (mm) of a PDF printed by Chromium */
function pdfPageSizes(pdf: Buffer) {
  return [...pdf.toString("latin1").matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => [Number(m[1]) * 25.4 / 72, Number(m[2]) * 25.4 / 72]);
}
async function decodeQr(el: import("@playwright/test").Locator) {
  const px = await el.evaluate(async (svg) => {
    const img = new Image(); const n = 300;
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    await img.decode();
    const c = document.createElement("canvas"); c.width = n; c.height = n;
    const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, n, n); g.drawImage(img, 0, 0, n, n);
    return Array.from(g.getImageData(0, 0, n, n).data);
  });
  return jsQR(Uint8ClampedArray.from(px), 300, 300)?.data ?? null;
}

type Spec2 = { page: { w: number; h: number; margin: { t: number; r: number; b: number; l: number }; printer_margin: number }; label: { w: number; h: number; cols: number; rows: number; gap_x: number; gap_y: number }; dir: string };
/** rasterise every page of a PDF (pdftoppm, 300 dpi), cut each page into its label cells (from the template) and decode
    the QR of every cell — the codes are read from the PDF itself, at print resolution */
function pdfLabelQrs(pdf: Buffer, s: Spec2, dpi = 300): string[] {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lbl-"));
  fs.writeFileSync(path.join(dir, "l.pdf"), pdf);
  execFileSync("pdftoppm", ["-r", String(dpi), path.join(dir, "l.pdf"), path.join(dir, "p")]);
  const px = (mmv: number) => Math.round((mmv * dpi) / 25.4);
  const out: string[] = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".ppm")).sort()) {
    const buf = fs.readFileSync(path.join(dir, f));
    const head = buf.subarray(0, 64).toString("latin1").match(/^P6\s+(\d+)\s+(\d+)\s+255\s/)!;   // binary PPM header
    const w = Number(head[1]), off = head[0].length;
    const left = Math.max(s.page.margin.l, s.page.printer_margin), top = Math.max(s.page.margin.t, s.page.printer_margin);
    for (let r = 0; r < s.label.rows; r++) for (let c = 0; c < s.label.cols; c++) {
      const x0 = px(left + c * (s.label.w + s.label.gap_x)), y0 = px(top + r * (s.label.h + s.label.gap_y));
      const cw = px(s.label.w), ch = px(s.label.h);
      const rgba = new Uint8ClampedArray(cw * ch * 4);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const j = off + ((y0 + y) * w + (x0 + x)) * 3, i = (y * cw + x) * 4;
        rgba[i] = buf[j] ?? 255; rgba[i + 1] = buf[j + 1] ?? 255; rgba[i + 2] = buf[j + 2] ?? 255; rgba[i + 3] = 255;
      }
      const q = jsQR(rgba, cw, ch);
      if (q) out.push(q.data);
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

test("QR labels print at the template's real size (small thermal, medium A5, large A4, thermal 100×70); the QR is scanned from the PDF itself", async ({ page, browserName }, info) => {
  test.skip(browserName !== "chromium", "PDF output is Chromium-only");
  test.setTimeout(120_000);
  await login(page, "admin");
  await page.goto("./#/admin/labels?store=DS5");
  await expect(page.getByTestId("label-page")).toHaveCount(2);                          // 9 units, A4 steel plates 2 × 3 per page
  await expect(page.getByTestId("label-summary")).toContainText("9");
  const cases: [string, number, number, number][] = [
    ["1b000004-0000-4000-8000-000000000000", 50, 30, 9],                                 // small thermal 50 × 30, one per page
    ["1b000002-0000-4000-8000-000000000000", 148, 210, 2],                               // A5, 2 × 4 per page
    ["1b000001-0000-4000-8000-000000000000", 210, 297, 2],                               // A4 steel plates, 2 × 3 per page
    ["1b000003-0000-4000-8000-000000000000", 100, 70, 9],                                // thermal 100 × 70
  ];
  const ids = ["a0000001-0000-4000-8000-000000000000"];
  for (const [id, w, h, pages] of cases) {
    await page.getByTestId("label-template").selectOption(id);
    await expect(page.getByTestId("label-page")).toHaveCount(pages);
    await page.emulateMedia({ media: "print" });
    // nothing overflows its page or its box: no label is split, no text is cut
    const fits = await page.getByTestId("label-page").evaluateAll((ps) => ps.every((p) => p.scrollHeight <= p.clientHeight + 1 && p.scrollWidth <= p.clientWidth + 1));
    expect(fits, id).toBe(true);
    await expect(page.locator("[data-overflow='1']"), id).toHaveCount(0);
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    const sizes = pdfPageSizes(pdf);
    expect(sizes.length, id).toBe(pages);
    for (const [pw, ph] of sizes) { expect(Math.abs(pw - w), `${id} width ${pw}`).toBeLessThan(0.5); expect(Math.abs(ph - h), `${id} height ${ph}`).toBeLessThan(0.5); }
    // the QR codes are read back from the rendered PDF pages (300 dpi), not from the screen
    const spec = (JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures", "label_templates.json"), "utf8")) as { id: string; spec: Spec2 }[]).find((x) => x.id === id)!.spec;
    const qrs = pdfLabelQrs(pdf, spec);
    expect(qrs.length, `${id}: every label's QR is readable in the PDF`).toBe(9);
    for (const q of qrs) expect(q, id).toMatch(/^https:\/\/talabat-maintenan\.mafsm1133\.workers\.dev\/u\/[0-9a-f-]{36}$/);
    expect(qrs, id).toContain(`https://talabat-maintenan.mafsm1133.workers.dev/u/${ids[0]}`);
    await page.emulateMedia({ media: "screen" });
  }
  await page.screenshot({ path: `test-results/shots/${info.project.name}-labels-thermal.png`, fullPage: true });
});

test("label designer: sizes in mm, live preview, drag and resize, genuine limits explained, long names never cut; saved with a reason", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/labels?store=DS5");
  await page.getByTestId("tpl-new").click();
  const d = page.getByTestId("label-designer");
  await page.getByTestId("lt-name").fill("ملصقات الكبائن");
  await page.getByTestId("lt-preset-thermal_50x30").click();
  await expect(page.getByTestId("lt-dims")).toHaveText("50 × 30 mm");
  await expect(page.getByTestId("lt-problem")).toHaveCount(0);
  // a custom size: any numbers, no fixed range — only what physically fits
  await page.getByTestId("lt-page_w").fill("62"); await page.getByTestId("lt-label_w").fill("62");
  await expect(page.getByTestId("lt-dims")).toHaveText("62 × 30 mm");
  await page.getByTestId("lt-label_w").fill("70");
  await expect(page.getByTestId("lt-problem")).toContainText("عرض الورقة");                // 70 mm label on 62 mm paper
  await page.getByTestId("lt-label_w").fill("62");
  // QR: one size (always square), readability computed from the real code
  await page.getByTestId("lt-sel-qr").click();
  await page.getByTestId("lt-el-w").fill("8");
  await expect(page.getByTestId("lt-el-h")).toHaveValue("8");
  await expect(page.getByTestId("lt-problem")).toContainText("0.25");
  await page.getByTestId("lt-el-w").fill("20");
  await expect(page.getByTestId("lt-problem")).toHaveCount(0);
  await expect(page.getByTestId("lt-qr-module")).toContainText("mm");
  // drag the QR on the live preview: its position (mm) changes
  const qrBox = d.locator("[data-el-box='qr']").first();
  const yPreset = await page.getByTestId("lt-el-y").inputValue();
  await page.getByTestId("lt-el-y").fill("0");                                                 // room below it to move into
  const yBefore = Number(await page.getByTestId("lt-el-y").inputValue());
  await qrBox.scrollIntoViewIfNeeded();                                                         // phones: the preview is below the controls
  const bb = (await qrBox.boundingBox())!;
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2 + 12, { steps: 5 }); await page.mouse.up();
  await expect.poll(async () => Number(await page.getByTestId("lt-el-y").inputValue())).toBeGreaterThan(yBefore);   // moved down, in mm
  await expect(page.getByTestId("lt-el-dims")).toContainText("20 × 20 mm");
  // resize handle: the QR grows and stays square
  await d.getByTestId("lt-resize").scrollIntoViewIfNeeded();
  const hb = (await d.getByTestId("lt-resize").boundingBox())!;
  await page.mouse.move(hb.x + 4, hb.y + 4); await page.mouse.down();
  await page.mouse.move(hb.x - 8, hb.y - 8, { steps: 4 }); await page.mouse.up();
  await expect.poll(async () => Number(await page.getByTestId("lt-el-w").inputValue())).toBeLessThan(20);
  expect(await page.getByTestId("lt-el-w").inputValue()).toBe(await page.getByTestId("lt-el-h").inputValue());
  await page.getByTestId("lt-el-w").fill("20"); await page.getByTestId("lt-el-y").fill(yPreset);   // back where the preset put it
  // a text box too small for a long name: reported, save blocked (it would be cut on paper)
  await page.getByTestId("lt-sel-store_name").click();
  await page.getByTestId("lt-el-h").fill("1");
  await page.getByTestId("lt-el-w").fill("5");
  await expect(page.getByTestId("lt-problem")).toContainText("4 نقط");
  await expect(page.getByTestId("lt-save")).toBeDisabled();
  await page.getByTestId("lt-el-h").fill("7"); await page.getByTestId("lt-el-w").fill("25");      // beside the QR (it starts at 27 mm)
  await page.getByTestId("lt-sample").selectOption("long_ar");
  await expect(page.getByTestId("lt-problem"), await page.getByTestId("lt-problem").allInnerTexts().then((x) => x.join(" | "))).toHaveCount(0);   // long Arabic name shrinks to fit
  await page.getByTestId("lt-dir").selectOption("ar-rtl");
  await expect(d.locator(".lbl").first()).toHaveAttribute("dir", "rtl");
  await page.getByTestId("lt-show-department").check();
  await page.getByTestId("lt-sel-department").click();
  await page.getByTestId("lt-el-x").fill("0"); await page.getByTestId("lt-el-y").fill("23"); await page.getByTestId("lt-el-w").fill("25"); await page.getByTestId("lt-el-h").fill("4");
  await expect(page.getByTestId("lt-save")).toBeDisabled();                                 // a reason is required
  await page.getByTestId("lt-reason").fill("ملصقات صغيرة للكبائن");
  await expect(page.getByTestId("lt-problem")).toHaveCount(0);
  rpcCalls.length = 0;
  await page.getByTestId("lt-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_label_template")?.body).toEqual({ p: expect.objectContaining({
    id: null, name: "ملصقات الكبائن", reason: "ملصقات صغيرة للكبائن",
    spec: expect.objectContaining({ version: 2, dir: "rtl", lang: "ar", page: expect.objectContaining({ w: 62, h: 30 }), label: expect.objectContaining({ w: 62, h: 30 }) }) }) });
  const saved = rpcCalls.find((c) => c.fn === "save_label_template")!.body.p as { spec: { elements: { id: string; show: boolean; w: number; h: number }[] } };
  expect(saved.spec.elements.find((e) => e.id === "qr")).toEqual(expect.objectContaining({ w: 20, h: 20 }));
  expect(saved.spec.elements.find((e) => e.id === "department")).toEqual(expect.objectContaining({ show: true, w: 25 }));
  await noHorizontalOverflow(page);
});

test("label templates: duplicate, landscape paper, and a default template per department", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/labels?store=DS5");
  await page.getByTestId("label-template").selectOption("1b000002-0000-4000-8000-000000000000");
  await page.getByTestId("tpl-duplicate").click();
  await expect(page.getByTestId("lt-name")).toHaveValue(/A5 أبيض \(نسخة\)/);
  await page.getByTestId("lt-orientation").selectOption("landscape");
  await expect(page.getByTestId("lt-page-size")).toHaveText("210 × 148 mm");
  await expect(page.getByTestId("lt-problem")).toContainText("طول الورقة");                // 4 rows of 45 mm no longer fit 148 mm
  await expect(page.getByTestId("lt-save")).toBeDisabled();
  await page.getByTestId("lt-rows").fill("2");
  await expect(page.getByTestId("lt-problem")).toHaveCount(0);
  // the whole sheet before printing: one landscape page with cols × 2 labels
  await page.getByTestId("lt-view-page").click();
  const sheet = page.getByTestId("lt-page-preview").getByTestId("label-page");
  await expect(sheet).toHaveCount(1);
  const cols = Number(await page.getByTestId("lt-cols").inputValue());
  await expect(sheet.locator(".lbl")).toHaveCount(cols * 2);
  const ratio = await sheet.evaluate((el) => el.getBoundingClientRect().width / el.getBoundingClientRect().height);
  expect(ratio).toBeCloseTo(210 / 148, 1);                                                    // landscape A5 at scale
  await page.getByTestId("lt-view-label").click();
  await page.getByTestId("lt-reason").fill("نسخة عرضية");
  rpcCalls.length = 0;
  await page.getByTestId("lt-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_label_template")?.body).toEqual({ p: expect.objectContaining({ id: null,
    spec: expect.objectContaining({ page: expect.objectContaining({ orientation: "landscape", w: 210, h: 148 }), label: expect.objectContaining({ rows: 2 }) }) }) });
  // department defaults: reason first, then a template per department
  await page.getByTestId("defaults-card").locator("summary").click();
  await expect(page.getByTestId("default-refrigeration")).toBeDisabled();
  await page.getByTestId("defaults-reason").fill("ثلاجات بالحراري");
  rpcCalls.length = 0;
  await page.getByTestId("default-refrigeration").selectOption("1b000003-0000-4000-8000-000000000000");
  await expect.poll(() => rpcCalls.find((c) => c.fn === "set_label_default")?.body).toEqual({ p: { department: "refrigeration", template_id: "1b000003-0000-4000-8000-000000000000", reason: "ثلاجات بالحراري" } });
  // and per equipment type / category (inherits from above when not set)
  rpcCalls.length = 0;
  await page.getByTestId("default-type-WC").selectOption("1b000002-0000-4000-8000-000000000000");
  await expect.poll(() => rpcCalls.find((c) => c.fn === "set_label_default")?.body).toEqual({ p: { type_code: "WC", template_id: "1b000002-0000-4000-8000-000000000000", reason: "ثلاجات بالحراري" } });
});

test("labels follow permissions: without labels.print there is no screen and no menu entry", async ({ page }) => {
  await login(page, "el");
  await expect(page.locator('a[href="#/admin/labels"], nav.bnav button[aria-label="لوحات المعدات (QR)"]')).toHaveCount(0);
  await page.goto("./#/admin/labels?store=DS5");
  await expect(page.locator("main h1")).toHaveText("شغلي");                                  // sent home
  await expect(page.getByTestId("label-branch")).toHaveCount(0);
});

test("labels follow permissions: labels.print → menu entry, print in scope, no designer, no address setting", async ({ page }) => {
  // granted before sign-in, like every other permission test (a grant reaches a signed-in user on the next my_access read)
  permsOverride.el = ["labels.print", "equipment.view"];
  try {
    await login(page, "el");
    // every layout offers it: the side menu (wide screens) or the bottom bar (phones)
    const entry = page.locator('a[href="#/admin/labels"]:visible, nav.bnav button[aria-label="لوحات المعدات (QR)"]:visible').first();
    await expect(entry).toBeVisible();
    await entry.click();
    await expect(page).toHaveURL(/#\/admin\/labels/);
    await page.getByTestId("label-branch").selectOption("DS5");
    await expect(page.getByTestId("plate-DB-1")).toBeVisible();                               // the electrical board of the zone only
    await expect(page.locator("[data-testid^='plate-RE']")).toHaveCount(0);
    await expect(page.getByTestId("tpl-new")).toHaveCount(0);
    await expect(page.getByTestId("resolver-card")).toHaveCount(0);
  } finally { delete permsOverride.el; }
});

test("the admin sets the permanent QR address (https host only); #/u/<id> opens the unit", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/labels?store=DS5");
  await page.getByTestId("resolver-card").locator("summary").click();
  await page.getByTestId("resolver-url").fill("http://qr.example.com");
  await expect(page.getByTestId("resolver-save")).toBeDisabled();
  await page.getByTestId("resolver-url").fill("https://qr.example.com/u");
  await expect(page.getByTestId("resolver-save")).toBeDisabled();
  await page.getByTestId("resolver-url").fill("https://qr.example.com");
  writes.length = 0;
  await page.getByTestId("resolver-save").click();
  await page.getByTestId("resolver-confirm").click();
  await expect.poll(() => writes.find((w) => w.table === "label_settings")?.body).toEqual({ resolver_url: "https://qr.example.com" });
  await page.goto("./#/u/A0000001-0000-4000-8000-000000000000");
  await expect(page).toHaveURL(/#\/asset\/a0000001-0000-4000-8000-000000000000$/);
});

test("before migration 36 the admin still prints plates with the permanent address", async ({ page }) => {
  missingRpc.add("label_data");
  try {
    await login(page, "admin");
    await page.goto("./#/admin/labels?store=DS5");
    await expect(page.getByTestId("plate-RE-1")).toContainText("DS5 - RE1");
    expect(await decodeQr(page.getByTestId("plate-RE-1").locator("svg"))).toBe("https://talabat-maintenan.mafsm1133.workers.dev/u/a0000001-0000-4000-8000-000000000000");
  } finally { missingRpc.delete("label_data"); }
});

test("admin drill-down: zones → zone → branch → unit history, with filtered lists", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/admin/zones");
  await page.getByTestId("zone-link-Zone 1").click();
  await expect(page).toHaveURL(/#\/admin\/zone\/716574a7/);
  await expect(page.getByTestId("zone-people")).toContainText("Karim");
  await expect(page.getByTestId("zone-people")).toContainText("Mostafa");
  await page.getByTestId("zone-branches").getByRole("link", { name: /Lebanon Square/ }).click();
  await expect(page).toHaveURL(/#\/admin\/branch\/DS5$/);
  await expect(page.locator(".crumbs")).toContainText("Zone 1");
  await expect(page.getByTestId("branch-units")).toContainText("RE-2");
  await expect(page.getByTestId("branch-units")).toContainText("Hany");
  await expect(page.getByTestId("branch-faults")).toContainText("التلاجة مش بتبرد");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-branch.png`, fullPage: true });
  await page.getByTestId("branch-fire").getByRole("link", { name: /inspections|الفحوصات/i }).click();
  await expect(page).toHaveURL(/#\/admin\/inspections\?store=DS5/);
  await page.goBack();
  await page.getByTestId("branch-units").getByRole("link", { name: /RE-2/ }).click();
  await expect(page).toHaveURL(/#\/asset\/a0000002/);
});

test("admin faults list: filters live in the URL and export only the filtered rows", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/faults?status=all&store=DS5");
  await expect(page.getByTestId("faults-filter-store")).toHaveValue("DS5");
  await expect(page.getByTestId("fault-list")).toContainText("RE-2");
  await expect(page.getByTestId("fault-list")).toContainText("FR-1");                         // resolved one shown with status=all
  await page.getByTestId("fault-list").getByRole("link").first().click();                    // open a fault, then come back
  await expect(page).toHaveURL(/#\/faults\/f000000/);
  await page.goBack();
  await expect(page.getByTestId("faults-filter-store")).toHaveValue("DS5");                          // filters are kept in the URL
  const dl = page.waitForEvent("download");
  await page.getByTestId("faults-export").click();
  const file = await dl;
  const csv = await (await import("node:fs/promises")).readFile((await file.path())!, "utf8");
  expect(csv).toContain("RF-261212-00001");
  expect(csv.split("\n").filter((l) => l.includes("DS5")).length).toBeGreaterThanOrEqual(2);
  await page.goto("./#/faults");                                                               // default: active only
  await expect(page.getByTestId("fault-list")).not.toContainText("FR-1");
});

test("admin audit log: filter by person from the staff page", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/audit?actor=b0363663-9676-4595-a92e-4696139c524a");
  await openFilters(page); 
  await expect(page.getByTestId("audit-actor")).toHaveValue("b0363663-9676-4595-a92e-4696139c524a");
  await expect(page.locator("main table")).toContainText("DS2");
  await page.getByTestId("audit-actor").selectOption("131d2d1e-4afc-48f8-8142-fc8394bf8f0e");
  await expect(page).toHaveURL(/actor=131d2d1e/);
  await expect(page.locator("main table")).not.toContainText("Dokki (renamed)");
});

test("admin notification monitor: who has unread notifications; the admin inbox stays personal", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/admin/notifications");
  const ov = page.getByTestId("notif-overview");
  await expect(ov).toContainText("Karim");
  await expect(ov.getByRole("row", { name: /Karim/ })).toContainText("1");
  await expect(page.getByTestId("notif-all").locator(".rowitem")).toHaveCount(4);              // the admin can review all of them (incl. a fire-issue one)
  await ov.getByRole("row", { name: /Hany/ }).click();
  await expect(page).toHaveURL(/recipient=b1000000/);
  await expect(page.getByTestId("notif-all").locator(".rowitem")).toHaveCount(1);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-notifications.png`, fullPage: true });
  await page.goto("./#/inbox");
  await expect(page.getByTestId("inbox").locator("button.notif")).toHaveCount(1);              // only notification #2 is addressed to the admin
  await expect(page.getByTestId("inbox")).not.toContainText("تحديث عطل FR-1");                // Hany's notification is not in the admin's own inbox
});

test("non-admin cannot open the control-center pages", async ({ page }) => {
  await login(page, "rf");
  for (const p of ["admin/labels", "admin/notifications", "admin/branch/DS5", "admin/zone/716574a7-a41d-48c0-8de4-a7515c5f4ccc"]) {
    await page.goto(`./#/${p}`);
    await expect(page).not.toHaveURL(new RegExp(p.replace(/\//g, "\\/")));
  }
});

/* ── customizable dashboard ── */
const dashOrder = (page: Page) => page.getByTestId("dash-grid").locator("section.widget").evaluateAll((l) => l.map((e) => e.getAttribute("data-testid")));

test("dashboard figures come from the records and every KPI opens the matching filtered list", async ({ page }, info) => {
  resetDashViews();
  await login(page, "admin");
  const kpis = page.getByTestId("w-faults_kpis");
  await expect(kpis.locator(".kpi").nth(0)).toContainText("2");                                // RE-2 (DS5) + RE-1 (DS1) are open
  await expect(kpis.locator(".kpi").nth(4)).toContainText("6");                                // FR-1: resolved in 6 h
  await expect(page.getByTestId("w-maint_due")).toContainText("RE-1");                         // the overdue unit
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-dashboard-widgets.png`, fullPage: true });
  await kpis.locator(".kpi").nth(0).click();
  await expect(page).toHaveURL(/#\/faults\?status=open$/);
  await expect(page.getByTestId("fault-list").locator(".rowitem")).toHaveCount(2);
  await page.goBack();
  // zone filter: kept in the URL, applied to the figures and passed on by every drill-down link
  await page.getByTestId("dash-zone").selectOption("716574a7-a41d-48c0-8de4-a7515c5f4ccc");
  await expect(page).toHaveURL(/zone=716574a7/);
  await expect(page.getByTestId("dash-zone-crumb")).toBeVisible();
  await expect(kpis.locator(".kpi").nth(0)).toContainText("1");
  await kpis.locator(".kpi").nth(0).click();
  await expect(page).toHaveURL(/#\/faults\?status=open&zone=716574a7/);
  await expect(page.getByTestId("fault-list").locator(".rowitem")).toHaveCount(1);
  await expect(page.getByTestId("fault-list")).toContainText("RE-2");
  await page.goBack();
  await expect(page.getByTestId("dash-zone")).toHaveValue("716574a7-a41d-48c0-8de4-a7515c5f4ccc");   // filter preserved on the way back
  await page.getByTestId("w-maint_due").getByRole("link", { name: /متأخر|Overdue/ }).first().click();
  await expect(page).toHaveURL(/#\/admin\/due\?category=refrigeration&status=overdue&zone=716574a7/);
  await expect(page.getByTestId("due-list").locator(".rowitem")).toHaveCount(1);
  await expect(page.getByTestId("due-list")).toContainText("RE-1");
  await page.goBack();
  await page.getByTestId("w-fire_trend").locator("a.b").last().click();
  await expect(page).toHaveURL(/#\/admin\/inspections\?from=2026-11-14&to=2026-11-20&zone=Zone(\+|%20)1/);   // last week of the fixture's trend
  await page.goBack();
  await page.getByTestId("w-fire_by_zone").getByRole("link").first().click();
  await expect(page).toHaveURL(/#\/admin\/zone\//);                                          // company → zone → branch → unit
  await page.getByTestId("zone-branches").getByRole("link", { name: /Lebanon Square/ }).click();
  await page.getByTestId("branch-units").getByRole("link", { name: /RE-2/ }).click();
  await expect(page).toHaveURL(/#\/asset\/a0000002/);
});

test("dashboard layout: edit, save, and it follows the user to a new session", async ({ page, browser }) => {
  resetDashViews();
  rpcCalls.length = 0; writes.length = 0;
  await login(page, "admin");
  const before = await dashOrder(page);
  expect(before.slice(0, 4)).toEqual(["w-fire_completion", "w-cold_week", "w-faults_kpis", "w-fire_kpis"]);  // electrical and refrigeration/AC interleaved
  await page.getByTestId("dash-edit").click();
  await page.getByTestId("remove-store_map").click();                                          // remove
  await page.getByRole("button", { name: /لتحت: مؤشرات أعطال التبريد/ }).click();             // reorder with the keyboard-accessible buttons
  const w = page.getByTestId("w-faults_kpis");
  await w.getByRole("button", { name: /الحجم ك/ }).click();                                    // resize to L
  await page.getByTestId("w-fire_trend").getByRole("button", { name: /^إخفاء/ }).click();     // hide
  await page.getByTestId("add-faults_by_type").click();                                        // add from the library
  await page.getByTestId("dash-save").click();
  await expect(page.getByTestId("dash-editbar")).toHaveCount(0);
  expect(dashViews).toHaveLength(1);
  const after = await dashOrder(page);
  expect(after).not.toContain("w-store_map");
  expect(after).not.toContain("w-fire_trend");                                                 // hidden
  expect(after.indexOf("w-faults_kpis")).toBe(after.indexOf("w-fire_kpis") + 1);
  expect(after[after.length - 1]).toBe("w-faults_by_type");
  await expect(page.getByTestId("w-faults_kpis")).toHaveClass(/w-l/);
  // customization wrote nothing but the view
  expect(writes).toHaveLength(0);
  expect(rpcCalls.filter((c) => /submit|update|add_|report|mark|delete_|admin_/.test(c.fn))).toHaveLength(0);
  // another browser session (other device) gets the same layout from the server
  const ctx2 = await browser.newContext(); const p2 = await ctx2.newPage();
  await login(p2, "admin");
  await expect.poll(() => dashOrder(p2)).toEqual(after);
  await ctx2.close();
});

test("dashboard layout: cancel discards, reset restores the default, drag and drop reorders", async ({ page }) => {
  resetDashViews();
  await login(page, "admin");
  const def = await dashOrder(page);
  await page.getByTestId("dash-edit").click();
  await page.getByTestId("remove-fire_kpis").click();
  await page.getByTestId("dash-cancel").click();
  await page.getByRole("dialog").getByRole("button", { name: "تأكيد" }).click();
  await expect.poll(() => dashOrder(page)).toEqual(def);
  expect(dashViews).toHaveLength(0);                                                           // nothing stored
  await page.getByTestId("dash-edit").click();
  // HTML5 drag and drop: dragstart on the widget, dragover + drop on the target (the browser's own DnD events)
  const dt = await page.evaluateHandle(() => new DataTransfer());
  await page.getByTestId("w-notif_health").dispatchEvent("dragstart", { dataTransfer: dt });
  await page.getByTestId("w-fire_completion").dispatchEvent("dragover", { dataTransfer: dt });
  await page.getByTestId("w-fire_completion").dispatchEvent("drop", { dataTransfer: dt });
  await expect.poll(async () => (await dashOrder(page))[0]).toBe("w-notif_health");
  await page.getByTestId("remove-fire_trend").click();
  await page.getByTestId("dash-preview").click();                                              // preview without the edit controls
  await expect(page.locator(".wtools")).toHaveCount(0);
  await page.getByTestId("dash-preview").click();
  await page.getByTestId("dash-save").click();
  await expect.poll(() => dashViews.length).toBe(1);
  await page.getByTestId("dash-edit").click();
  await page.getByTestId("dash-reset").click();
  await page.getByRole("dialog").getByRole("button", { name: "تأكيد" }).click();
  await page.getByTestId("dash-save").click();
  await expect.poll(() => dashOrder(page)).toEqual(def);
  expect((dashViews[0].layout as { w: string }[]).map((x) => `w-${x.w}`)).toEqual(def);
});

test("dashboard named views: save as new, switch, make default, delete", async ({ page }) => {
  resetDashViews();
  await login(page, "admin");
  const confirm = () => page.getByRole("dialog").getByRole("button", { name: "تأكيد" }).click();
  await page.getByTestId("dash-edit").click();
  for (const w of ["fire_completion", "cold_week", "fire_kpis", "maint_due", "fire_by_zone", "fire_trend", "fire_by_tech", "fire_by_equipment", "weekly_team", "notif_health", "store_map"])
    await page.getByTestId(`remove-${w}`).click();
  await page.getByTestId("dash-save-new").click();
  await page.getByTestId("view-name").fill("التبريد");
  await page.getByTestId("view-name-save").click();
  await expect(page).toHaveURL(/view=d0000001/);
  const fridge = ["w-faults_kpis", "w-faults_by_zone", "w-recent_faults"];
  await expect.poll(() => dashOrder(page)).toEqual(fridge);
  expect(dashViews[0].is_default).toBe(true);                                                  // the first view becomes the default
  // a second view
  await page.getByTestId("dash-edit").click();
  await page.getByTestId("add-store_map").click();
  await page.getByTestId("dash-save-new").click();
  await page.getByTestId("view-name").fill("التبريد");                                          // same name → refused by the server
  await page.getByTestId("view-name-save").click();
  await expect(page.locator(".toast.bad")).toContainText("الاسم");                             // shown as a readable message
  await page.getByTestId("view-name").fill("كامل");
  await page.getByTestId("view-name-save").click();
  await expect(page).toHaveURL(/view=d0000002/);
  expect(dashViews.map((v) => v.is_default)).toEqual([true, false]);
  await page.getByTestId("dash-view").selectOption("d0000001-0000-4000-8000-000000000000");     // switch views
  await expect.poll(() => dashOrder(page)).toEqual(fridge);
  await page.getByTestId("dash-view").selectOption("d0000002-0000-4000-8000-000000000000");
  await expect.poll(() => dashOrder(page)).toEqual([...fridge, "w-store_map"]);
  await page.getByTestId("dash-edit").click();
  await page.getByTestId("dash-make-default").click();
  await expect.poll(() => dashViews.map((v) => v.is_default)).toEqual([false, true]);
  await page.getByTestId("dash-cancel").click();
  await page.goto("./#/admin");                                                                // the default view opens without ?view=
  await expect.poll(() => dashOrder(page)).toEqual([...fridge, "w-store_map"]);
  await page.getByTestId("dash-edit").click();
  await page.getByTestId("dash-delete").click();
  await confirm();
  await expect.poll(() => dashViews.length).toBe(1);
  expect(dashViews[0].is_default).toBe(true);                                                  // the default moved to the remaining view
  await expect.poll(() => dashOrder(page)).toEqual(fridge);
});

test("dashboard: no refrigeration data is invented and other roles cannot open it", async ({ page }) => {
  resetDashViews();
  rpcCalls.length = 0; writes.length = 0;
  await login(page, "rf");
  await page.goto("./#/admin");
  await expect(page).not.toHaveURL(/#\/admin$/);
  await page.goto("./#/admin/due");
  await expect(page).not.toHaveURL(/#\/admin\/due/);
  expect(rpcCalls.filter((c) => c.fn === "maint_dashboard")).toHaveLength(0);
});

test("repeated-faults KPI opens the repeated-faults list", async ({ page }) => {
  resetDashViews();
  await login(page, "admin");
  await page.getByTestId("w-faults_kpis").locator(".kpi").nth(3).click();
  await expect(page).toHaveURL(/#\/faults\?repeat=1/);
  await expect(page.getByTestId("clear-repeat")).toBeVisible();
  await expect(page.getByText(/مفيش أعطال|No faults/).first()).toBeVisible();                   // the fixtures have no repeat → 0 on the KPI and an empty list, consistently
});

/* ── role dashboards ── */
test("branch manager dashboard: own-branch KPIs open the matching lists", async ({ page }, info) => {
  await login(page, "bm");
  const k = page.getByTestId("role-kpis").locator(".kpi");
  await expect(k.nth(0)).toContainText("1");                                                   // RE-2 open (DS1's fault is not in this branch)
  await expect(k.nth(1)).toContainText("1");                                                   // AC 1 in progress (AC faults are the branch's too)
  await expect(k.nth(2)).toContainText("1");                                                   // FR-1 resolved this month
  await expect(page.getByTestId("latest-reports")).toContainText("RE-2");
  await expect(page.getByTestId("latest-reports")).not.toContainText("Maadi");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-bm-dashboard.png`, fullPage: true });
  await k.nth(0).click();
  await expect(page).toHaveURL(/#\/faults\?status=open$/);
  await expect(page.getByTestId("fault-list").locator(".rowitem")).toHaveCount(1);
  await page.goBack();
  await k.nth(2).click();
  await expect(page).toHaveURL(/#\/faults\?status=resolved&rfrom=\d{4}-\d{2}-\d{2}$/);                    // closed in the last 30 days, the same rule as the number on the card
  await expect(page.getByTestId("fault-list")).toContainText("FR-1");
});

test("refrigeration technician dashboard: zone faults and due units, each opens a filtered view", async ({ page }, info) => {
  await login(page, "rf");
  await expect(page.getByTestId("role-kpis").locator(".kpi").nth(0)).toContainText("1");
  const due = page.getByTestId("due-summary").locator(".kpi");
  await expect(due.nth(0)).toContainText("1");                                                 // RE-1 overdue
  await expect(due.nth(1)).toContainText("1");                                                 // RE-2 due
  await due.nth(0).click();
  await expect(page).toHaveURL(/#\/m\?due=overdue$/);
  const units = page.getByTestId("maint-stores").locator("a.chip");
  await expect(units).toHaveCount(1);
  await expect(units).toContainText("RE-1");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-rf-dashboard.png`, fullPage: true });
  await tap(units.first());                                                                  // straight to the audit form of that unit
  await expect(page).toHaveURL(/#\/service\/a0000001/);
  await page.goBack();
  await expect(units).toHaveCount(1);                                                          // filter kept
  await page.getByTestId("clear-due").click();
  await expect(page.getByTestId("maint-stores").locator("a.chip").first()).toBeVisible();
  expect(await page.getByTestId("maint-stores").locator("a.chip").count()).toBeGreaterThan(1);
});

test("AC technician dashboard: AC faults and AC due only, no refrigeration figures", async ({ page }) => {
  await login(page, "ac");
  const fk = page.getByTestId("role-kpis").locator(".kpi");
  await expect(fk.nth(0)).toContainText("0");                                                  // RE-2 (open) is refrigeration: not counted
  await expect(fk.nth(1)).toContainText("1");                                                  // AC 1 in progress
  const due = page.getByTestId("due-summary").locator(".kpi");
  await expect(due.nth(0)).toContainText("0");
  await due.nth(0).click();
  await expect(page.getByTestId("maint-stores").locator("a.chip")).toHaveCount(0);              // nothing overdue → empty, not invented
});

test("fire technician dashboard: status chips open the filtered store list and survive back", async ({ page }) => {
  await login(page, "tech");
  await page.getByTestId("chip-issues").click();
  await expect(page).toHaveURL(/#\/tech\?f=issues$/);
  await expect(page.locator(".storelist article")).toHaveCount(1);
  await page.getByTestId("chip-overdue").click();
  await expect(page).toHaveURL(/f=late/);
  await expect(page.locator(".storelist article")).toHaveCount(12);
});

test("one platform design: neutral login, admin menu grouped by area, accent follows the user's discipline", async ({ page }) => {
  await mockSupabase(page, "admin");
  await page.goto("./");
  const hero = page.locator(".login-hero");
  await expect(hero).toContainText("كل فرع وكل معدة");
  await expect(hero).toContainText("السلامة من الحريق · التبريد · التكييف");
  await expect(hero).not.toContainText("فحص أسبوعي");
  await expect(page).toHaveTitle(/Talabat Mart Facilities/);

  await login(page, "admin");
  const rail = page.locator("aside.rail");
  await expect(rail.locator(".nav-sec")).toHaveText(["عام", "السلامة من الحريق", "التبريد والتكييف", "الإدارة"]);
  await expect(rail).toContainText("منصة إدارة المرافق والصيانة");
  expect(await page.evaluate(() => document.documentElement.getAttribute("data-disc"))).toBeNull();
  await expect(page.getByTestId("disc-chip")).toHaveCount(0);
  // every dashboard card says which area it reports on
  await expect(page.getByTestId("w-fire_completion").locator(".wdisc.fire")).toHaveCount(1);
  await expect(page.getByTestId("w-faults_kpis").locator(".wdisc.cold")).toHaveCount(1);
  await expect(page.getByTestId("w-weekly_team").locator(".wdisc")).toHaveCount(0);
});

for (const [who, disc, label] of [["tech", "fire", "السلامة من الحريق"], ["rf", "refrigeration", "التبريد"], ["ac", "ac", "التكييف"]] as const) {
  test(`discipline accent for ${who}: ${disc}`, async ({ page }) => {
    await login(page, who);
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute("data-disc"))).toBe(disc);   // set by an effect after sign-in
    await expect(page.getByTestId("disc-chip")).toHaveText(label);
    await expect(page.locator('[data-testid^="disc-chip"]:visible')).toHaveCount(1);              // side menu on desktop, under the title on phones
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
    expect(accent).toBe(disc === "refrigeration" ? "#1C8DD6" : disc === "ac" ? "#0E9F8E" : "#FF5A00");
  });
}

test("admin sets or clears a zone's refrigeration technician limit", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/zones");
  const card = page.locator("article.sc").filter({ hasText: "Zone 1 · Zone 1" });
  await card.getByRole("button", { name: "تعديل" }).click();
  const max = page.getByTestId("zone-max-rf");
  await expect(max).toHaveValue("2");
  await max.fill("4");
  writes.length = 0;
  await page.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect.poll(() => (writes.find((w) => w.table === "zones" && w.method === "PATCH")?.body as Record<string, unknown> | undefined)?.max_refrigeration_techs).toBe(4);
  // empty = no limit
  await card.getByRole("button", { name: "تعديل" }).click();
  await page.getByTestId("zone-max-rf").fill("");
  writes.length = 0;
  await page.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect.poll(() => writes.find((w) => w.table === "zones" && w.method === "PATCH")?.body).toMatchObject({ max_refrigeration_techs: null });
  // out of range: save stays disabled
  await card.getByRole("button", { name: "تعديل" }).click();
  await page.getByTestId("zone-max-rf").fill("0");
  await expect(page.getByRole("button", { name: "حفظ", exact: true })).toBeDisabled();
});

test("before the zone-limit migration is applied, the app keeps the limit of 2 and never sends the new field", async ({ page }) => {
  // a database without migration 20: zones have no max_refrigeration_techs column
  missingColumns.zones = ["max_refrigeration_techs"];
  try {
    await login(page, "admin");
    await page.goto("./#/admin/assets?tab=techs");
    await expect(page.getByTestId("zone-Zone 3").getByTestId("zt-limit")).toHaveText("(الحد 2)");
    await page.goto("./#/admin/zones");
    await page.locator("article.sc").filter({ hasText: "Zone 1 · Zone 1" }).getByRole("button", { name: "تعديل" }).click();
    await expect(page.getByTestId("zone-max-rf")).toHaveCount(0);
    writes.length = 0;
    await page.getByRole("button", { name: "حفظ", exact: true }).click();
    await expect.poll(() => writes.find((w) => w.table === "zones" && w.method === "PATCH")?.body).toBeTruthy();
    expect(writes.find((w) => w.table === "zones")!.body).not.toHaveProperty("max_refrigeration_techs");
  } finally { delete missingColumns.zones; }
});

test("dashboard sections: electrical, refrigeration and AC each show only their own figures and weekly achievement", async ({ page }, info) => {
  resetDashViews();
  rpcCalls.length = 0;
  await login(page, "admin");
  // All: every section; the whole-company query does not send a category (works before migration 21)
  await expect(page.getByTestId("w-fire_kpis")).toBeVisible();
  await expect(page.getByTestId("w-faults_kpis")).toBeVisible();
  expect(rpcCalls.filter((c) => c.fn === "maint_dashboard").every((c) => !("p_category" in c.body))).toBe(true);

  // Refrigeration
  await page.getByTestId("section-refrigeration").click();
  await expect(page).toHaveURL(/dept=refrigeration/);
  await expect(page.getByTestId("w-fire_kpis")).toHaveCount(0);
  await expect(page.getByTestId("w-store_map")).toHaveCount(0);
  await expect(page.getByTestId("w-notif_health")).toHaveCount(0);
  expect((await dashOrder(page)).slice(0, 2)).toEqual(["w-cold_week", "w-weekly_team"]);     // the week first
  await expect(page.getByTestId("week-refrigeration")).toContainText("4 / 9");
  await page.screenshot({ path: `test-results/shots/${info.project.name}-dash-refrigeration.png`, fullPage: true });
  await expect(page.getByTestId("week-ac")).toHaveCount(0);
  const team = page.getByTestId("w-weekly_team");
  await expect(team).toContainText("Karim");
  await expect(team).not.toContainText("Ayman");
  await expect(team).not.toContainText("Walid");
  await expect.poll(() => rpcCalls.some((c) => c.fn === "maint_dashboard" && c.body.p_category === "refrigeration")).toBe(true);
  await page.getByTestId("w-faults_kpis").locator(".kpi").first().click();
  await expect(page).toHaveURL(/#\/faults\?.*category=refrigeration/);
  await expect(page.getByTestId("faults-filter-dept-refrigeration")).toHaveAttribute("aria-pressed", "true");     // the department filter came along
  await page.goBack();

  // AC
  await page.getByTestId("section-ac").click();
  await expect(page.getByTestId("week-ac")).toContainText("1 / 2");
  await page.screenshot({ path: `test-results/shots/${info.project.name}-dash-ac.png`, fullPage: true });
  await expect(page.getByTestId("week-refrigeration")).toHaveCount(0);
  await expect(page.getByTestId("w-weekly_team")).toContainText("Walid");
  await expect(page.getByTestId("w-weekly_team")).not.toContainText("Karim");
  await expect(page.getByTestId("w-faults_kpis")).toBeVisible();                              // AC faults (migration 22)
  await expect(page.getByTestId("w-faults_kpis").locator(".kpi").nth(1)).toContainText("1");   // AC 1 in progress
  await page.getByTestId("w-faults_kpis").locator(".kpi").first().click();
  await expect(page).toHaveURL(/#\/faults\?.*category=ac/);
  await expect(page.getByTestId("faults-filter-dept-ac")).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page.getByTestId("w-maint_due")).toBeVisible();

  // Electrical (fire safety)
  await page.getByTestId("section-fire").click();
  await expect(page.getByTestId("w-fire_kpis")).toBeVisible();
  await expect(page.getByTestId("w-faults_kpis")).toHaveCount(0);
  await expect(page.getByTestId("w-cold_week")).toHaveCount(0);
  await expect(page.getByTestId("w-weekly_team")).toContainText("Ayman");
  await expect(page.getByTestId("w-weekly_team")).not.toContainText("Karim");
  expect((await dashOrder(page))[0]).toBe("w-fire_completion");
  await page.screenshot({ path: `test-results/shots/${info.project.name}-dash-electrical.png`, fullPage: true });
  await noHorizontalOverflow(page);

  // back to All
  await page.getByTestId("section-all").click();
  await expect(page).not.toHaveURL(/section=|dept=/);
  await expect(page.getByTestId("w-faults_kpis")).toBeVisible();
  await expect(page.getByTestId("w-fire_kpis")).toBeVisible();
});

test("weekly achievement page filters by section", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/weekly?disc=ac");
  await expect(page.getByTestId("weekly-ac")).toBeVisible();
  await expect(page.getByTestId("weekly-fire")).toHaveCount(0);
  await expect(page.getByTestId("weekly-refrigeration")).toHaveCount(0);
  await page.getByTestId("wsec-fire").click();
  await expect(page.getByTestId("weekly-fire")).toBeVisible();
  await expect(page.getByTestId("weekly-ac")).toHaveCount(0);
  await page.getByTestId("wsec-all").click();
  await expect(page.getByTestId("weekly-refrigeration")).toBeVisible();
  await expect(page.getByTestId("weekly-fire")).toBeVisible();
});

test("technician performance: per section and period, each figure opens the technician's faults", async ({ page }, info) => {
  rpcCalls.length = 0;
  await login(page, "admin");
  await page.goto("./#/admin/weekly?disc=refrigeration");
  await page.getByTestId("perf-link-refrigeration").click();                                   // from the weekly achievement
  await expect(page).toHaveURL(/#\/admin\/performance\?disc=refrigeration/);
  await expect(page.getByTestId("perf-refrigeration")).toBeVisible();
  await expect(page.getByTestId("perf-ac")).toHaveCount(0);
  const karim = page.locator('[data-testid="perf-card"][data-staff="Karim"]');
  await expect(karim.getByTestId("pf-resolved")).toHaveText("3");
  await expect(karim.getByTestId("pf-avg")).toContainText("5.5");
  await expect(karim.getByTestId("perf-weeks").locator("i")).toHaveCount(8);
  await expect(page.locator('[data-testid="perf-card"][data-staff="Mostafa"]').getByTestId("perf-idle")).toBeVisible();   // nothing done → said plainly
  // the default period is this week (Saturday → today, Cairo) and the section is sent to the server
  const call = () => rpcCalls.filter((c) => c.fn === "tech_performance").at(-1)!.body;
  await expect.poll(() => call()?.p_category).toBe("refrigeration");
  expect(new Date(`${call().p_from as string}T12:00:00Z`).getUTCDay()).toBe(6);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-performance.png`, fullPage: true });

  // AC section, last 30 days
  await openFilters(page); 
  await page.getByTestId("perf-filter-dept-ac").click();
  await page.getByTestId("pp-30").click();
  await expect(page).toHaveURL(/dept=ac/);
  await expect(page).toHaveURL(/p=30/);
  const walid = page.locator('[data-testid="perf-card"][data-staff="Walid"]');
  await expect(walid.getByTestId("pf-avg")).toContainText("2.1");                              // 50 h shown in days
  await expect(walid.getByTestId("pf-open")).toHaveText("1");
  await expect(page.getByTestId("perf-refrigeration")).toHaveCount(0);
  await expect.poll(() => call().p_category).toBe("ac");
  const [f, t] = [call().p_from as string, call().p_to as string];
  expect((Date.parse(t) - Date.parse(f)) / 86400_000).toBe(29);

  // custom period, then the technician's resolved faults
  await page.getByTestId("pp-custom").click();
  await page.getByTestId("perf-from").fill("2026-11-01");
  await expect.poll(() => call().p_from).toBe("2026-11-01");
  await walid.getByTestId("perf-faults").click();
  await expect(page).toHaveURL(/#\/faults\?status=resolved&category=ac&by=/);
  await expect(page.getByTestId("clear-by")).toContainText("Walid");
  await expect(page.getByTestId("clear-by")).toContainText("2026-11-01");
});

test("technician performance before migration 22: says what is missing", async ({ page }) => {
  missingRpc.add("tech_performance");
  try {
    await login(page, "admin");
    await page.goto("./#/admin/performance");
    await expect(page.getByText(/محتاج تحديث قاعدة البيانات/)).toBeVisible();
  } finally { missingRpc.delete("tech_performance"); }
});

/* ── flexible checklist audits (migration 24) ── */
test("refrigeration technician starts an audit at any time: branch → unit → template → checklist", async ({ page }, info) => {
  await login(page, "rf");
  await page.getByTestId("home-audit").click();
  await expect(page).toHaveURL(/#\/audits\/new/);
  await page.getByTestId("pick-store-DS5").click();
  await page.getByTestId("pick-asset-RE-1").click();
  await page.getByTestId("pick-template").first().click();
  const ed = page.getByTestId("audit-editor");
  await expect(ed).toBeVisible();
  rpcCalls.length = 0;
  await tap(page.getByTestId("audit-submit"));                                   // nothing answered yet
  await expect(ed.getByText("البند ده مطلوب.").first()).toBeVisible();
  expect(rpcCalls.find((c) => c.fn === "save_checklist_audit")).toBeUndefined();
  await page.getByTestId("audit-item-1").getByRole("textbox").first().fill("6.5");
  await page.getByTestId("audit-item-2").getByRole("radio", { name: "فيه مشكلة" }).click();
  await page.getByTestId("audit-item-3").getByRole("radio", { name: "سليم" }).click();
  await page.getByTestId("audit-item-4").getByRole("radio", { name: "سليم" }).click();
  await tap(page.getByTestId("audit-submit"));
  await expect(page.getByTestId("audit-item-2").getByText("اكتب ملاحظة لأن البند فيه مشكلة.")).toBeVisible();
  await page.getByTestId("audit-item-2").getByRole("textbox").first().fill("الكاوتش مقطوع");
  await tap(page.getByTestId("audit-submit"));
  await expect(page.getByTestId("audit-item-2").getByText("الصورة مطلوبة للبند ده.")).toBeVisible();   // photo on a problem
  await page.getByTestId("audit-photo-2-input").setInputFiles(JPEG);
  await page.getByTestId("audit-photo-4-input").setInputFiles({ ...JPEG, name: "g.jpg" });
  await page.getByTestId("open-fault").check();
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-rf-checklist-audit.png`, fullPage: true });
  uploads.length = 0;
  await tap(page.getByTestId("audit-submit"));
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_checklist_audit")?.body).toBeTruthy();
  const p = rpcCalls.find((c) => c.fn === "save_checklist_audit")!.body.p as { asset_id: string; submit: boolean; create_fault: boolean; template_id: string;
    answers: { value: string | null; note: string | null; photos: string[] }[] };
  expect(p).toMatchObject({ asset_id: "a0000001-0000-4000-8000-000000000000", submit: true, create_fault: true, template_id: "7a000001-0000-4000-8000-000000000000" });
  expect(p.answers.map((a) => a.value)).toEqual(["6.5", "fail", "pass", "pass"]);
  expect(p.answers[1]).toMatchObject({ note: "الكاوتش مقطوع" });
  expect(p.answers.map((a) => a.photos.length)).toEqual([0, 1, 0, 1]);
  expect(uploads).toHaveLength(2);
  await expect(page).toHaveURL(/#\/audits\/ca000001/);
});

test("refrigeration technician saves an audit as a draft", async ({ page }) => {
  await login(page, "rf");
  await page.goto("./#/audits/new?asset=a0000001-0000-4000-8000-000000000000&template=7a000001-0000-4000-8000-000000000000");
  await page.getByTestId("audit-item-2").getByRole("radio", { name: "سليم" }).click();
  rpcCalls.length = 0;
  await page.getByTestId("audit-draft").click();                                    // a draft does not need every answer
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_checklist_audit")?.body).toBeTruthy();
  expect((rpcCalls.find((c) => c.fn === "save_checklist_audit")!.body.p as { submit: boolean }).submit).toBe(false);
});

test("admin reviews a sent audit: a return needs a reason; approve asks first", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/audits?status=submitted");
  await page.getByTestId("audit-list").getByText("RE-2").click();
  await expect(page.getByTestId("audit-view")).toContainText("الكاوتش مقطوع من تحت");
  await expect(page.getByTestId("audit-head")).toContainText("مستني المراجعة");
  rpcCalls.length = 0;
  await page.getByTestId("review-return").click();
  await expect(page.getByTestId("review-box").getByText("مطلوب")).toBeVisible();
  expect(rpcCalls.find((c) => c.fn === "review_checklist_audit")).toBeUndefined();
  await page.getByTestId("review-note").fill("صوّر الكاوتش من قريب");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-audit-review.png`, fullPage: true });
  await page.getByTestId("review-return").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "review_checklist_audit")?.body).toMatchObject({ p_decision: "return", p_note: "صوّر الكاوتش من قريب" });
});

test("admin builds an audit template without code changes", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/admin/audit-templates");
  await expect(page.getByTestId("template-list")).toContainText("فحص تبريد عام");
  await page.getByTestId("new-template").click();
  const ed = page.getByTestId("template-editor");
  await ed.getByLabel("الاسم بالعربي").fill("فحص الغرفة");
  await ed.getByLabel("الاسم بالإنجليزي").fill("Room check");
  await page.getByTestId("tpl-item-1").getByLabel("اسم البند (عربي)").fill("حرارة الغرفة");
  await page.getByTestId("tpl-item-1").getByLabel("اسم البند (English)").fill("Room temperature");
  await page.getByTestId("tpl-item-1").getByLabel("نوع الإجابة").selectOption("number");
  await page.getByTestId("add-item").click();
  await page.getByTestId("tpl-item-2").getByLabel("اسم البند (عربي)").fill("الباب");
  await page.getByTestId("tpl-item-2").getByLabel("اسم البند (English)").fill("Door");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-audit-template.png`, fullPage: true });
  rpcCalls.length = 0;
  await page.getByTestId("save-template").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_audit_template")?.body).toBeTruthy();
  const p = rpcCalls.find((c) => c.fn === "save_audit_template")!.body.p as { name_ar: string; items: { label_ar: string; answer: string }[] };
  expect(p.name_ar).toBe("فحص الغرفة");
  expect(p.items.map((i) => [i.label_ar, i.answer])).toEqual([["حرارة الغرفة", "number"], ["الباب", "pass_fail"]]);
});

test("audit pages fit a phone and the settings card is there", async ({ page }, info) => {
  await login(page, "admin");
  for (const [hash, name] of [["#/audits", "audits"], ["#/admin/audit-templates", "audit-templates"], ["#/admin/settings", "settings-audits"]]) {
    await page.goto(`./${hash}`);
    await expect(page.locator("main h1")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await noHorizontalOverflow(page);
    await page.screenshot({ path: `test-results/shots/${info.project.name}-${name}.png`, fullPage: true });
  }
  await expect(page.getByTestId("audit-settings")).toContainText("مراجعة الفحوصات");
});

/* ── maintenance & facilities policies (migration 27) ── */
test("admin: maintenance settings — closing policy, branch reactivation with impact and reason", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/admin/maintenance-settings");
  await expect(page.getByTestId("fc-manager")).toHaveAttribute("aria-checked", "true");      // default: manager approves
  rpcCalls.length = 0;
  await page.getByTestId("fc-admin").click();
  await page.getByTestId("set-fault_close_require_photo").check();
  await page.getByTestId("sec-fault-close-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_settings")?.body.p_changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: "fault_close_policy", to: "admin" }), expect.objectContaining({ key: "fault_close_require_photo", to: true })]));
  await expect(page.getByTestId("sec-stores")).toContainText("Mall of Arabia");
  await page.getByTestId("reactivate-DS99").click();
  await expect(page.getByTestId("store-impact")).toContainText("14");                      // what the branch carries, before confirming
  rpcCalls.length = 0;
  await page.getByTestId("store-active-confirm").click();
  await expect(page.getByTestId("store-impact")).toContainText("اكتب السبب");               // a reason is required
  expect(rpcCalls.find((c) => c.fn === "admin_set_store_active")).toBeUndefined();
  await page.getByTestId("store-active-reason").fill("رجع يشتغل");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-maint-settings-reactivate.png` });
  await page.getByTestId("store-active-confirm").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "admin_set_store_active")?.body).toEqual({ p_store: "DS99", p_active: true, p_reason: "رجع يشتغل" });
  await page.goto("./#/admin/maintenance-settings");
  await page.waitForLoadState("networkidle");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-maint-settings.png`, fullPage: true });
});

test("admin: maintenance manager scope by section, zone, branch and specific technicians", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/maintenance-settings");
  await page.getByTestId("scope-manager").selectOption("e1000000-0000-4000-8000-000000000001");
  const techs = page.getByTestId("scope-techs");
  await expect(techs).toContainText("Karim");
  await expect(techs).toContainText("Walid");
  writes.length = 0;
  await techs.getByRole("radiogroup", { name: /Mostafa/ }).getByRole("radio", { name: "منع" }).click();
  await expect.poll(() => writes.find((w) => w.table === "manager_scopes")?.body).toEqual(expect.objectContaining({
    staff_id: "e1000000-0000-4000-8000-000000000001", kind: "tech", value: "c1000000-0000-4000-8000-000000000002", effect: "deny" }));
  await noHorizontalOverflow(page);
});

test("one department filter everywhere: department → zone → branch, kept in the URL, cleared in one tap", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/faults?status=all");
  const bar = page.getByTestId("faults-filter"); await openFilters(page); 
  await expect(bar.getByTestId("faults-filter-dept-fire")).toHaveCount(0);                    // faults belong to unit departments only
  await bar.getByTestId("faults-filter-dept-ac").click();
  await expect(page).toHaveURL(/dept=ac/);
  await expect(page.getByTestId("fault-list")).not.toContainText("RE-2");
  await bar.getByTestId("faults-filter-zone").selectOption({ index: 1 });
  await expect(page).toHaveURL(/zone=/);
  await bar.getByTestId("faults-filter-clear").click();
  await expect(page).not.toHaveURL(/dept=|zone=/);
  await expect(bar.getByTestId("faults-filter-dept-all")).toHaveAttribute("aria-pressed", "true");
  for (const [url, id] of [["./#/audits", "audits-filter"], ["./#/admin/due?dept=refrigeration", "due-filter"], ["./#/admin/issues", "issues-filter"], ["./#/admin/assets", "assets-filter"]] as const) {
    await page.goto(url);
    await expect(page.getByTestId(id)).toBeVisible();
  }
  await expect(page.getByTestId("issues-filter-dept-ac")).toHaveCount(0);                     // fire issues: no unit departments offered
  await noHorizontalOverflow(page);
});

test("admin manages departments; built-in ones cannot be deleted", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/maintenance-settings");
  const sec = page.getByTestId("sec-departments");
  await expect(sec.getByTestId("dept-electrical")).toContainText("الكهرباء");
  await expect(sec.getByTestId("dept-ac").getByRole("button", { name: /حذف/ })).toHaveCount(0);
  await expect(page.getByTestId("dept-add")).toBeDisabled();
  await page.getByTestId("dept-code").fill("plumbing");
  await page.getByTestId("dept-ar").fill("السباكة");
  await page.getByTestId("dept-en").fill("Plumbing");
  writes.length = 0;
  await page.getByTestId("dept-add").click();
  await expect.poll(() => writes.find((w) => w.table === "departments")?.body).toEqual(expect.objectContaining({ code: "plumbing", name_ar: "السباكة" }));
});

test("department settings (migration 34): the admin sets how a department works; invalid values are blocked", async ({ page }) => {
  withDeptSettings();
  await login(page, "admin");
  await page.goto("./#/admin/maintenance-settings");
  const sec = page.getByTestId("sec-departments");
  await expect(sec.getByTestId("dept-settings-fire")).toHaveCount(0);                    // fire safety has its own module
  // refrigeration shows the previous behaviour and its fixed built-in role
  await sec.getByTestId("dept-settings-refrigeration").click();
  const rf = sec.getByTestId("dept-form-refrigeration");
  await expect(rf.getByTestId("dept-unit-check")).toHaveValue("weekly_audit");
  await expect(rf.getByTestId("dept-prefix")).toHaveValue("RF");
  await expect(rf.getByTestId("dept-weekly")).toBeChecked();
  await expect(rf).toContainText("فني تبريد");
  await sec.getByTestId("dept-settings-refrigeration").click();
  // electrical: a new behaviour from the screen, no code change
  await sec.getByTestId("dept-settings-electrical").click();
  const el = sec.getByTestId("dept-form-electrical");
  await expect(el.getByTestId("dept-unit-check")).toHaveValue("periodic");
  await expect(el).toContainText("مفيش — فنيين القسم بأدوار مخصّصة");
  await el.getByTestId("dept-prefix").fill("e1");
  await expect(el.getByTestId("dept-save")).toBeDisabled();                              // 2–5 capital letters only
  await el.getByTestId("dept-prefix").fill("el");
  await expect(el.getByTestId("dept-prefix")).toHaveValue("EL");
  await expect(el.getByTestId("dept-zone-limit")).toBeDisabled();                         // limit only with zone technicians
  await el.getByTestId("dept-zone-techs").check();
  await el.getByTestId("dept-zone-limit").fill("0");
  await expect(el.getByTestId("dept-save")).toBeDisabled();
  await el.getByTestId("dept-zone-limit").fill("3");
  await el.getByTestId("dept-unit-check").selectOption("both");
  await el.getByTestId("dept-weekly").check();
  await el.getByTestId("dept-notify").fill("كهرباء");
  writes.length = 0;
  await el.getByTestId("dept-save").click();
  await expect.poll(() => writes.find((w) => w.table === "departments" && w.method === "PATCH")?.body).toEqual({
    unit_check: "both", weekly_target: true, fault_prefix: "EL", zone_techs: true, zone_tech_limit: 3, notify_name_ar: "كهرباء" });
  expect(writes.find((w) => w.table === "departments")!.query).toContain("code=eq.electrical");
  expect(JSON.stringify(writes)).not.toContain("builtin_role");                           // the built-in role is never sent
  await noHorizontalOverflow(page);
});

test("before migration 34 the department settings say what is missing and the dashboard keeps refrigeration / AC only", async ({ page }) => {
  withElectrical();
  await login(page, "admin");
  await expect(page.getByTestId("section-refrigeration")).toBeVisible();
  await expect(page.getByTestId("section-electrical")).toHaveCount(0);
  await page.goto("./#/admin/maintenance-settings");
  await page.getByTestId("dept-settings-electrical").click();
  await expect(page.getByTestId("dept-form-electrical")).toContainText("migration 34");
  await expect(page.getByTestId("dept-save")).toHaveCount(0);
});

test("a configured department appears on the dashboard, and its units open the service its settings choose", async ({ page }) => {
  withDeptSettings(); withElectrical();
  rpcCalls.length = 0;
  await login(page, "admin");
  await page.getByTestId("section-electrical").click();
  await expect(page).toHaveURL(/dept=electrical/);
  await expect.poll(() => rpcCalls.some((c) => c.fn === "maint_dashboard" && c.body.p_category === "electrical")).toBe(true);
  await expect(page.getByTestId("w-faults_kpis")).toBeVisible();
  await expect(page.getByTestId("w-fire_kpis")).toHaveCount(0);
  // electrical = periodic maintenance (default): the unit opens the periodic form, not the refrigerator audit
  await page.goto("./#/service/a00000e1-0000-4000-8000-000000000000");
  await expect(page.locator("main h1")).toContainText("صيانة دورية — DB-1");
  // a refrigeration unit still opens the weekly check (seeded: weekly audit)
  await page.goto("./#/service/a0000004-0000-4000-8000-000000000000");
  await expect(page.locator("main h1")).toContainText("المراجعة الأسبوعية");
  // the due list's department filter offers electrical
  await page.goto("./#/admin/due?dept=electrical");
  await expect(page).toHaveURL(/dept=electrical/);
  await expect.poll(() => rpcCalls.some((c) => c.fn === "maintenance_due" && c.body.p_category === "electrical")).toBe(true);
});

test("teams: leads OFF by default, the admin switches it; every change needs a reason; the history stays", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/teams");
  await expect(page.getByTestId("tm-leads-toggle")).not.toBeChecked();                      // OFF by default
  await expect(page.getByTestId("team-RF-1")).toContainText("Karim");
  await expect(page.getByTestId("team-RF-1").locator(".chips").first()).not.toContainText("Mostafa");   // left: only in the history
  await page.getByTestId("team-RF-1").locator("summary").click();
  await expect(page.getByTestId("team-RF-1")).toContainText("moved to zone 2");
  await expect(page.getByTestId("tm-create")).toBeDisabled();
  await page.getByTestId("tm-new-name").fill("RF-2");
  await page.getByTestId("tm-new-dept").selectOption("refrigeration");
  await expect(page.getByTestId("tm-create")).toBeDisabled();                                 // no reason yet
  await expect(page.getByTestId("tm-add-RF-1")).toBeDisabled();
  await page.getByTestId("tm-reason").fill("فريق المنطقة التانية");
  rpcCalls.length = 0; writes.length = 0;
  await page.getByTestId("tm-create").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_team")?.body).toEqual({ p: { name: "RF-2", department: "refrigeration", reason: "فريق المنطقة التانية" } });
  await expect(page.getByTestId("tm-reason")).toHaveValue("");                                // a reason is used once
  await page.getByTestId("tm-reason").fill("فريق المنطقة التانية");
  await page.getByTestId("tm-add-RF-1").selectOption("e1000000-0000-4000-8000-000000000001|member");
  await page.getByTestId("confirm-yes").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "add_team_member")?.body).toEqual({ p: { team_id: "7e000001-0000-4000-8000-000000000000",
    staff_id: "e1000000-0000-4000-8000-000000000001", role: "member", reason: "فريق المنطقة التانية" } });
  await page.getByTestId("tm-leads-toggle").click();
  await page.getByTestId("confirm-yes").click();
  await expect.poll(() => writes.find((w) => w.table === "team_settings")?.body).toEqual({ leads_manage_members: true });
  await noHorizontalOverflow(page);
});

test("a role scope can name a team (ALLOW or DENY); the performance page filters by team", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/access");
  await page.getByTestId("role-new").click();
  const ed = page.getByTestId("role-scope");
  await ed.getByTestId("role-scope-team-7e000001-0000-4000-8000-000000000000").click();
  await expect(ed.getByTestId("role-scope-team-7e000001-0000-4000-8000-000000000000")).toHaveAttribute("data-state", "allow");
  await ed.getByTestId("role-scope-team-7e000001-0000-4000-8000-000000000000").click();
  await expect(ed.getByTestId("role-scope-team-7e000001-0000-4000-8000-000000000000")).toHaveAttribute("data-state", "deny");
  await page.goto("./#/admin/performance?p=30");
  await expect(page.getByTestId("perf-refrigeration")).toContainText("Mostafa");
  await page.getByTestId("perf-team").selectOption("7e000001-0000-4000-8000-000000000000");
  await expect(page).toHaveURL(/team=7e000001/);
  await expect(page.getByTestId("perf-refrigeration")).toContainText("Karim");
  await expect(page.getByTestId("perf-refrigeration")).toContainText("Mostafa");           // member Dec 1–10: in this 30-day period
  await expect(page.getByTestId("perf-ac")).toHaveCount(0);
  // a period after he left the team: membership at the time of the period, not today
  await page.goto("./#/admin/performance?team=7e000001-0000-4000-8000-000000000000&from=2026-12-12&to=2026-12-16");
  await expect(page.getByTestId("perf-refrigeration")).toContainText("Karim");
  await expect(page.getByTestId("perf-refrigeration")).not.toContainText("Mostafa");
});

test("equipment catalog: the admin adds a system and a type for electrical without code changes", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?tab=catalog");
  await page.getByTestId("cat-dept-electrical").click();
  const tree = page.getByTestId("cat-tree-electrical");
  await expect(tree.getByTestId("cat-PWR")).toContainText("منظومة القوى");
  await expect(tree.getByTestId("cat-DB")).toContainText("لوحة توزيع");
  await expect(tree.getByTestId("cat-del-DB")).toBeVisible();                                     // added types can be removed
  await page.getByTestId("cat-dept-ac").click();
  await expect(page.getByTestId("cat-del-AC")).toHaveCount(0);                                    // built-in types cannot
  await page.getByTestId("cat-dept-electrical").click();
  writes.length = 0;
  await page.getByTestId("cat-add-type").click();
  await page.getByTestId("cat-code").fill("gen1");                                               // only capital letters are kept
  await expect(page.getByTestId("cat-code")).toHaveValue("GEN");
  await page.getByTestId("cat-ar").fill("مولد كهرباء");
  await page.getByTestId("cat-en").fill("Generator");
  await page.getByTestId("cat-parent").selectOption("PWR");
  await page.getByTestId("cat-max").fill("5");
  await page.getByTestId("cat-save").click();
  await expect.poll(() => writes.find((w) => w.table === "asset_types")?.body).toEqual(expect.objectContaining({
    code: "GEN", department: "electrical", kind: "type", parent_code: "PWR", name_ar: "مولد كهرباء", max_number: 5 }));
  await noHorizontalOverflow(page);
});

test("units registry lists every catalog type; a unit keeps its own data", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?store=DS5");
  await expect(page.getByTestId("reg-dept-electrical")).toBeVisible();
  const db = page.getByTestId("reg-DB");
  await expect(db).toContainText("منظومة القوى");                                                // the path of the type
  writes.length = 0;
  await db.getByRole("button", { name: /^DB-1 / }).click();
  await page.getByTestId("reg-confirm").click();
  await expect.poll(() => writes.find((w) => w.table === "assets")?.body).toEqual([{ store_code: "DS5", type_code: "DB", number: 1 }]);
  await page.getByTestId("reg-RE").getByRole("button", { name: /^RE-2 / }).click();               // an existing unit opens its form
  await page.getByTestId("asset-name").fill("تلاجة الألبان");
  await page.getByTestId("asset-brand").fill("Frigoglass");
  await page.getByTestId("asset-serial").fill("SN-77");
  await page.getByTestId("asset-add-spec").click();
  const spec = page.getByTestId("asset-specs").locator("input");
  await spec.nth(0).fill("القدرة");
  await spec.nth(1).fill("1.5 HP");
  writes.length = 0;
  await page.getByTestId("asset-save").click();
  await expect.poll(() => writes.find((w) => w.table === "assets")?.body).toEqual(expect.objectContaining({
    name: "تلاجة الألبان", brand: "Frigoglass", serial_no: "SN-77", specs: { "القدرة": "1.5 HP" } }));
  await noHorizontalOverflow(page);
});

test("the unit form has no direct branch change once moves are logged (migration 37)", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/assets?store=DS5");
  await page.getByTestId("reg-RE").getByRole("button", { name: /^RE-2 / }).click();
  await expect(page.getByTestId("asset-move-hint")).toBeVisible();                               // points to the logged move on the unit page
  await expect(page.locator(".modal select")).toHaveCount(0);
  writes.length = 0;
  await page.getByTestId("asset-save").click();
  await expect.poll(() => writes.find((w) => w.table === "assets")?.body).toBeTruthy();
  expect(writes.find((w) => w.table === "assets")?.body).not.toHaveProperty("store_code");       // a save never sends the branch
});

test("before migration 37 the unit form keeps its branch selector (unchanged behaviour)", async ({ page }) => {
  missingTables.add("asset_transfers");
  try {
    await login(page, "admin");
    await page.goto("./#/admin/assets?store=DS5");
    await page.getByTestId("reg-RE").getByRole("button", { name: /^RE-2 / }).click();
    await expect(page.locator(".modal select")).toHaveCount(1);
    await expect(page.getByTestId("asset-move-hint")).toHaveCount(0);
  } finally { missingTables.delete("asset_transfers"); }
});

test("maintenance plans: any catalog type, day / week / month, weekly from Saturday, history and delete", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/maintenance-settings");
  await expect(page.getByTestId("plans-dept-electrical").getByTestId("plan-DB")).toBeVisible();   // a type added in the catalog gets a plan row
  const row = page.getByTestId("plan-DB");
  await row.getByLabel("الفترة DB", { exact: true }).fill("1");
  await row.locator("select").first().selectOption("week");
  await row.locator("select").nth(1).selectOption("schedule");
  await page.getByTestId("plan-DB-sat").click();
  const anchor = await page.getByTestId("plan-DB-anchor").inputValue();
  expect(new Date(`${anchor}T12:00:00Z`).getUTCDay()).toBe(6);                                   // the cycle starts on a Saturday
  await expect(page.getByTestId("plan-DB-weekday")).toHaveValue("6");
  rpcCalls.length = 0;
  await page.getByTestId("plan-DB-save").click();
  await expect.poll(() => (rpcCalls.find((c) => c.fn === "save_maintenance_plan")?.body as { p: Record<string, unknown> } | undefined)?.p).toEqual(expect.objectContaining({
    type_code: "DB", interval_value: 1, interval_unit: "week", due_basis: "schedule", anchor_date: anchor }));
  await page.getByTestId("plan-RE-history").click();
  await expect(page.getByTestId("plan-RE-hist")).toContainText("وحدة الفترة: يوم ← شهر");
  rpcCalls.length = 0;
  await page.getByTestId("plan-RE-delete").click();
  await page.getByRole("dialog").getByRole("button", { name: /تأكيد|نعم|حذف/ }).last().click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "delete_maintenance_plan")?.body).toEqual({ p_type: "RE" });
  await noHorizontalOverflow(page);
});

test("admin approves or returns a closing request", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/faults/f000000a-0000-4000-8000-000000000000");
  await expect(page.getByTestId("close-pending")).toContainText("غيرت الثرموستات");
  rpcCalls.length = 0;
  await page.getByTestId("return-close").click();
  await expect(page.getByTestId("close-review-save")).toBeDisabled();                     // returning needs a reason
  await page.getByTestId("close-review-note").fill("صوّر بعد التشغيل");
  await page.getByTestId("close-review-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "review_fault_close")?.body)
    .toEqual({ p_fault: "f000000a-0000-4000-8000-000000000000", p_decision: "return", p_note: "صوّر بعد التشغيل" });
});

test("maintenance manager: own overview, scope only, no admin pages", async ({ page }, info) => {
  await login(page, "mm");
  await expect(page.getByTestId("manager-kpis")).toBeVisible();
  await expect(page.getByTestId("my-team")).toContainText("Karim");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-mm-home.png`, fullPage: true });
  await page.goto("./#/performance");                                                       // the performance report, scoped by the database
  await expect(page.locator("main h1")).toContainText("أداء الفنيين");
  await page.goto("./#/admin/maintenance-settings");
  await expect(page).toHaveURL(/#\/m$/);                                                  // admin pages send the manager home
  await page.goto("./#/admin/staff");
  await expect(page).toHaveURL(/#\/m$/);
});

test("roles & permissions: the admin creates an electrical technician role from the app (no code change)", async ({ page }, info) => {
  withElectrical();
  await login(page, "admin");
  await page.goto("./#/admin/access");
  await expect(page.locator("main h1")).toHaveText("المستخدمين والصلاحيات");
  await expect(page.getByTestId("role-branch_manager")).toContainText("أساسي");                 // built-in roles are listed, not editable
  await expect(page.getByTestId("role-edit-branch_manager")).toHaveCount(0);
  await page.getByTestId("role-members-electrical_tech").click();
  await expect(page.getByTestId("role-member-list")).toContainText("Electrician Hossam");
  rpcCalls.length = 0;
  await page.getByTestId("role-new").click();
  await page.getByTestId("role-name-ar").fill("فني مولدات");
  await page.getByTestId("role-name-en").fill("Generator technician");
  await page.getByTestId("role-code").fill("Generator_Tech");
  await expect(page.getByTestId("role-code")).toHaveValue("generator_tech");                     // codes are lower-case
  await page.getByTestId("perm-faults.repair-allow").click();
  // turning on "repair" turns on what it needs
  for (const p of ["faults.view", "faults.update", "photos.upload", "photos.view", "equipment.view"]) await expect(page.getByTestId(`perm-${p}-allow`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("perm-admin.users-allow")).toBeDisabled();                       // not grantable yet
  await page.getByTestId("role-scope-dept-electrical").click();
  await page.getByTestId("role-scope-zone-*").click();
  await page.getByTestId("role-scope-mode-assigned_only").click();
  await expect(page.getByTestId("role-save")).toBeDisabled();                                    // a reason is required
  await page.getByTestId("role-reason").fill("فريق المولدات الجديد");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-access-role-editor.png` });
  await page.getByTestId("role-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_access_role")?.body.p).toEqual(expect.objectContaining({
    code: "generator_tech", name_ar: "فني مولدات", active: true, reason: "فريق المولدات الجديد",
    scopes: expect.arrayContaining([{ kind: "dept", value: "electrical", effect: "allow" }, { kind: "zone", value: "*", effect: "allow" }, { kind: "mode", value: "assigned_only", effect: "allow" }]),
    permissions: expect.arrayContaining([{ code: "faults.repair", effect: "allow" }, { code: "faults.view", effect: "allow" }]) }));
});

test("roles & permissions: a user's roles, a DENY with a reason, the effective preview and the history", async ({ page }, info) => {
  withElectrical();
  await login(page, "admin");
  await page.goto("./#/admin/access?tab=users&staff=e9000000-0000-4000-8000-0000000000f1");
  await expect(page.getByTestId("user-access")).toContainText("Electrician Hossam");
  await expect(page.getByTestId("access-preview").locator('tr[data-code="faults.repair"]')).toHaveAttribute("data-effective", "allow");
  await expect(page.getByTestId("access-preview").locator('tr[data-code="faults.close"]')).toHaveAttribute("data-effective", "none");
  await page.getByTestId("check-run").click();
  await expect(page.getByTestId("check-result")).toContainText("من دور");
  rpcCalls.length = 0;
  await page.getByTestId("user-edit").click();
  await expect(page.getByTestId("user-role-electrical_tech")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("user-perm-faults.repair-deny").click();
  await page.getByTestId("user-reason").fill("تدريب أسبوع");
  await page.getByTestId("user-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "set_staff_access")?.body.p).toEqual(expect.objectContaining({
    staff_id: "e9000000-0000-4000-8000-0000000000f1", roles: ["r00000e1-0000-4000-8000-000000000000"],
    permissions: [{ code: "faults.repair", effect: "deny" }], reason: "تدريب أسبوع" }));
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("access-history")).toContainText("فريق الكهرباء الجديد");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-access-history.png` });
});

test("a user on a custom role sees only their assigned work and the screens their permissions open", async ({ page }, info) => {
  await login(page, "el");
  await expect(page.locator("main h1")).toHaveText("شغلي");
  await expect(page.getByTestId("my-assigned")).toContainText("DB-1");
  await expect(page.getByTestId("my-assigned")).not.toContainText("RE-");                        // no refrigeration faults
  const nav = page.locator("nav").first();
  await expect(page.getByRole("link", { name: "بلّغ عن عطل" })).toHaveCount(0);              // no faults.report
  await page.goto("./#/admin/staff");                                                            // admin pages send them home
  await expect(page.locator("main h1")).toHaveText("شغلي");
  await page.goto("./#/faults/f00000e1-0000-4000-8000-000000000000");
  await expect(page.getByTestId("assigned-to")).toContainText("العطل ده متعيّن لك");
  await expect(page.getByTestId("fault-actions")).toContainText("تسجيل إصلاح");
  await expect(page.getByTestId("assign-open")).toHaveCount(0);                                  // no faults.assign
  await expect(page.getByTestId("approve-close")).toHaveCount(0);
  await expect(page.getByTestId("fault-log")).toContainText("تعيين");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-custom-fault.png` });
  void nav;
});

test("the admin assigns a fault to someone who can receive it", async ({ page }) => {
  withElectrical();
  await login(page, "admin");
  await page.goto("./#/faults/f00000e1-0000-4000-8000-000000000000");
  rpcCalls.length = 0;
  await page.getByTestId("assign-open").click();
  await expect(page.getByTestId("assignee").locator("option")).toHaveCount(2);                   // "not assigned" + the one eligible electrician
  await page.getByTestId("assignee").selectOption("");
  await page.getByTestId("assign-note").fill("هيتعيّن تاني بكرة");
  await page.getByTestId("assign-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "assign_fault")?.body).toEqual({ p_fault: "f00000e1-0000-4000-8000-000000000000", p_staff: null, p_note: "هيتعيّن تاني بكرة" });
});

test("before migration 33 the app keeps the built-in screens", async ({ page }) => {
  missingRpc.add("my_access");
  try {
    await login(page, "bm");
    await expect(page.getByRole("link", { name: "بلّغ عن عطل" }).first()).toBeVisible();
  } finally { missingRpc.delete("my_access"); }
});

test("role editor waits for the saved permissions and scope: a slow network never saves an empty role", async ({ page }) => {
  slowTables.role_permissions = 2500; slowTables.role_scopes = 5000;
  try {
    withElectrical();
    await login(page, "admin");
    await page.goto("./#/admin/access");
    await expect(page.getByTestId("role-edit-electrical_tech")).toBeDisabled();                  // permissions still loading
    await expect(page.getByTestId("role-edit-electrical_tech")).toBeEnabled({ timeout: 10_000 });
    await page.getByTestId("role-edit-electrical_tech").click();
    await expect(page.getByTestId("role-loading")).toBeVisible();                                // scope still loading: no form, no save button
    await expect(page.getByTestId("role-save")).toHaveCount(0);
    await expect(page.getByTestId("role-scope-dept-electrical")).toHaveAttribute("data-state", "allow", { timeout: 10_000 });
    await expect(page.getByTestId("perm-faults.repair-allow")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("role-scope-mode-assigned_only")).toHaveAttribute("data-state", "allow");
    // close and reopen: still the saved values
    await page.keyboard.press("Escape");
    await page.getByTestId("role-edit-electrical_tech").click();
    await expect(page.getByTestId("perm-faults.repair-allow")).toHaveAttribute("aria-pressed", "true");
    rpcCalls.length = 0;
    await page.getByTestId("role-reason").fill("تعديل الوصف");
    await page.getByTestId("role-save").click();
    await expect.poll(() => rpcCalls.find((c) => c.fn === "save_access_role")?.body.p).toEqual(expect.objectContaining({
      id: "r00000e1-0000-4000-8000-000000000000",
      permissions: expect.arrayContaining([{ code: "faults.repair", effect: "allow" }, { code: "equipment.view", effect: "allow" }]),
      scopes: expect.arrayContaining([{ kind: "dept", value: "electrical", effect: "allow" }, { kind: "mode", value: "assigned_only", effect: "allow" }]) }));
    const sent = rpcCalls.find((c) => c.fn === "save_access_role")!.body.p as { permissions: unknown[]; scopes: unknown[] };
    expect(sent.permissions).toHaveLength(8);                                                      // all 8 saved permissions, none lost
    expect(sent.scopes).toHaveLength(3);
  } finally { delete slowTables.role_permissions; delete slowTables.role_scopes; }
});

test("scope editor shows every saved DENY (department, zone, type, unit) and can change or remove it", async ({ page }) => {
  withElectrical();
  await login(page, "admin");
  await page.goto("./#/admin/access");
  await page.getByTestId("role-edit-cold_block").click();
  await expect(page.getByTestId("role-scope-dept-refrigeration")).toHaveAttribute("data-state", "deny");
  await expect(page.getByTestId("role-scope-dept-refrigeration")).toContainText("✕");
  await expect(page.getByTestId("role-scope-zone-*")).toHaveAttribute("data-state", "deny");
  await expect(page.getByTestId("role-scope-type-RE")).toHaveAttribute("data-state", "deny");    // a type of a department not allowed: still shown
  await expect(page.getByTestId("role-scope-asset-a0000001-0000-4000-8000-000000000000")).toHaveAttribute("data-state", "deny");   // a single unit: shown, editable
  await expect(page.getByTestId("role-scope-dept-electrical")).toHaveAttribute("data-state", "none");
  // cycle: none → allow → deny → none
  await page.getByTestId("role-scope-dept-electrical").click();
  await expect(page.getByTestId("role-scope-dept-electrical")).toHaveAttribute("data-state", "allow");
  await page.getByTestId("role-scope-dept-electrical").click();
  await expect(page.getByTestId("role-scope-dept-electrical")).toHaveAttribute("data-state", "deny");
  await page.getByTestId("role-scope-dept-refrigeration").click();                                // deny → none
  await page.getByTestId("role-scope-asset-a0000001-0000-4000-8000-000000000000").click();                          // deny → none
  rpcCalls.length = 0;
  await page.getByTestId("role-reason").fill("مراجعة القيود");
  await page.getByTestId("role-save").click();
  await expect.poll(() => (rpcCalls.find((c) => c.fn === "save_access_role")?.body.p as { scopes?: unknown[] } | undefined)?.scopes).toEqual(expect.arrayContaining([
    { kind: "zone", value: "*", effect: "deny" }, { kind: "type", value: "RE", effect: "deny" }, { kind: "dept", value: "electrical", effect: "deny" }]));
  const scopes = (rpcCalls.find((c) => c.fn === "save_access_role")!.body.p as { scopes: { kind: string; value: string }[] }).scopes;
  expect(scopes).toHaveLength(3);                                                                 // refrigeration and the unit were removed on purpose
  await noHorizontalOverflow(page);
});

test("routes follow permissions: a DENY closes a built-in screen, a grant opens a screen, nothing opens without one", async ({ page }) => {
  // a refrigeration technician whose "faults.view" the admin denied (my_access no longer lists it)
  permsOverride.rf = ["equipment.view", "equipment.history", "faults.receive", "faults.update", "faults.repair", "maintenance.view", "audits.view", "audits.perform", "photos.view", "photos.upload"];
  try {
    await login(page, "rf");
    const home = (await page.locator("main h1").innerText()).trim();
    await page.goto("./#/faults");
    await expect(page.locator("main h1")).toHaveText(home);                                     // sent home: DENY wins over the built-in role
    await page.goto("./#/audits");
    await expect(page.locator("main h1")).not.toHaveText(home);                                 // other built-in screens stay
  } finally { delete permsOverride.rf; }
});

test("a custom user gets exactly the screens of their permissions (plans, templates, catalog, audits, units)", async ({ page }) => {
  permsOverride.el = ["maintenance.plans", "audits.templates", "equipment.catalog", "audits.view"];
  try {
    await login(page, "el");
    for (const [hash, testid] of [["#/plans", "sec-plans"], ["#/admin/audit-templates", null], ["#/admin/assets", "catalog"], ["#/audits", null]] as const) {
      await page.goto(`./${hash}`);
      await expect(page.locator("main h1")).not.toHaveText("شغلي");
      if (testid) await expect(page.getByTestId(testid)).toBeVisible();
    }
    await expect(page.getByRole("tab", { name: "المعدات", exact: false })).toHaveCount(0);       // no unit registry without equipment.register / edit / activate
    for (const hash of ["#/admin/staff", "#/admin/maintenance-settings", "#/asset/a0000001-0000-4000-8000-000000000000", "#/due"]) {
      await page.goto(`./${hash}`);
      await expect(page.locator("main h1")).toHaveText("شغلي");                                 // not granted: home
    }
  } finally { delete permsOverride.el; }
});

/* QA route coverage: every declared route pattern is opened by URL as a role allowed to use it (Fixture data,
   not Production). Each must stay on its URL (no redirect to the role's home), show its page title, show no error
   banner and not scroll sideways. */

test("a fire technician opening a branch that is not theirs gets a clear message, not the form", async ({ page }) => {
  await login(page, "tech");
  await page.goto("./#/tech/inspect/DS5");
  await expect(page.locator(".banner.bad")).toContainText("الفرع مش موجود أو موقوف");
});
test("an unknown address falls back to the role's home page", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/no-such-page");
  await expect(page.locator("main h1").first()).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#/admin");
});
for (const [who, route] of ROUTES) test(`route opens: ${route} (${who})`, async ({ page }) => {
  await login(page, who);
  // the role's home is already open after sign-in; navigating to the same URL again only reloads it (WebKit)
  if (new URL(page.url()).hash.split("?")[0] !== `#${route}`) await page.goto(`./#${route}`);
  await expect(page.locator("main h1").first()).toBeVisible();
  expect(new URL(page.url()).hash.split("?")[0]).toBe(`#${route}`);
  await expect(page.locator(".banner.bad")).toHaveCount(0);
  await noHorizontalOverflow(page);
});

test("a unit moves to another branch with a reason; its page shows where it has been (QR id unchanged)", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
  await expect(page.getByTestId("history-entries").getByTestId("move-row")).toHaveCount(1);
  await expect(page.getByTestId("move-row")).toContainText("DS7 → DS5");
  await expect(page.getByTestId("move-row")).toContainText("moved when DS7 was refitted");
  await page.getByTestId("move-unit").click();
  await expect(page.getByTestId("move-to").locator("option[value='DS5']")).toHaveCount(0);       // not its own branch
  await expect(page.getByTestId("move-save")).toBeDisabled();
  await page.getByTestId("move-to").selectOption("DS7");
  await page.getByTestId("move-reason").fill("ab");
  await expect(page.getByTestId("move-save")).toBeDisabled();                                    // reason: 3 characters at least
  await page.getByTestId("move-number").fill("7x");
  await expect(page.getByTestId("move-number")).toHaveValue("7");                                // digits only
  await page.getByTestId("move-reason").fill("DS7 needs a second fridge");
  rpcCalls.length = 0;
  await page.getByTestId("move-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "transfer_asset")?.body).toEqual({ p: {
    asset_id: "a0000004-0000-4000-8000-000000000000", to_store: "DS7", number: 7, reason: "DS7 needs a second fridge" } });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await noHorizontalOverflow(page);
});

test("before migration 37 the unit page has no move button and no move history (nothing breaks)", async ({ page }) => {
  missingTables.add("asset_transfers");
  try {
    await login(page, "admin");
    await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
    await expect(page.getByTestId("history-entries")).toBeVisible();
    await expect(page.getByTestId("move-unit")).toHaveCount(0);
    await expect(page.getByTestId("move-row")).toHaveCount(0);
  } finally { missingTables.delete("asset_transfers"); }
});

test("a branch manager sees where a unit has been but cannot move it", async ({ page }) => {
  await login(page, "bm");
  await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
  await expect(page.getByTestId("move-row")).toBeVisible();
  await expect(page.getByTestId("move-unit")).toHaveCount(0);
});

test("sensitive actions ask inside the app (never the browser's confirm / prompt); Escape closes only the question", async ({ page }) => {
  const native: string[] = [];
  page.on("dialog", async (d) => { native.push(d.type()); await d.dismiss(); });
  await login(page, "admin");
  // archive a label template: the reason is typed in the app's dialog (3 characters at least)
  await page.goto("./#/admin/labels?store=DS5");
  await page.getByTestId("label-template").selectOption("1b000002-0000-4000-8000-000000000000");
  await page.getByTestId("tpl-archive").click();
  const yes = page.getByTestId("confirm-yes");
  await expect(yes).toBeDisabled();
  await page.getByTestId("confirm-input").fill("ab");
  await expect(yes).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("confirm-input")).toHaveCount(0);                           // cancelled: nothing sent
  expect(rpcCalls.some((c) => c.fn === "archive_label_template")).toBe(false);
  await page.getByTestId("tpl-archive").click();
  await page.getByTestId("confirm-input").fill("not used any more");
  await page.getByTestId("confirm-input").press("Enter");
  await expect.poll(() => rpcCalls.find((c) => c.fn === "archive_label_template")?.body).toEqual({ p: { id: "1b000002-0000-4000-8000-000000000000", reason: "not used any more" } });
  // delete a branch: the question opens over the branch form; Escape closes the question, the form stays
  await page.goto("./#/admin/stores");
  await page.locator("tr.click").first().click();
  const form = page.getByRole("dialog").first();
  await form.getByRole("button", { name: "حذف" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  expect(rpcCalls.some((c) => c.fn === "admin_delete_store")).toBe(false);
  await form.getByRole("button", { name: "حذف" }).click();
  await page.getByTestId("confirm-yes").click();
  await expect.poll(() => rpcCalls.filter((c) => c.fn === "admin_delete_store").map((c) => (c.body as { p_force: boolean }).p_force)).toEqual([false]);
  await expect(page.getByRole("textbox", { name: /اكتب|Type/ })).toBeVisible();              // records exist: typed confirmation next
  expect(native).toEqual([]);
});

test("a new app version shows a banner instead of interrupting the screen", async ({ page }) => {
  await login(page, "admin");
  await expect(page.getByTestId("update-banner")).toHaveCount(0);
  await page.evaluate(() => { (window as unknown as { __updated?: boolean }).__updated = false;
    window.dispatchEvent(new CustomEvent("app-update-ready", { detail: () => { (window as unknown as { __updated?: boolean }).__updated = true; } })); });
  await expect(page.getByTestId("update-banner")).toBeVisible();
  await page.getByTestId("update-now").click();
  expect(await page.evaluate(() => (window as unknown as { __updated?: boolean }).__updated)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app-update-ready", { detail: () => undefined })));
  await page.getByTestId("update-banner").getByRole("button", { name: /بعدين|Later/ }).click();
  await expect(page.getByTestId("update-banner")).toHaveCount(0);
});


/* ── equipment search + complete unit history (migration 38) ── */
test("equipment search: by branch code, by name / number, and both together; same label in three branches stays apart", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/equipment-search");
  await expect(page.getByTestId("es-form")).toBeVisible();
  await expect(page.locator(".empty")).toContainText("كود الفرع");                           // empty state before searching
  // 1. branch code (any letter case)
  await page.getByTestId("es-store").fill("ds5");
  await expect(page.getByTestId("es-count")).toContainText("9");
  await expect(page.getByTestId("es-row")).toHaveCount(9);
  await expect(page.getByTestId("es-results")).not.toContainText("DS7");
  // 3. branch code + name / number
  await page.getByTestId("es-q").fill("re-1");
  await expect(page.getByTestId("es-row")).toHaveCount(1);
  await expect(page.getByTestId("es-row")).toHaveAttribute("data-id", "a0000001-0000-4000-8000-000000000000");
  await expect(page.getByTestId("es-row")).toContainText("Lebanon Square");
  // 2. name / number alone: RE-1 exists in DS1, DS5 and DS7 — three separate units
  await page.getByTestId("es-store").fill("");
  await expect(page.getByTestId("es-row")).toHaveCount(3);
  const ids = await page.getByTestId("es-row").evaluateAll((els) => els.map((e) => e.getAttribute("data-id")));
  expect(new Set(ids).size).toBe(3);
  await expect.poll(() => new URL(page.url()).hash).toContain("q=re-1");                       // the search is in the URL
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-equipment-search.png`, fullPage: true });
  // each result opens its own unit's history (by id, never by name)
  await page.getByTestId("es-row").filter({ hasText: "DS7" }).click();
  await expect(page).toHaveURL(/#\/asset\/a0000010-0000-4000-8000-000000000000/);
  await expect(page.getByTestId("history-head")).toContainText("DS7");
  // type filter + no match
  await page.goto("./#/equipment-search?type=AC");
  await expect(page.getByTestId("es-row")).toHaveCount(2);
  await page.goto("./#/equipment-search?store=DS5&q=zzz");
  await expect(page.locator(".empty")).toContainText("مفيش معدات");
});

test("dashboard: one box finds any unit (branch code, name / number, both, branch name, type) and opens its full history", async ({ page }, info) => {
  await login(page, "admin");                                                            // signing in lands on the dashboard (no second navigation:
  await expect(page).toHaveURL(/#\/admin$/);                                             // WebKit reloads the app on a goto to the same address)
  const box = page.getByTestId("quick-search");
  await expect(box).toBeVisible();
  // branch code alone → that branch's units (first 5) + a link to all of them
  await page.getByTestId("qs-input").fill("ds5");
  await expect(page.getByTestId("qs-row")).toHaveCount(5);
  await expect(page.getByTestId("qs-results")).not.toContainText("DS7");
  await expect(page.getByTestId("qs-all")).toContainText("9");
  // branch code + unit, in either order → exactly that unit
  await page.getByTestId("qs-input").fill("DS5 re-1");
  await expect(page.getByTestId("qs-row")).toHaveCount(1);
  await expect(page.getByTestId("qs-row")).toHaveAttribute("data-id", "a0000001-0000-4000-8000-000000000000");
  await page.getByTestId("qs-input").fill("re-1 DS5");
  await expect(page.getByTestId("qs-row")).toHaveAttribute("data-id", "a0000001-0000-4000-8000-000000000000");
  // unit alone → the same label in every branch, kept apart
  await page.getByTestId("qs-input").fill("re-1");
  await expect(page.getByTestId("qs-row")).toHaveCount(3);
  // a branch name works too
  await page.getByTestId("qs-input").fill("Lebanon");
  await expect(page.getByTestId("qs-results")).toContainText("Lebanon Square");
  // type filter alone
  await page.getByTestId("qs-input").fill("");
  await page.getByTestId("qs-type").selectOption("AC");
  await expect(page.getByTestId("qs-row")).toHaveCount(2);
  await page.getByTestId("qs-type").selectOption("");
  // nothing found
  await page.getByTestId("qs-input").fill("zzz");
  await expect(page.getByTestId("qs-none")).toBeVisible();
  // Enter → the full search page with the same search; a result opens the unit's complete history
  await page.getByTestId("qs-input").fill("DS7 re-1");
  await expect(page.getByTestId("qs-row")).toHaveCount(1);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-dashboard-quick-search.png`, fullPage: false });
  await page.getByTestId("qs-input").press("Enter");
  await expect(page).toHaveURL(/#\/equipment-search\?store=DS7&q=re-1/);
  await expect(page.getByTestId("es-row")).toHaveCount(1);
  await page.goBack();
  await page.getByTestId("qs-input").fill("DS7 re-1");
  await page.getByTestId("qs-row").click();
  await expect(page).toHaveURL(/#\/asset\/a0000010-0000-4000-8000-000000000000/);
  await expect(page.getByTestId("history-head")).toContainText("DS7");
  await expect(page.getByTestId("history-timeline")).toBeVisible();
});

test("home of the maintenance roles has the same box, limited to what each user may see", async ({ page }) => {
  await login(page, "bm");                                                               // lands on the role's home
  await expect(page).toHaveURL(/#\/m$/);
  await page.getByTestId("qs-input").fill("re-1");
  await expect(page.getByTestId("qs-row")).toHaveCount(1);
  await expect(page.getByTestId("qs-row")).toContainText("DS5");
  await page.getByTestId("qs-input").fill("DS7");
  await expect(page.getByTestId("qs-none")).toBeVisible();
});

for (const who of ["rf", "mm"] as const) {
  test(`the ${who} home shows the equipment box`, async ({ page }) => {
    await login(page, who);                                                              // lands on the role's home
    await expect(page).toHaveURL(/#\/m$/);
    await expect(page.getByTestId("quick-search")).toBeVisible();
  });
}

test("equipment search follows the user's scope: a branch manager finds only their branch", async ({ page }) => {
  await login(page, "bm");
  await page.goto("./#/equipment-search?q=RE-1");
  await expect(page.getByTestId("es-row")).toHaveCount(1);
  await expect(page.getByTestId("es-row")).toContainText("DS5");
  await page.goto("./#/equipment-search?store=DS7");
  await expect(page.locator(".empty")).toContainText("مفيش معدات");
  // another branch's unit opened by its link: the server refuses
  await page.goto("./#/asset/a0000010-0000-4000-8000-000000000000");
  await expect(page.locator(".banner.bad")).toBeVisible();
  await expect(page.getByTestId("history-entries")).toHaveCount(0);
});

test("unit history: every record newest first, filters for open / resolved / recurring, each fault opens its details", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
  const list = page.getByTestId("history-entries");
  await expect(list.locator("> li[data-kind='fault']")).toHaveCount(3);
  await expect(list.locator("> li[data-kind='audit']")).toHaveCount(1);
  await expect(list.locator("> li[data-kind='transfer']")).toHaveCount(1);
  const ats = await list.locator("> li .code").first().allTextContents();
  expect(ats.length).toBeGreaterThan(0);
  await expect(list.locator("> li[data-recurring]")).toHaveCount(2);
  await page.getByTestId("tl-filter-open").click();
  await expect(page.locator(".empty")).toContainText("مفيش أعطال مفتوحة");                    // useful empty state
  await page.getByTestId("tl-filter-recurring").click();
  await expect(list.locator("> li")).toHaveCount(2);
  await page.getByTestId("tl-filter-moves").click();
  await expect(list.getByTestId("move-row")).toHaveCount(1);
  await page.getByTestId("tl-filter-all").click();
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-unit-timeline.png`, fullPage: true });
  await list.getByTestId("tl-open-fault").first().click();
  await expect(page).toHaveURL(/#\/faults\/f0000002-0000-4000-8000-000000000000/);
});

test("unit history pages: 'show older' loads the next page without repeating records", async ({ page }) => {
  await login(page, "admin");
  await page.route(/rest\/v1\/rpc\/asset_timeline/, async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}") as { p: { before_id?: string } };
    const mk = (n: number) => ({ kind: "maintenance", at: new Date(Date.UTC(2026, 10, 30 - n)).toISOString(), rid: `m${n}`,
      data: { id: `m${n}`, kind: "periodic", notes: `service ${n}`, by: "Karim", at: new Date(Date.UTC(2026, 10, 30 - n)).toISOString(), store_code: "DS5", photos: [] } });
    const first = !body.p.before_id;
    const entries = first ? Array.from({ length: 20 }, (_, i) => mk(i)) : [mk(20), mk(21)];
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ entries, has_more: first, next: first ? { before_at: entries[19].at, before_id: "m19" } : null }) });
  });
  await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
  const items = page.getByTestId("history-entries").locator("> li");
  await expect(items).toHaveCount(20);
  await page.getByTestId("tl-more").click();
  await expect(items).toHaveCount(22);
  await expect(page.getByTestId("tl-more")).toHaveCount(0);
  await expect(page.getByTestId("history-timeline")).toContainText("ده أول سجل للوحدة");
});

test("before migration 38: the unit page shows the previous full history and search says it is not ready", async ({ page }) => {
  for (const f of ["asset_overview", "asset_timeline", "search_equipment"]) missingRpc.add(f);
  try {
    await login(page, "admin");
    await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
    await expect(page.getByTestId("history-faults").locator("li")).toHaveCount(3);
    await page.goto("./#/equipment-search?store=DS5");
    await expect(page.locator(".banner.info")).toContainText("Migration 38");
  } finally { for (const f of ["asset_overview", "asset_timeline", "search_equipment"]) missingRpc.delete(f); }
});

for (const who of ["admin", "bm", "rf", "ac", "mm"] as const) {
  test(`the search screen is in the menu of ${who}`, async ({ page }) => {
    await login(page, who);
    await page.goto("./#/equipment-search");
    await expect(page.getByTestId("es-form")).toBeVisible();
    expect(await page.locator("a[href='#/equipment-search']").count()).toBeGreaterThan(0);
  });
}

/* ── migration 39: names on the teams screen, inspections sent later, the assignee works on a fire issue ── */
test("a team manager who is not the admin sees names (not ids) and can add a member", async ({ page }) => {
  permsOverride.mm = ["team.manage", "faults.view"];
  try {
    await login(page, "mm");
    await page.goto("./#/teams");
    await expect(page.getByTestId("team-RF-1")).toContainText("Karim");
    await expect(page.getByTestId("team-RF-1")).not.toContainText("c1000000");
    await page.getByTestId("tm-reason").fill("محتاجينه في الفريق");
    rpcCalls.length = 0;
    await page.getByTestId("tm-add-RF-1").selectOption("d1000000-0000-4000-8000-000000000001|member");
    await page.getByTestId("confirm-yes").click();
    await expect.poll(() => rpcCalls.find((c) => c.fn === "add_team_member")?.body).toEqual({ p: { team_id: "7e000001-0000-4000-8000-000000000000",
      staff_id: "d1000000-0000-4000-8000-000000000001", role: "member", reason: "محتاجينه في الفريق" } });
    await noHorizontalOverflow(page);
  } finally { delete permsOverride.mm; }
});
test("before migration 39 the admin's teams screen works as before", async ({ page }) => {
  missingRpc.add("team_people");
  try {
    await login(page, "admin");
    await page.goto("./#/teams");
    await expect(page.getByTestId("team-RF-1")).toContainText("Karim");
    expect(await page.getByTestId("tm-add-RF-1").locator("optgroup").count()).toBeGreaterThan(1);
  } finally { missingRpc.delete("team_people"); }
});

const issue39 = () => ({ id: "i0000007-0000-4000-8000-000000000000", issue_code: "ISS-0007", store_code: "DS1", store_name: "Maadi", equipment: "al", description: "الإنذار الصوتي مش شغال",
  priority: "high", status: "assigned", created_at: "2026-12-18T09:00:00+00:00", resolved_at: null, resolution_notes: null,
  events: [{ id: 1, from_status: "open", to_status: "assigned", note: "روح الفرع بكرة", at: "2026-12-18T10:00:00+00:00", by: "Admin" }] });
test("the assignee opens the issue from the notification, starts, comments and finishes with a note", async ({ page }) => {
  myFireIssues.tech = [issue39()];
  try {
    await login(page, "tech");
    await page.goto("./#/inbox");
    await page.getByTestId("inbox").getByRole("button").first().click();
    await expect(page).toHaveURL(/#\/my-issues\?issue=i0000007/);
    const row = page.getByTestId("my-issue-ISS-0007");
    await expect(row).toContainText("Maadi"); await expect(row).toContainText("الإنذار الصوتي مش شغال");
    for (const x of ["قفل", "إعادة فتح", "حذف"]) await expect(row.getByRole("button", { name: x })).toHaveCount(0);    // the admin's actions
    await tap(row.getByRole("button", { name: "بدء الإصلاح" })); await page.getByTestId("work-save").click();
    await expect(row).toContainText("جاري");
    await tap(row.getByRole("button", { name: "إضافة تعليق" }));
    await expect(page.getByTestId("work-save")).toBeDisabled();
    await page.getByRole("dialog").getByRole("textbox").fill("مستني قطعة غيار"); await page.getByTestId("work-save").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await tap(row.locator(".btn.wine"));
    await expect(page.getByTestId("work-save")).toBeDisabled();                                    // finishing needs a note
    await page.getByRole("dialog").getByRole("textbox").fill("اتغيرت السرينة"); await page.getByTestId("work-save").click();
    await expect(row).toContainText("مستنية مسؤول النظام يقفلها");
    await expect(row).toContainText("اتغيرت السرينة");
    expect(rpcCalls.filter((c) => c.fn === "work_on_issue").slice(-3).map((c) => [c.body.p_status, c.body.p_note])).toEqual([["in_progress", null], ["in_progress", "مستني قطعة غيار"], ["resolved", "اتغيرت السرينة"]]);
    await noHorizontalOverflow(page);
  } finally { delete myFireIssues.tech; }
});
test("before migration 39 the assignee's screen says the update is not applied", async ({ page }) => {
  missingRpc.add("my_fire_issues");
  try {
    await login(page, "tech");
    await page.goto("./#/my-issues");
    await expect(page.locator(".banner.warn")).toContainText("39");
  } finally { missingRpc.delete("my_fire_issues"); }
});
test("an inspection done offline is sent with how long it waited; the queue is emptied", async ({ page }) => {
  await login(page, "tech");
  await expect(page.locator(".storelist")).toBeVisible();
  // an inspection queued two days ago on this device
  await page.evaluate(() => new Promise<void>((ok, no) => {
    const o = indexedDB.open("keyval-store"); o.onupgradeneeded = () => o.result.createObjectStore("keyval");
    o.onerror = () => no(o.error);
    o.onsuccess = () => { const tx = o.result.transaction("keyval", "readwrite"); const id = "dddddddd-0000-4000-8000-000000000001";
      tx.objectStore("keyval").put({ payload: { client_id: id, store_code: "DS1" }, owner: "131d2d1e-4afc-48f8-8142-fc8394bf8f0e", queuedAt: Date.now() - 2 * 86400_000, attempts: 0, storeName: "Maadi" }, `outbox:${id}`);
      tx.oncomplete = () => { o.result.close(); ok(); }; };
  }));
  rpcCalls.length = 0;
  await page.reload();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "submit_inspection")).toBeTruthy();
  const p = rpcCalls.find((c) => c.fn === "submit_inspection")!.body.p as { client_id: string; offline_seconds: number };
  expect(p.client_id).toBe("dddddddd-0000-4000-8000-000000000001");
  expect(Math.abs(p.offline_seconds - 2 * 86400)).toBeLessThan(120);
  await expect(page.getByText("Maadi", { exact: true }).locator("xpath=ancestor::*[contains(@class,'issue')]")).toHaveCount(0);
});

/* signing in and out around a break or a lost connection */
test("signing in after a long break works the first time", async ({ page }) => {
  await mockSupabase(page, "tech");
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("fs-last-activity", String(Date.now() - 3 * 86400_000)));
  await page.getByLabel(/اسم المستخدم|Username/).fill("tech002");
  await page.getByLabel(/كلمة المرور|Password/).fill("Test-password-123");
  await page.getByRole("button", { name: /تسجيل الدخول|Sign in/ }).click();
  await page.locator("main h1").waitFor();
  await page.waitForTimeout(500);
  await expect(page.locator("main h1")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("fs-auth"))).not.toBeNull();
});
test("opened without a server: retry or sign out, and sign out really reaches the login screen", async ({ page }) => {
  await login(page, "tech");
  await page.waitForTimeout(1500); await forgetCopy(page);                                       // nothing kept on this device (see v131-offline for the rest)
  await page.route(DB, (r) => r.abort());
  await page.reload();
  await expect(page.getByTestId("start-failed")).toBeVisible({ timeout: 20_000 });                 // the client repeats a read for some seconds first
  await page.getByTestId("start-failed").locator(".btn:not(.pri)").click();
  await expect(page.locator(".lbtn")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("fs-auth"))).toBeNull();
});
test("opened without a server and with an old token: still not shown as signed out; it goes on when the server answers", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1440", "waits for the 30 s renewal attempts of supabase-js; the same code on every size");
  test.setTimeout(120_000);
  await login(page, "tech");
  await page.waitForTimeout(1500); await forgetCopy(page);                                       // nothing kept on this device (see v131-offline for the rest)
  await page.route(DB, (r) => r.abort());
  const expire = () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem("fs-auth")!); s.expires_at = Math.floor(Date.now() / 1000) - 60; localStorage.setItem("fs-auth", JSON.stringify(s)); });
  await expire(); await page.reload();
  await expect(page.getByTestId("start-failed")).toBeVisible({ timeout: 60_000 });
  await page.unroute(DB); await mockSupabase(page, "tech");
  await page.getByTestId("start-failed").locator(".btn.pri").click();
  await expect(page.locator("main h1")).toBeVisible({ timeout: 20_000 });
});
test("after a lost answer the same unit can be reported again: that is a report of its own", async ({ page }) => {
  await login(page, "bm");
  const sent: { client_id: string; body: { asset_id: string } }[] = [];
  await page.route(/rpc\/submit_work/, (r) => { if (r.request().method() !== "POST") return r.fallback(); sent.push(JSON.parse(r.request().postData()!).p); return r.abort(); });
  for (const i of [1, 2]) {
    await page.goto("./#/faults/new");
    await page.getByTestId("fault-type").getByRole("button", { name: /تلاجة تبريد/ }).click();
    await page.getByTestId("fault-number").getByRole("button", { name: "RE-2" }).click();
    if (i === 2) await expect(page.getByTestId("waiting-here")).toBeVisible();                     // the first one is shown, so it is not repeated by mistake
    await page.getByTestId("fault-desc").fill("التلاجة مش بتبرد");
    await page.getByTestId("fault-photos-input").setInputFiles(JPEG);
    await expect(page.getByTestId("fault-photos").locator("img")).toHaveCount(1);
    await page.getByTestId("fault-send").click();
    await expect(page).toHaveURL(/#\/faults$/);
    await expect(page.getByTestId("outbox-bar")).toContainText(String(i));
  }
  expect(new Set(sent.map((x) => x.client_id)).size).toBe(2);
});
test("template editor: the limits move with their question", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/audit-templates");
  await page.getByTestId("new-template").click();
  await page.getByTestId("add-item").click();
  for (const [n, name, min] of [[1, "Fridge", "2.5"], [2, "Freezer", "-22"]] as const) {
    const it = page.getByTestId(`tpl-item-${n}`);
    await it.getByLabel("اسم البند (English)").fill(name);
    await it.getByLabel("نوع الإجابة").selectOption("number");
    await it.locator(".g3 input").nth(1).pressSequentially(min);
    await expect(it.locator(".g3 input").nth(1)).toHaveValue(min);
  }
  await page.getByTestId("tpl-item-1").locator(".btn.danger").click();
  await expect(page.getByTestId("tpl-item-1").getByLabel("اسم البند (English)")).toHaveValue("Freezer");
  await expect(page.getByTestId("tpl-item-1").locator(".g3 input").nth(1)).toHaveValue("-22");
});
test("a custom role gets the weekly check button only with the permission the server asks for", async ({ page }) => {
  try {
    permsOverride.el = ["equipment.view", "equipment.history", "maintenance.perform"];
    await login(page, "el");
    // the electrical department as the admin may set it: a weekly check of every unit
    await page.route(/rest\/v1\/departments/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify([
      { code: "electrical", name_ar: "الكهرباء", name_en: "Electrical", icon: "bolt", sort: 1, active: true, unit_check: "weekly_audit", weekly_target: true, fault_prefix: null, zone_techs: false, zone_tech_limit: null, builtin_role: null, notify_name_ar: null }]) }));
    await page.goto("./#/asset/a00000e1-0000-4000-8000-000000000000");
    await expect(page.getByTestId("history-head")).toBeVisible();   // only the # changed: let it load before reloading
    await page.reload();
    await expect(page.getByTestId("history-head")).toBeVisible();
    await expect(page.getByTestId("do-service")).toHaveCount(0);
    permsOverride.el = ["equipment.view", "equipment.history", "audits.perform"];
    await page.reload();
    await expect(page.getByTestId("do-service")).toBeVisible();
  } finally { delete permsOverride.el; }
});

/* white text on coloured surfaces: 4.5:1 or more, light and dark */
for (const theme of ["light", "dark"] as const) test(`white text on brand / status surfaces is readable (${theme})`, async ({ page }) => {
  await login(page, "admin");
  await page.evaluate((t) => { if (t === "dark") document.documentElement.setAttribute("data-theme", "dark"); else document.documentElement.removeAttribute("data-theme"); }, theme);
  const low = await page.evaluate(() => {
    const lum = (c: string) => { const [r, g, b] = c.match(/[\d.]+/g)!.slice(0, 3).map((x) => { const v = Number(x) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const out: string[] = [];
    for (const disc of ["", "refrigeration", "ac"]) {
      if (disc) document.documentElement.setAttribute("data-disc", disc); else document.documentElement.removeAttribute("data-disc");
      const box = document.createElement("div"); document.body.append(box);
      for (const html of ['<button class="btn ember">x</button>', '<button class="btn wine">x</button>', '<div class="av">x</div>', '<div class="navi"><span class="cnt">1</span></div>', '<span class="bell-dot">1</span>',
        '<button class="chip c-bad" aria-pressed="true">x</button>', '<button class="chip c-warn" aria-pressed="true">x</button>', '<div class="toast ok">x</div>', '<div class="toast bad">x</div>', '<div class="login"><button class="lbtn">x</button></div>']) {
        box.innerHTML = html; const el = box.querySelector<HTMLElement>(".cnt,.lbtn") ?? (box.firstElementChild as HTMLElement); el.style.transition = "none";
        const cs = getComputedStyle(el); const a = lum(cs.color), b = lum(cs.backgroundColor); const c = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (c < 4.5) out.push(`${disc || "brand"} ${html} ${cs.color} on ${cs.backgroundColor} ${c.toFixed(2)}`);
      }
      box.remove();
    }
    return out;
  });
  expect(low).toEqual([]);
});
