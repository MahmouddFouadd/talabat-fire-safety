import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { login, openFilters, rpcCalls, setLang, tap } from "./mock";

/* Fire safety, release 1.30: drafts, the send queue, the review before sending, and the admin's issue, inspection and equipment-state screens. */
test.beforeEach(({}, info) => { test.skip(!["desktop-1440", "android-pixel7"].includes(info.project.name), "one phone and one desktop are enough"); });

const noHorizontalOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
const TECH = "131d2d1e-4afc-48f8-8142-fc8394bf8f0e";
type Row = Record<string, unknown>;
/** what this device keeps (IndexedDB of the app) */
const keys = (page: Page) => page.evaluate(() => new Promise<string[]>((ok, no) => {
  const o = indexedDB.open("keyval-store"); o.onupgradeneeded = () => o.result.createObjectStore("keyval"); o.onerror = () => no(o.error);
  o.onsuccess = () => { const r = o.result.transaction("keyval").objectStore("keyval").getAllKeys(); r.onsuccess = () => { o.result.close(); ok(r.result.map(String)); }; };
}));
const keep = (page: Page, key: string, value: unknown) => page.evaluate(([k, v]) => new Promise<void>((ok, no) => {
  const o = indexedDB.open("keyval-store"); o.onupgradeneeded = () => o.result.createObjectStore("keyval"); o.onerror = () => no(o.error);
  o.onsuccess = () => { const tx = o.result.transaction("keyval", "readwrite"); tx.objectStore("keyval").put(v, k as string); tx.oncomplete = () => { o.result.close(); ok(); }; };
}), [key, value] as const);
const drafts = async (page: Page) => (await keys(page)).filter((k) => k.startsWith("draft:"));
const queue = async (page: Page) => (await keys(page)).filter((k) => k.startsWith("outbox:"));
const next = (page: Page) => tap(page.getByRole("button", { name: "التالي" }));
async function toReview(page: Page) { const send = page.getByRole("button", { name: "إرسال الفحص" }); for (let i = 0; i < 12 && !(await send.isVisible()); i++) await next(page); await expect(send).toBeVisible(); }
/** the answer of submit_inspection, changed per test (later routes win over the mock) */
async function answer(page: Page, f: () => { status: number; body: unknown } | "lost") {
  const got: Row[] = [];
  await page.route(/rpc\/submit_inspection/, (r) => {
    if (r.request().method() === "OPTIONS") return r.fallback();
    got.push((JSON.parse(r.request().postData() ?? "{}") as { p: Row }).p); const a = f();
    return a === "lost" ? r.abort() : r.fulfill({ status: a.status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(a.body) });
  });
  return got;
}
const saved = { status: 200, body: { id: "x", code: "INS-Q-1", overall: "ok", issues: [], replayed: false } };
const draftOf = (daysAgo: number, extra: Row = {}) => ({ owner: TECH, step: 0, updatedAt: Date.now() - daysAgo * 86400_000, touched: ["p6"], payload: { client_id: "cccccccc-0000-4000-8000-000000000001", store_code: "DS4",
  p6: { good: 0, dmg: 1, miss: 0 }, co2: { good: 0, dmg: 0, miss: 0 }, fs: { good: 1, dmg: 0, miss: 0 }, hc: { ok: 99, hose: "good", valve: "good", glass: "good" },
  al: { system: "ok", battery: "good", detectors: "good", mcp: "good", sounders: "working" }, fp: { available: false, running: "na", tested: "na" }, items: {} }, ...extra });

test("opening the form or a notification saves no draft; the first change does, and the draft can be deleted", async ({ page }) => {
  await login(page, "tech");
  await page.goto("./#/inbox");
  await page.getByTestId("inbox").getByRole("button").first().click();
  await page.goto("./#/tech/inspect/DS4");
  await expect(page.locator(".counter").first()).toBeVisible();
  await expect(page.locator(".counter").first().getByRole("button").first()).toHaveAccessibleName(/سليم/);   // each button names its counter
  await next(page);
  await page.waitForTimeout(300);
  expect(await drafts(page)).toEqual([]);
  await page.goto("./#/tech");
  await expect(page.getByRole("button", { name: "كمّل المسودة" })).toHaveCount(0);
  await page.goto("./#/tech/inspect/DS4");
  await page.locator(".counter").first().getByRole("button", { name: "−" }).click();
  await expect.poll(() => drafts(page)).toEqual([`draft:${TECH}:DS4`]);
  await tap(page.getByTestId("draft-delete"));
  await expect(page.getByRole("dialog")).toContainText(String(new Date().getFullYear()));               // the date
  await page.getByTestId("confirm-no").click();
  expect(await drafts(page)).toHaveLength(1);
  await tap(page.getByTestId("draft-delete")); await page.getByTestId("confirm-yes").click();
  await expect(page).toHaveURL(/#\/tech$/);
  expect(await drafts(page)).toEqual([]);
});

test("an inspection done offline is sent from the result screen when the connection returns, once", async ({ page, context }) => {
  await login(page, "tech");
  await expect(page.locator(".storelist")).toBeVisible();
  await page.goto("./#/tech/inspect/DS4");
  const got = await answer(page, () => saved);
  await toReview(page);
  await expect(page.locator(".rev .r").last()).toContainText("كشافات");
  await expect(page.locator(".rev .r .p-none")).toHaveText("لا يوجد بالفرع");                          // the pump: not "all OK"
  await context.setOffline(true);
  await page.getByRole("button", { name: "إرسال الفحص" }).click();
  const ask = page.getByRole("dialog");
  await expect(ask).toContainText("كشافات الطوارئ (سليم)"); await expect(ask).toContainText("(لا يوجد بالفرع)");
  await noHorizontalOverflow(page);
  await page.getByTestId("confirm-no").click();
  expect(await queue(page)).toEqual([]);
  await page.getByRole("button", { name: "إرسال الفحص" }).click(); await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("inspection-result")).toContainText("مستني الإرسال");
  await expect(page.getByTestId("outbox-bar")).toContainText("1");
  expect(got).toHaveLength(0);
  await context.setOffline(false);
  await expect(page.getByTestId("inspection-result")).toContainText("INS-Q-1");
  await expect(page.getByTestId("outbox-bar")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(got).toHaveLength(1);
  expect(await queue(page)).toEqual([]); expect(await drafts(page)).toEqual([]);
});

test("the queue: other screens send too, a lost connection offers no delete, a refused one asks first and names branch and date", async ({ page }) => {
  await login(page, "tech");
  await expect(page.locator(".storelist")).toBeVisible();
  let reply: Parameters<typeof answer>[1] = () => "lost";
  const got = await answer(page, () => reply());
  await keep(page, "outbox:q1", { payload: { client_id: "q1", store_code: "DS4" }, owner: TECH, queuedAt: Date.parse("2026-12-14T10:00:00Z"), attempts: 0, storeName: "Nasr City" });
  await keep(page, "outbox:q2", { payload: { client_id: "q2", store_code: "DS6" }, owner: "somebody-else", queuedAt: Date.now(), attempts: 0, storeName: "X" });
  await page.goto("./#/my-issues"); await page.reload();
  await expect(page.getByTestId("outbox-bar")).toContainText("1");
  await expect.poll(() => got.length).toBeGreaterThan(0);
  await page.getByTestId("outbox-bar").getByRole("link").click();
  await expect(page.getByText("مفيش اتصال بالإنترنت")).toBeVisible();
  await expect(page.getByTestId("queued-delete")).toHaveCount(0);
  reply = () => ({ status: 400, body: { code: "P0001", message: "DUPLICATE_WEEK" } });
  await page.getByRole("button", { name: "إرسال دلوقتي" }).click();
  await page.getByTestId("queued-delete").click();
  await expect(page.getByRole("dialog")).toContainText("Nasr City"); await expect(page.getByRole("dialog")).toContainText("14 ديسمبر 2026");
  await page.getByTestId("confirm-no").click();
  expect(await queue(page)).toHaveLength(2);
  await page.getByTestId("queued-delete").click(); await page.getByTestId("confirm-yes").click();
  await expect.poll(() => queue(page)).toEqual(["outbox:q2"]);
  expect(got.every((x) => x.client_id === "q1")).toBe(true);
});

test("a draft shows its date and is brought in line with the branch; an earlier week's draft asks first", async ({ page }) => {
  await login(page, "tech");
  await expect(page.locator(".storelist")).toBeVisible();
  await keep(page, `draft:${TECH}:DS4`, draftOf(0, { qty: { p6: 1, co2: 0, fs: 1, hc: 99 } }));
  await page.goto("./#/tech/inspect/DS4");
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await expect(page.getByTestId("draft-refitted")).toContainText("كشافات الطوارئ");                     // a type the draft did not have
  await expect(page.locator(".tally.ok")).toBeVisible();
  await expect(page.locator(".counter").nth(1).getByRole("textbox")).toHaveValue("1");                   // the damaged one is kept
  await noHorizontalOverflow(page);
  await page.goto("./#/tech");
  await keep(page, `draft:${TECH}:DS4`, draftOf(9, { qty: { p6: 1, co2: 0, fs: 1, hc: 99 } }));
  await page.reload();
  await expect(page.locator("article").filter({ hasText: "DS4 ·" })).toContainText("مسودة من");
  await page.goto("./#/tech/inspect/DS4");
  await expect(page.getByTestId("old-draft")).toBeVisible();
  await noHorizontalOverflow(page);
  await page.getByTestId("draft-continue").click();
  const got = await answer(page, () => saved);
  await toReview(page);
  await page.getByRole("button", { name: "إرسال الفحص" }).click(); await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("inspection-result")).toContainText("INS-Q-1");
  expect((got[0].p6 as Row).dmg).toBe(1); expect(got[0].client_id).not.toBe("cccccccc-0000-4000-8000-000000000001");
  await page.goto("./#/tech");
  await keep(page, `draft:${TECH}:DS4`, draftOf(9));
  await page.goto("./#/tech/inspect/DS4");
  await page.getByTestId("draft-restart").click();
  await expect(page.locator(".counter").nth(1).getByRole("textbox")).toHaveValue("0");
  expect(await drafts(page)).toEqual([]);
});

test("a repeated answer without a list of issues does not break the result screen; opened issues are told in the past", async ({ page }) => {
  await login(page, "tech");
  let body: Row = { id: "x", code: "INS-R-1", overall: "warn", replayed: true };
  await answer(page, () => ({ status: 200, body }));
  const send = async () => { await page.goto("./#/tech/inspect/DS4"); await toReview(page); await page.getByRole("button", { name: "إرسال الفحص" }).click(); await page.getByTestId("confirm-yes").click(); };
  await send();
  await expect(page.getByTestId("inspection-result")).toContainText("INS-R-1");
  await expect(page.getByTestId("inspection-result")).not.toContainText("مفيش أعطال");
  body = { id: "x", code: "INS-R-2", overall: "warn", issues: [{ equipment: "p6", priority: "high" }], replayed: false };
  await page.goto("./#/tech"); await send();
  await expect(page.getByTestId("inspection-result")).toContainText("1 أعطال اتفتحت");
});

test("my stores: the late chip shows exactly the late ones; an empty filter says so", async ({ page }) => {
  await login(page, "tech");
  await expect(page.locator(".storelist article").first()).toBeVisible();
  const n = await page.getByTestId("chip-overdue").locator("b").innerText();
  await page.getByTestId("chip-overdue").click();
  await expect(page.locator(".storelist article")).toHaveCount(Number(n));
  await page.goto("./#/tech?f=ok");
  await expect(page.locator(".empty")).toContainText("مفيش فروع في الاختيار ده");
});

/** the issues table with real counts */
async function issues(page: Page, rows: Row[]) {
  await page.route(/rest\/v1\/issues\?/, (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const q = new URL(r.request().url()).searchParams; const st = q.get("status") ?? ""; const off = Number(q.get("offset") ?? 0); const lim = Number(q.get("limit") ?? 1000);
    const list = rows.filter((x) => (st.startsWith("in.") ? st.slice(4, -1).split(",").includes(String(x.status)) : st.startsWith("eq.") ? st.slice(3) === x.status : st.startsWith("not.") ? !["resolved", "closed"].includes(String(x.status)) : true)
      && (!q.get("priority") || q.get("priority") === `eq.${x.priority}`));
    return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "content-range", "content-range": `${off}-${off}/${list.length}` }, body: JSON.stringify(list.slice(off, off + lim)) });
  });
}
const issue = (i: number, status: string, extra: Row = {}): Row => ({ id: `i${i}`, issue_code: `ISS-${i}`, inspection_id: null, store_code: "DS5", equipment: "p6", description: "x", priority: "medium", status, assigned_to: null,
  created_at: "2026-12-10T10:00:00+00:00", resolved_at: null, resolution_notes: null, stores: { name: "Zayed", zone_id: "z" }, ...extra });

test("issue cards match the list they open and follow the filters; the last page never looks empty", async ({ page }) => {
  await login(page, "admin");
  const rows = [...Array.from({ length: 25 }, (_, i) => issue(i, "open")), issue(30, "resolved", { priority: "high" }), issue(31, "closed")];
  await issues(page, rows);
  await page.goto("./#/admin/issues?page=1");
  await expect(page.locator(".issue")).toHaveCount(25);
  await expect(page).not.toHaveURL(/page=/);
  const done = page.locator(".kpi").nth(3);
  await expect(done).toContainText("2");
  await done.click();
  await expect(page.locator(".issue")).toHaveCount(2);
  await openFilters(page); 
  await page.getByRole("combobox", { name: "الأولوية" }).selectOption("high");
  await expect(done.locator(".val")).toHaveText("1");
  await expect(page.locator(".issue")).toHaveCount(1);
  await noHorizontalOverflow(page);
});

test("issue numbers that did not load are a dash with a retry, not 0", async ({ page }) => {
  await login(page, "admin");
  await page.route(/rest\/v1\/issues\?/, (r) => (r.request().url().includes("limit=1&") || r.request().url().endsWith("limit=1") ? r.fulfill({ status: 500, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{\"message\":\"boom\"}" }) : r.fallback()));
  await page.goto("./#/admin/issues");
  await expect(page.locator(".banner.bad").getByRole("button")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".kpi .val").first()).toHaveText("—");
});

test("reopening starts with an empty note; an assigned issue cannot pretend to lose its person", async ({ page }) => {
  await login(page, "admin");
  await issues(page, [issue(1, "assigned", { assigned_to: TECH }), issue(2, "resolved", { resolution_notes: "اتغيرت البطارية" })]);
  await page.goto("./#/admin/issues?status=");
  await tap(page.getByRole("button", { name: "بدء الإصلاح" }));
  await expect(page.getByRole("dialog").locator("select")).toHaveValue(TECH);
  await expect(page.getByRole("dialog").locator("option", { hasText: "—" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await tap(page.getByRole("button", { name: "إعادة فتح" }));
  await expect(page.getByRole("dialog").locator("textarea")).toHaveValue("");
  await page.keyboard.press("Escape");
  await tap(page.locator(".issue").getByRole("button", { name: "قفل" }));
  await expect(page.getByRole("dialog").locator("textarea")).toHaveValue("اتغيرت البطارية");
});

const ITEM = { inspection_id: "a67455f3-548e-4e5b-b9f8-5280e9104a66", type_code: "emlight", kind: "count", qty: 3, good: 2, dmg: 1, miss: 0, ok: null, status: "issue", rmk: "لمبة" };
const items = (page: Page, f: () => Row[] | null) => page.route(/rest\/v1\/inspection_items/, (r) => { const l = f();
  return r.fulfill({ status: l ? 200 : 500, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(l ?? { message: "boom" }) }); });

test("inspections: the date filters are named, the CSV has the added equipment, the admin can repeat an inspection", async ({ page }) => {
  await login(page, "admin");
  await items(page, () => [ITEM]);
  await page.goto("./#/admin/inspections");
  await openFilters(page);
  await expect(page.getByLabel("من", { exact: true })).toBeVisible(); await expect(page.getByLabel("إلى", { exact: true })).toBeVisible();
  await noHorizontalOverflow(page);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "تصدير CSV" }).click()]);
  const [head, first] = fs.readFileSync(await file.path(), "utf8").split("\r\n");
  expect(head).toMatch(/override_reason,emlight_qty,emlight_good,emlight_dmg,emlight_miss,emlight_status,emlight_rmk$/);
  expect(first).toMatch(/,3,2,1,0,issue,لمبة$/);
  await page.locator("tr.click").first().click();
  await expect(page.getByRole("dialog")).toContainText("لمبة");
  await page.getByTestId("repeat-inspection").click();
  await expect(page).toHaveURL(/#\/tech\/inspect\/DS1$/);
  await toReview(page);
  await page.getByRole("button", { name: "إرسال الفحص" }).click();
  await expect(page.getByRole("alert")).toContainText("سبب تكرار الفحص");
  await page.locator("input.input").last().fill("طلب الإدارة");
  rpcCalls.length = 0;
  await page.getByRole("button", { name: "إرسال الفحص" }).click(); await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("inspection-result")).toBeVisible();
  expect(rpcCalls.find((c) => c.fn === "submit_inspection")!.body.p).toMatchObject({ override: true, override_reason: "طلب الإدارة" });
});

test("equipment state: totals cover every branch, and added equipment that failed to load is an error", async ({ page }) => {
  await login(page, "admin");
  let fail = true; await items(page, () => (fail ? null : [ITEM]));
  await page.goto("./#/admin/reports");
  await page.getByRole("tab").nth(1).click();
  const installed = page.locator(".eq-stats .hero-chip").first();
  const before = await installed.innerText();
  await page.locator(".segpills").nth(1).getByRole("button").nth(1).click();
  await expect(installed).toHaveText(before, { useInnerText: true });
  await page.getByRole("tab", { name: "كشافات الطوارئ" }).click();
  await expect(page.locator(".banner.bad")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".empty")).toHaveCount(0);
  await expect(installed).toContainText("—");
  fail = false; await page.locator(".banner.bad").getByRole("button").click();
  await expect(page.locator(".eqrow")).toHaveCount(1);
  await expect(installed).toContainText("3");
});

test("English: the new texts fit the phone", async ({ page }) => {
  await login(page, "tech"); await setLang(page, "en");
  await keep(page, `draft:${TECH}:DS4`, draftOf(9));
  await page.goto("./#/tech/inspect/DS4");
  await expect(page.getByTestId("old-draft")).toContainText("earlier week");
  await page.getByTestId("draft-continue").click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await noHorizontalOverflow(page);
});

test("issues: “all” stays chosen, also after another filter", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/issues");
  const status = page.getByTestId("issues-filter").getByRole("combobox", { name: "الحالة" }); await openFilters(page); await expect(status).toHaveValue("active");
  await status.selectOption(""); await expect(status).toHaveValue(""); await expect(page).toHaveURL(/status=(&|$)/);
  await page.getByTestId("issues-filter").getByRole("combobox", { name: "الأولوية" }).selectOption({ index: 1 });
  await expect(status).toHaveValue(""); await expect(page).toHaveURL(/status=(&|$)/);
});

test("somebody whose role changed can still see and clear an inspection that waits on this phone", async ({ page }) => {
  await login(page, "rf"); await expect(page.locator("main h1")).toBeVisible();
  const me = await page.evaluate(async () => { const k = Object.keys(localStorage).find((x) => x.includes("auth-token")); return k ? (JSON.parse(localStorage.getItem(k)!) as { user: { id: string } }).user.id : ""; });
  const staff = (JSON.parse(fs.readFileSync("tests/e2e/fixtures/staff.json", "utf8")) as { id: string; auth_user_id: string; role: string }[]).find((s) => s.auth_user_id === me) ?? { id: "c1000000-0000-4000-8000-000000000001" };
  await answer(page, () => ({ status: 400, body: { code: "P0001", message: "STORE_NOT_ASSIGNED" } }));
  await keep(page, "outbox:q9", { payload: { client_id: "q9", store_code: "DS4" }, owner: staff.id, queuedAt: Date.now() - 1000, attempts: 1, lastError: "STORE_NOT_ASSIGNED", storeName: "Nasr City" });
  await page.reload();
  await tap(page.getByTestId("outbox-open"));
  await page.getByTestId("queued-delete").click(); await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("outbox-bar")).toHaveCount(0); expect(await queue(page)).toEqual([]);
});
