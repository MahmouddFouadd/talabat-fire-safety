import fs from "node:fs/promises";
import { test, expect, type Page, type Route } from "@playwright/test";
import { login, permsOverride, rpcCalls, setLang, tap, uploads } from "./mock";

/* Maintenance screens, 1.30: faults, unit history, weekly check, inbox, due list, photos. */
test.beforeEach(({ page: _page }, info) => {
  test.skip(!["desktop-1440", "android-pixel7"].includes(info.project.name), "one phone and one desktop are enough for these");
});
const JPEG = { name: "a.jpg", mimeType: "image/jpeg", buffer: Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64") };
const answer = (r: Route, body: unknown, status = 200, headers: Record<string, string> = {}) =>
  r.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "*", ...headers }, body: JSON.stringify(body) });
const change = async (page: Page, table: string, edit: (rows: Record<string, unknown>[]) => unknown) =>
  page.route(new RegExp(`rest/v1/(rpc/)?${table}(\\?|$)`), async (r) => {
    if (r.request().method() === "OPTIONS") return r.fallback();
    const name = `./fixtures/${table}.json`;
    return answer(r, edit(JSON.parse(await fs.readFile(new URL(name, import.meta.url), "utf8")) as Record<string, unknown>[]));
  });
const chooseUnit = async (page: Page) => {
  await page.goto("./#/faults/new");
  await page.getByTestId("fault-type").getByRole("button", { name: /تلاجة تبريد/ }).click();
  await page.getByTestId("fault-number").getByRole("button", { name: "RE-2" }).click();
  await page.getByTestId("fault-desc").fill("مش بتبرد");
};

test("faults: a long list opens page by page; the export has every row, in Arabic and Cairo time", async ({ page }) => {
  await login(page, "admin");
  const all = Array.from({ length: 120 }, (_, i) => ({ id: `fault-${String(i).padStart(3, "0")}`, fault_code: `RF-${i}`, asset_id: "a", store_code: "DS5", zone_id: null, asset_label: "RE-1", type_code: "RE",
    description: `x${i}`, status: "in_progress", reporter_name: "Hany", reported_at: "2026-07-09T21:30:00+00:00", resolved_at: null, resolution_notes: null }));
  const asked: string[] = [];
  await page.route(/rest\/v1\/asset_faults\?/, (r) => {
    if (r.request().method() === "OPTIONS") return r.fallback();
    const u = new URL(r.request().url()); asked.push(u.search);
    const from = Number(u.searchParams.get("offset") ?? 0); const rows = all.slice(from, from + Number(u.searchParams.get("limit") ?? 1000));
    return answer(r, rows, 200, { "content-range": `${from}-${from + rows.length - 1}/120` });
  });
  await page.goto("./#/faults?status=all&from=2026-07-10&to=2026-07-10");
  const rows = page.getByTestId("fault-list").locator(".rowitem");
  await expect(rows).toHaveCount(50);
  // a summer day in Cairo is 21:00 → 21:00 UTC
  expect(decodeURIComponent(asked[0])).toContain("reported_at=gte.2026-07-09T21:00:00.000Z&reported_at=lt.2026-07-10T21:00:00.000Z");
  await tap(page.getByTestId("faults-more")); await expect(rows).toHaveCount(100);
  await expect(page.getByTestId("faults-more")).toContainText("120");
  const dl = page.waitForEvent("download");
  await tap(page.getByTestId("faults-export"));
  const csv = (await fs.readFile((await (await dl).path())!, "utf8")).split("\r\n");
  expect(csv).toHaveLength(121);
  expect(csv[0]).toContain("كود الفرع"); expect(csv[1]).toContain("جاري الإصلاح"); expect(csv[1]).toContain("2026-07-10 00:30");
  await tap(page.getByTestId("faults-more")); await expect(rows).toHaveCount(120);
  await expect(page.getByTestId("faults-more")).toHaveCount(0);
});

test("branch manager: every filter that is on can be seen and removed; a status tab always works", async ({ page }) => {
  await login(page, "bm");
  await page.goto("./#/faults?repeat=1");
  await expect(page.getByTestId("clear-repeat")).toBeVisible();
  await page.getByRole("button", { name: "الكل", exact: true }).click();
  await expect(page).toHaveURL(/#\/faults\?status=all$/);
  await expect(page.getByTestId("fault-list").locator(".rowitem").first()).toBeVisible();
  await page.goto("./#/faults?status=resolved&rfrom=2026-12-01");
  await expect(page.getByTestId("clear-resolved")).toContainText("2026-12-01");
  await page.getByRole("button", { name: "لسه مااتقفلتش" }).click();
  await expect(page.getByTestId("clear-resolved")).toHaveCount(0);
  await expect(page.getByTestId("fault-list")).toContainText("RE-2");
  await expect(page.getByTestId("faults-active")).toHaveCount(0);
});

test("a repair of a fault reported before the unit moved saves its photos under the unit's branch of today", async ({ page }) => {
  await login(page, "rf");
  await page.route(/rest\/v1\/assets\?select=store_code/, (r) => r.request().method() === "OPTIONS" ? r.fallback() : answer(r, { store_code: "DS7" }));
  await page.goto("./#/faults/f0000001-0000-4000-8000-000000000000");
  await page.getByTestId("fault-actions").getByRole("button", { name: /تسجيل إصلاح/ }).click();
  await page.getByTestId("repair-notes").fill("x"); await page.getByTestId("repair-photos-input").setInputFiles(JPEG);
  rpcCalls.length = 0;
  await page.getByTestId("repair-save").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "add_repair")?.body.p).toBeTruthy();
  expect((rpcCalls.find((c) => c.fn === "add_repair")!.body.p as { photos: string[] }).photos[0]).toMatch(/^DS7\/a0000002-/);
});

test("photos: too many, not a photo, and one that cannot be opened are all said out loud", async ({ page }) => {
  await login(page, "bm"); await chooseUnit(page);
  const input = page.getByTestId("fault-photos-input");
  await input.setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") });
  await expect(page.getByText("اخترت ملف مش صورة، فمااتضافش.")).toBeVisible();
  await input.setInputFiles({ name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not really a photo") });
  uploads.length = 0; rpcCalls.length = 0;
  await tap(page.getByTestId("fault-send"));
  await expect(page.getByText(/فيه صورة مش قادرين نفتحها/)).toBeVisible();
  expect(uploads).toEqual([]);                                             // the original, with its location, never leaves the phone
  expect(rpcCalls.some((c) => c.fn === "report_fault")).toBe(false);
  await input.setInputFiles([1, 2, 3, 4, 5].map((n) => ({ ...JPEG, name: `${n}.jpg` })));
  await expect(page.getByText(/أقصى عدد: 4/)).toBeVisible();
  await expect(page.getByTestId("fault-photos").locator("img")).toHaveCount(4);
});

test("a report sent again after a lost answer does not upload its photo twice", async ({ page }) => {
  await login(page, "bm"); await chooseUnit(page);
  await page.getByTestId("fault-photos-input").setInputFiles(JPEG);
  let sent: string[] = [];
  await page.route(/rpc\/report_fault/, (r) => { if (r.request().method() !== "POST" || sent.length) return r.fallback(); sent = (JSON.parse(r.request().postData()!) as { p: { photos: string[] } }).p.photos; return r.abort(); });
  uploads.length = 0; rpcCalls.length = 0;
  await tap(page.getByTestId("fault-send")); await expect(page.getByText("مفيش اتصال بالإنترنت.")).toBeVisible();
  await tap(page.getByTestId("fault-send")); await expect(page).toHaveURL(/#\/faults\/f0000001/);
  expect(uploads).toEqual(sent); expect(sent).toHaveLength(1);
  expect((rpcCalls.find((c) => c.fn === "report_fault")!.body.p as { photos: string[] }).photos).toEqual(sent);
});

test("a changed report after a lost answer is a new one, with its own photo address (the first may have been saved)", async ({ page }) => {
  await login(page, "bm"); await chooseUnit(page);
  await page.getByTestId("fault-photos-input").setInputFiles(JPEG);
  let sent: string[] = [];
  await page.route(/rpc\/report_fault/, (r) => { if (r.request().method() !== "POST" || sent.length) return r.fallback(); sent = (JSON.parse(r.request().postData()!) as { p: { photos: string[] } }).p.photos; return r.abort(); });
  rpcCalls.length = 0;
  await tap(page.getByTestId("fault-send")); await expect(page.getByText("مفيش اتصال بالإنترنت.")).toBeVisible();
  await page.getByTestId("fault-desc").fill("مش بتبرد خالص");
  await tap(page.getByTestId("fault-send")); await expect(page).toHaveURL(/#\/faults\/f0000001/);
  const again = (rpcCalls.find((c) => c.fn === "report_fault")!.body.p as { photos: string[] }).photos;
  expect(again).toHaveLength(1); expect(again[0]).not.toBe(sent[0]);
});

test("weekly check with a problem says that no fault report is opened", async ({ page }) => {
  await login(page, "rf");
  await page.goto("./#/service/a0000005-0000-4000-8000-000000000000");
  await expect(page.locator("main h1")).toContainText("المراجعة الأسبوعية — WC-1");        // a cold room, not a "fridge"
  await expect(page.getByTestId("problem-note")).toHaveCount(0);
  await page.getByRole("button", { name: "بها مشكلة" }).click();
  await expect(page.getByTestId("problem-note")).toContainText("مش هتفتح بلاغ عطل");
});

test("a department without a periodic check: the unit opens its history, the form's address says why", async ({ page }) => {
  await login(page, "rf");
  await change(page, "departments", (d) => d.map((x) => ({ unit_check: "none", weekly_target: false, fault_prefix: null, zone_techs: true, zone_tech_limit: null, notify_name_ar: null, ...x, builtin_role: x.code === "refrigeration" ? "refrigeration_tech" : null })));
  await page.reload();
  await expect(page.getByTestId("maint-stores").locator("a.chip").first()).toHaveAttribute("href", /#\/asset\//);
  await page.goto("./#/service/a0000001-0000-4000-8000-000000000000");
  await expect(page.getByTestId("no-check")).toBeVisible();
  await expect(page.locator(".banner.bad")).toHaveCount(0);
});

test("a permission the admin denied takes its buttons away, also for a built-in technician", async ({ page }) => {
  permsOverride.rf = ["equipment.view", "equipment.history", "faults.view", "faults.receive", "faults.update", "maintenance.view", "audits.view", "photos.view", "photos.upload"];
  try {
    await login(page, "rf");
    await expect(page.getByTestId("maint-stores").locator("a.chip").first()).toHaveAttribute("href", /#\/asset\//);
    await expect(page.getByTestId("home-audit")).toHaveCount(0);
    await page.goto("./#/faults/f0000001-0000-4000-8000-000000000000");
    await expect(page.getByTestId("resolve")).toBeVisible();
    await expect(page.getByTestId("fault-actions").getByRole("button", { name: /تسجيل إصلاح/ })).toHaveCount(0);
    await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
    await expect(page.getByTestId("history-head")).toBeVisible();
    await expect(page.getByTestId("do-service")).toHaveCount(0);
  } finally { delete permsOverride.rf; }
});

test("custom role: any permission counts; a list that did not load is an error, not zero", async ({ page }) => {
  permsOverride.el = ["reports.performance"];
  try {
    await login(page, "el");
    await expect(page.getByTestId("use-menu")).toBeVisible();
    await expect(page.getByTestId("no-perms")).toHaveCount(0);
    permsOverride.el = ["faults.view", "faults.report"];
    await page.route(/rest\/v1\/(asset_faults|stores)\?/, (r) => r.request().method() === "OPTIONS" ? r.fallback() : answer(r, { message: "boom" }, 500));
    await page.reload();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByTestId("custom-kpis")).toHaveCount(0);
    await page.goto("./#/faults/new");
    await expect(page.getByRole("alert").getByRole("button", { name: "حاول تاني" })).toBeVisible();
    await expect(page.getByText("مفيش بيانات لسه.")).toHaveCount(0);
  } finally { delete permsOverride.el; }
});

test("search: a type chosen right after typing is kept", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/equipment-search");
  await expect(page.getByTestId("es-type").locator("option[value=RE]")).toBeAttached();
  await page.getByTestId("es-q").fill("1");
  await page.getByTestId("es-type").selectOption("RE");
  await expect(page).toHaveURL(/q=1/);
  await expect(page).toHaveURL(/type=RE/);
  await expect(page.getByTestId("es-type")).toHaveValue("RE");
  // an address opened right after typing wins, and the boxes show it
  await page.getByTestId("es-q").fill("RE-2");
  await page.goto("./#/equipment-search?store=DS7");
  await expect(page.getByTestId("es-store")).toHaveValue("DS7");
  await expect(page.getByTestId("es-q")).toHaveValue("");
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/#\/equipment-search\?store=DS7$/);
});

test("due list: a manager goes back to their own page; days late and the Cairo day of the last service are shown; long lists open in parts", async ({ page }) => {
  await login(page, "mm");
  await change(page, "maintenance_due", (d) => [{ ...d[0], last_service: "2026-12-01T22:30:00+00:00" }, ...Array.from({ length: 130 }, (_, i) => ({ ...d[3], asset_id: `u${i}`, label: `FR-${i + 1}` }))]);
  await page.goto("./#/due"); await page.reload();
  await expect(page.getByTestId("due-late")).toHaveText(/4 يوم تأخير/);
  await expect(page.getByTestId("due-list").locator("a.rowitem").first()).toContainText(/02\D*12\D*2026/);
  await expect(page.getByTestId("due-list").locator("a.rowitem")).toHaveCount(100);
  await tap(page.getByTestId("due-more"));
  await expect(page.getByTestId("due-list").locator("a.rowitem")).toHaveCount(131);
  await page.locator('main a[href$="#/m"]').first().click();
  await expect(page.getByTestId("manager-kpis")).toBeVisible();
});

test("zone filter offers only the zones of the person's branches", async ({ page }) => {
  await login(page, "mm");
  await change(page, "stores", (s) => s.filter((x) => ["DS5", "DS1"].includes(String(x.store_code))));
  await page.goto("./#/faults"); await page.reload();
  await expect(page.getByTestId("faults-filter-zone").locator("option")).toHaveCount(3);      // "all" and the two zones
});

test("a unit that is switched off can be moved; after a move the old label is mentioned", async ({ page }) => {
  await login(page, "admin");
  await page.route(/rpc\/asset_overview/, async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    const full = JSON.parse(await fs.readFile(new URL("./fixtures/asset_history_full.json", import.meta.url), "utf8")) as { asset: object };
    return answer(r, { ...full, type: null, counts: { fault: 0, maintenance: 0, audit: 0, checklist: 0, transfer: 0 }, asset: { ...full.asset, active: false } });
  });
  await page.goto("./#/asset/a0000004-0000-4000-8000-000000000000");
  await page.getByTestId("move-unit").click();
  await page.getByTestId("move-to").selectOption("DS7"); await page.getByTestId("move-reason").fill("new place");
  await page.getByTestId("move-save").click();
  await expect(page.getByTestId("reprint-note").getByRole("link")).toHaveAttribute("href", /#\/admin\/labels\?store=/);
});

test("notifications: the period applies to the list", async ({ page }) => {
  await login(page, "admin");
  const asked: string[] = [];
  page.on("request", (r) => { if (/rest\/v1\/notifications\?/.test(r.url())) asked.push(new URL(r.url()).searchParams.get("created_at") ?? ""); });
  await page.goto("./#/admin/notifications?days=7");
  await expect.poll(() => asked.some((x) => x.startsWith("gte.") && Math.abs(Date.now() - 7 * 86400_000 - Date.parse(x.slice(4))) < 60_000)).toBe(true);
});

test("a failed “mark all read” is shown and can be tried again", async ({ page }) => {
  await login(page, "tech");
  await page.route(/rpc\/mark_notifications_read/, (r) => r.abort());
  await page.goto("./#/inbox");
  const all = page.getByRole("button", { name: "تعليم الكل كمقروء" });
  await all.click();
  await expect(page.getByText("مفيش اتصال بالإنترنت.")).toBeVisible();
  await expect(all).toBeEnabled();
});

test("performance: the custom dates have their own names", async ({ page }) => {
  await login(page, "admin"); await setLang(page, "en");
  await page.goto("./#/admin/performance");
  await page.getByTestId("pp-custom").click();
  await expect(page.getByLabel("From date")).toBeVisible(); await expect(page.getByLabel("To date")).toBeVisible();
});

test("a repair changed after a lost answer: says that only the first version was saved, and can be added as a new record", async ({ page }) => {
  await login(page, "rf");
  await page.goto("./#/faults/f0000001-0000-4000-8000-000000000000");
  await page.getByTestId("fault-actions").getByRole("button", { name: /تسجيل إصلاح/ }).click();
  const ids: string[] = [];
  await page.route(/rpc\/add_repair/, (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    ids.push((JSON.parse(r.request().postData()!) as { p: { client_id: string } }).p.client_id);
    return ids.length === 1 ? r.abort() : answer(r, { id: "m1", replayed: ids.filter((x) => x === ids.at(-1)).length > 1 });
  });
  await page.getByTestId("repair-notes").fill("مروحة"); await page.getByTestId("repair-save").click();
  await expect(page.locator(".toast.bad")).toBeVisible();
  await page.getByTestId("repair-notes").fill("مروحة وغاز"); await page.getByTestId("repair-save").click();
  await expect(page.getByTestId("first-version-kept")).toBeVisible(); await expect(page.getByTestId("repair-notes")).toHaveValue("مروحة وغاز");
  await page.getByTestId("repair-save").click(); await expect(page.getByTestId("repair-notes")).toHaveCount(0);
  expect(ids).toHaveLength(3); expect(ids[1]).toBe(ids[0]); expect(ids[2]).not.toBe(ids[0]);
});
