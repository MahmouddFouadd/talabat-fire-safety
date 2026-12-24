import { expect, test, type Page } from "@playwright/test";
import { login, rpcCalls, setLang, writes } from "./mock";
import { layoutProblems } from "./layout";

test.beforeEach(({}, info) => { test.skip(!["desktop-1440", "android-pixel7"].includes(info.project.name), "one phone and one desktop are enough here"); });

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "*" }, body: JSON.stringify(body) });
/** answers the GET requests of one table (or every call of an RPC) differently from the mock */
async function answer(page: Page, path: string, reply: (url: URL) => { body: unknown; status?: number } | null, method = "GET") {
  await page.route((u) => u.pathname.endsWith(`/rest/v1/${path}`), async (route) => {
    if (route.request().method() !== method) return route.fallback();
    const r = reply(new URL(route.request().url())); if (!r) return route.fallback();
    return route.fulfill(json(r.body, r.status));
  });
}
const DENIED = { body: { code: "XX000", message: "boom" }, status: 400 };

test("settings: saving one card keeps what was typed in the others, and writes only what changed", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/settings");
  // the server really keeps the new photo limit, so the reload after the save brings fresh values
  let photos = 4;
  await answer(page, "app_settings", () => ({ body: [{ key: "app_name_ar", value: "القديم" }, { key: "app_name_en", value: "Old" }, { key: "overdue_days", value: 7 }, { key: "session_idle_minutes", value: 480 }, { key: "audit_max_photos", value: photos }] }));
  await page.reload();
  const name = page.getByLabel(/الاسم في شاشة الدخول.*عربي/); await expect(name).toHaveValue("القديم");
  await expect(page.getByTestId("general-save")).toBeDisabled();                       // nothing changed, nothing to save
  await name.fill("الاسم الجديد");
  const typeName = page.getByTestId("eq-types").getByLabel("الاسم بالعربي").first(); await typeName.fill("طفاية جديدة");
  writes.length = 0;
  await page.getByTestId("audit-settings").getByRole("spinbutton").fill("3");
  photos = 3;
  const reload = page.waitForResponse((r) => r.url().includes("/app_settings") && r.request().method() === "GET");
  await page.getByTestId("audit-settings-save").click(); await reload;
  await expect(page.getByText("اتحفظ").first()).toBeVisible();
  expect(rpcCalls.filter((c) => c.fn === "save_settings").map((c) => c.body.p_changes)).toEqual([[{ key: "audit_max_photos", from: 4, to: 3 }]]);
  await expect(name).toHaveValue("الاسم الجديد"); await expect(typeName).toHaveValue("طفاية جديدة");
  await expect(page.getByTestId("audit-settings-save")).toBeDisabled();
});

test("settings: the limits are written and the wrong field is marked", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/settings");
  await expect(page.getByText("من 5 لـ 1440 دقيقة")).toBeVisible();
  const days = page.getByRole("spinbutton").first(); await days.fill("0");
  await expect(days).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("اكتب رقم صحيح جوه الحدود المكتوبة.")).toHaveCount(1);
  await expect(page.getByTestId("general-save")).toBeDisabled();
  await days.fill("10"); await expect(page.getByTestId("general-save")).toBeEnabled();
});

test("equipment types: a failed load is an error with a retry, never an empty list that says saved", async ({ page }) => {
  await login(page, "admin");
  let fail = true; await answer(page, "equipment_types", () => (fail ? DENIED : null));
  await page.goto("./#/admin/settings"); await page.reload();                          // nothing cached
  const retry = page.getByRole("alert").getByRole("button"); await expect(retry).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("eqtypes-save")).toHaveCount(0);
  fail = false; await retry.click();
  await expect(page.getByTestId("eq-types").locator(".eqtype-row")).toHaveCount(7);
});

test("equipment types: a failure in the middle says what was saved and keeps the rest on the screen", async ({ page }) => {
  await login(page, "admin");
  let fail = true;
  await page.route((u) => u.pathname.endsWith("/rest/v1/equipment_types"), async (route) => {
    if (route.request().method() !== "PATCH" || !fail || !route.request().url().includes("code=eq.fs")) return route.fallback();
    return route.abort("connectionfailed");
  });
  await page.goto("./#/admin/settings");
  const names = page.getByTestId("eq-types").getByLabel("الاسم بالعربي");
  for (let i = 0; i < 4; i++) await names.nth(i).fill(`نوع ${i}`);
  writes.length = 0; await page.getByTestId("eqtypes-save").click();
  await expect(page.getByTestId("types-problem")).toContainText("2 / 4");
  await expect(names.nth(2)).toHaveValue("نوع 2"); await expect(names.nth(3)).toHaveValue("نوع 3");
  await expect(page.locator(".toast.ok")).toHaveCount(0);
  await expect(page.getByTestId("eqtypes-save")).toBeEnabled();
  expect(writes.map((w) => w.body)).toEqual([{ name_ar: "نوع 0" }, { name_ar: "نوع 1" }]);       // only what changed is sent
  expect((await layoutProblems(page))).toEqual([]);
});

test("backup: no file when the activity log could not be written", async ({ page }) => {
  await login(page, "admin");
  let fail = true; await answer(page, "rpc/log_event", () => (fail ? { body: { code: "P0001", message: "NOT_AUTHORIZED" }, status: 400 } : null), "POST");
  await page.goto("./#/admin/settings");
  let files = 0; page.on("download", () => { files++; });
  await page.getByTestId("backup").click();
  await expect(page.locator(".toast.bad")).toContainText("مش مسموح"); expect(files).toBe(0);
  fail = false; const d = page.waitForEvent("download"); await page.getByTestId("backup").click();
  expect((await d).suggestedFilename()).toContain("backup");
});

test("icon names are words in both languages", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/settings");
  await page.getByRole("button", { name: "إضافة نوع" }).first().click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "علامة خروج" })).toBeVisible();
  await page.keyboard.press("Escape"); await setLang(page, "en");
  await expect(page.getByText("5 to 1440 minutes")).toBeVisible();
});

test("access: a copy of a built-in role starts with its permissions; the administrator is not copied", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/access");
  await expect(page.getByTestId("role-copy-admin")).toHaveCount(0); await expect(page.getByTestId("role-copy-technician")).toHaveCount(0);
  await page.getByTestId("role-copy-refrigeration_tech").click();
  await expect(page.getByTestId("role-copy-hint")).toBeVisible();
  await expect(page.getByTestId("perm-faults.repair-allow")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("perm-maintenance.perform-allow")).toHaveAttribute("aria-pressed", "false");
  // technician performance shows only the people of team.view, so it turns it on
  await page.getByTestId("perm-reports.performance-allow").click();
  await expect(page.getByTestId("perm-team.view-allow")).toHaveAttribute("aria-pressed", "true");
});

test("access: a rule on a switched-off team is listed and can be removed", async ({ page }) => {
  await login(page, "admin");
  const T = "7e000001-0000-4000-8000-000000000000";
  await answer(page, "teams", () => ({ body: [{ id: T, name: "RF-1", department: "refrigeration", active: false }, { id: "7e000002-0000-4000-8000-000000000000", name: "AC-1", department: "ac", active: true }] }));
  await answer(page, "role_scopes", () => ({ body: [{ id: 1, role_id: "r00000e2-0000-4000-8000-000000000000", kind: "team", value: T, effect: "allow" }] }));
  await page.goto("./#/admin/access"); await page.getByTestId("role-edit-cold_block").click();
  const rule = page.getByTestId(`role-scope-other-team-${T}`); await expect(rule).toContainText("RF-1");
  await rule.getByRole("button").click(); await expect(rule).toHaveCount(0);
});

test("access: roles whose permissions did not load show an error, not 'no permissions'", async ({ page }) => {
  await login(page, "admin");
  let fail = true; await answer(page, "role_permissions", () => (fail ? DENIED : null));
  await page.goto("./#/admin/access");
  const retry = page.getByRole("alert").getByRole("button"); await expect(retry).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("لسه مفيش صلاحيات")).toHaveCount(0);
  fail = false; await retry.click(); await expect(page.getByTestId("role-electrical_tech")).toBeVisible();
});

const BM = "b1000000-0000-4000-8000-000000000001";
test("access: the note of an exception is shown, kept and sent; tables fit the screen", async ({ page }) => {
  await login(page, "admin");
  await answer(page, "staff_permissions", () => ({ body: [{ staff_id: BM, permission: "faults.report", effect: "deny", note: "لحد آخر الشهر" }] }));
  await page.goto(`./#/admin/access?tab=users&staff=${BM}`);
  await expect(page.getByTestId("access-preview")).toBeVisible();
  expect(await layoutProblems(page)).toEqual([]);
  await page.getByTestId("user-edit").click();
  await expect(page.getByTestId("user-perm-faults.report-note")).toHaveValue("لحد آخر الشهر");
  await page.getByTestId("user-perm-faults.close-deny").click();
  expect(await layoutProblems(page)).toEqual([]);
  rpcCalls.length = 0; await page.getByTestId("user-reason").fill("مراجعة"); await page.getByTestId("user-save").click();
  await expect.poll(() => (rpcCalls.find((c) => c.fn === "set_staff_access")?.body.p as { permissions: unknown } | undefined)?.permissions)
    .toEqual([{ code: "faults.report", effect: "deny", note: "لحد آخر الشهر" }, { code: "faults.close", effect: "deny" }]);
  await page.getByTestId("tab-history").click(); await expect(page.getByTestId("access-history")).toBeVisible();
  expect(await layoutProblems(page)).toEqual([]);
});

test("access: the administrator's page has no edit button; users are found by code", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/access?tab=users&staff=b0363663-9676-4595-a92e-4696139c524a");
  await expect(page.getByTestId("user-access")).toContainText("كل الصلاحيات دايمًا"); await expect(page.getByTestId("user-edit")).toHaveCount(0);
  await page.goto("./#/admin/access?tab=users"); await page.getByPlaceholder("بحث بالاسم أو الكود").fill("TECH004");
  await expect(page.getByTestId("user-pick").locator("option")).toHaveText(["—", /Samir/]);
});

test("notification monitor: the person filter can always be seen and removed", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/notifications?days=7&recipient=2c59139a-d83b-40c5-bb05-491243931cf9");   // no notifications in the period
  await expect(page.getByTestId("notif-clear")).toContainText("Bassem"); await page.getByTestId("notif-clear").click();
  await expect(page).not.toHaveURL(/recipient/); await expect(page.getByTestId("notif-clear")).toHaveCount(0);
});

test("activity log: the system, a deleted user and a list that did not load are told apart", async ({ page }) => {
  await login(page, "admin");
  const row = (id: number, actor_staff: string | null) => ({ id, at: "2026-12-20T10:00:00+00:00", actor_staff, action: "update", entity: "stores", entity_id: "DS1", detail: {} });
  await answer(page, "audit_logs", () => ({ body: [row(1, null), row(2, "00000000-0000-4000-8000-00000000dead"), row(3, "2c59139a-d83b-40c5-bb05-491243931cf9")] }));
  await page.goto("./#/admin/audit");
  const by = page.locator("table.t tbody tr td:nth-child(2)"); await expect(by).toHaveText(["النظام", "مستخدم غير موجود", "Bassem"]);
  await answer(page, "staff", (u) => (u.searchParams.has("auth_user_id") ? null : DENIED));
  await page.reload();
  await expect(page.getByRole("alert").getByRole("button")).toBeVisible({ timeout: 15_000 });
  await expect(by).toHaveText(["النظام", "الاسم متحمّلش", "الاسم متحمّلش"]);
});

test("reports: every inspection of the period is read, past the server's 1000 rows", async ({ page }) => {
  await login(page, "admin");
  const offsets: string[] = [];
  await answer(page, "inspections", (u) => {
    offsets.push(u.searchParams.get("offset") ?? "0"); const from = Number(u.searchParams.get("offset") ?? 0);
    return { body: Array.from({ length: from === 0 ? 1000 : 5 }, (_, i) => ({ id: `i${from + i}`, store_code: from ? `OLD${i}` : "DS1", submitted_at: "2026-12-20T10:00:00+00:00", inspection_date: "2026-12-20", overall_status: "ok" })) };
  });
  await page.goto("./#/admin/reports"); await expect.poll(() => offsets).toContain("1000");
});
