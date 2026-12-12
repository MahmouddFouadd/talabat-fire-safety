import { test, expect, type Page } from "@playwright/test";
import jsQR from "jsqr";
import { login, mockSupabase, removed, rpcCalls, uploads, writes } from "./mock";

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

const JPEG = { name: "fault.jpg", mimeType: "image/jpeg", buffer: Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64") };

test("branch manager reports a fault: type → number → comment → photo", async ({ page }, info) => {
  await login(page, "bm");
  await page.getByTestId("home-report").click();
  await expect(page).toHaveURL(/#\/faults\/new$/);
  // only types registered for the branch are offered
  await expect(page.getByTestId("fault-type").getByRole("button")).toHaveCount(5);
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
  await page.route(/rest\/v1\/rpc\/report_fault/, (r) => r.fulfill({ status: 400, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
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
  await page.getByTestId("fault-actions").getByRole("button", { name: "اتحل" }).click();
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
  await expect(page.getByTestId("history-faults").locator("li")).toHaveCount(3);
  await expect(page.getByTestId("history-faults")).toContainText("تغيير مروحة المكثف");
  await expect(page.getByTestId("history-faults")).toContainText("إصلاح بواسطة Karim");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-unit-history.png`, fullPage: true });
});

test("AC technician cannot open refrigeration faults", async ({ page }) => {
  await login(page, "ac");
  await page.goto("./#/faults");
  await expect(page).toHaveURL(/#\/m$/);
  await page.goto("./#/faults/new");
  await expect(page).toHaveURL(/#\/m$/);
});

test("refrigeration technician audits a unit with the sheet's readings and photos", async ({ page }, info) => {
  await login(page, "rf");
  await expect(page.getByTestId("due-summary")).toContainText("متأخرة");               // preventive plan: overdue units flagged
  await page.getByRole("link", { name: /^RE-1 — مراجعة التلاجة \(متأخرة\)/ }).first().click();
  await expect(page).toHaveURL(/#\/service\/a0000001/);
  const f = page.getByTestId("audit-form");
  rpcCalls.length = 0;
  await page.getByTestId("audit-save").click();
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
  await page.getByTestId("audit-save").click();
  await expect(f.getByText("مطلوب صورتين.")).toBeVisible();                             // cleaning needs two photos
  await page.getByTestId("audit-cleaning-photo-input").setInputFiles({ ...JPEG, name: "c2.jpg" });
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-rf-audit.png`, fullPage: true });
  uploads.length = 0;
  await page.getByTestId("audit-save").click();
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
  await page.goto("./#/admin/assets?tab=plans");
  await expect(page.getByTestId("plan-RE")).toContainText("كل كام يوم: 7");
  await expect(page.getByTestId("plan-FR")).toContainText("مش محددة");
  writes.length = 0;
  await page.getByTestId("plan-FR").getByRole("textbox").fill("14");
  await page.getByTestId("plan-FR").getByRole("button", { name: "حفظ" }).click();
  await expect.poll(() => writes.find((w) => w.table === "maintenance_plans")?.body).toEqual({ type_code: "FR", interval_days: 14, active: true });
  await noHorizontalOverflow(page);
  await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
  await expect(page.getByTestId("history-due")).toContainText("مستحقة");
  await expect(page.getByTestId("history-audits")).toContainText("4°C");
  await expect(page.getByTestId("history-audits").locator("img")).toHaveCount(4);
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
  expect(decoded?.data).toMatch(/#\/asset\/a0000001-0000-4000-8000-000000000000$/);
  await expect(page.getByTestId("print")).toContainText("9");
  await page.getByRole("button", { name: "RE-3" }).click();                                    // leave one unit out of the print
  await expect(page.getByTestId("plate-RE-3")).toHaveCount(0);
  await expect(page.getByTestId("print")).toContainText("8");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-admin-labels.png`, fullPage: true });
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
  await expect(page.getByTestId("faults-store")).toHaveValue("DS5");
  await expect(page.getByTestId("fault-list")).toContainText("RE-2");
  await expect(page.getByTestId("fault-list")).toContainText("FR-1");                         // resolved one shown with status=all
  await page.getByTestId("fault-list").getByRole("link").first().click();                    // open a fault, then come back
  await expect(page).toHaveURL(/#\/faults\/f000000/);
  await page.goBack();
  await expect(page.getByTestId("faults-store")).toHaveValue("DS5");                          // filters are kept in the URL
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
  await expect(page.getByTestId("audit-actor")).toHaveValue("b0363663-9676-4595-a92e-4696139c524a");
  await expect(page.locator("main")).toContainText("DS2");
  await page.getByTestId("audit-actor").selectOption("131d2d1e-4afc-48f8-8142-fc8394bf8f0e");
  await expect(page).toHaveURL(/actor=131d2d1e/);
  await expect(page.locator("main")).not.toContainText("Dokki (renamed)");
});

test("admin notification monitor: who has unread notifications; the admin inbox stays personal", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/admin/notifications");
  const ov = page.getByTestId("notif-overview");
  await expect(ov).toContainText("Karim");
  await expect(ov.getByRole("row", { name: /Karim/ })).toContainText("1");
  await expect(page.getByTestId("notif-all").locator(".rowitem")).toHaveCount(3);              // the admin can review all of them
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
