import { expect, test, type Page } from "@playwright/test";
import { login, missingRpc, mockSupabase, myFireIssues, rpcCalls, rpcRefuse, setLang, tap, uploads, workDone } from "./mock";

/* Work without internet: nothing is lost when the app is closed, and it is sent once when the connection is back. */
const FAULT = "./#/faults/f0000001-0000-4000-8000-000000000000", UNIT = "a0000005-0000-4000-8000-000000000000";
/** Safari can refuse to keep a file in IndexedDB: so does every browser here, on every write */
const NO_FILES = () => {
  const has = (v: unknown): boolean => v instanceof Blob || (!!v && typeof v === "object" && !(v instanceof ArrayBuffer) && Object.values(v).some(has));
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (v: unknown, k?: IDBValidKey) { if (has(v)) throw new DOMException("Error preparing Blob/File data to be stored in object store", "UnknownError"); return put.call(this, v, k); };
};
test.beforeEach(async ({ page }) => { await page.addInitScript(NO_FILES); });
const JPEG = { name: "p.jpg", mimeType: "image/jpeg", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64") };
const DB = /\/(rest|auth|storage|functions)\/v1\//;
test.beforeEach(() => { rpcCalls.length = uploads.length = 0; missingRpc.clear(); workDone.clear(); });
const sent = (kind: string) => rpcCalls.filter((c) => c.fn === "submit_work" && (c.body.p as { kind: string }).kind === kind);
/** no internet for the server, while the page itself can still be opened again (the tests run without the service worker) */
async function serverGone(page: Page) { await page.route(DB, (r) => r.abort("internetdisconnected")); }
async function serverBack(page: Page, who: Parameters<typeof login>[1]) { await page.unroute(DB); await mockSupabase(page, who); await page.evaluate(() => window.dispatchEvent(new Event("online"))); }
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
const drafted = (page: Page) => expect.poll(() => page.evaluate(() => new Promise<number>((ok) => {
  const o = indexedDB.open("keyval-store"); o.onsuccess = () => { const q = o.result.transaction("keyval").objectStore("keyval").getAllKeys(); q.onsuccess = () => { ok(q.result.filter((k) => String(k).startsWith("workdraft:")).length); o.result.close(); }; };
}))).toBe(1);
const openRepair = (page: Page) => page.getByTestId("fault-actions").getByRole("button", { name: /تسجيل إصلاح/ }).click();

test("a repair half written: closing the app keeps the text and both kinds of photos", async ({ page }) => {
  await login(page, "rf"); await page.goto(FAULT); await openRepair(page);
  await page.getByTestId("repair-notes").fill("غيّرت المروحة");
  await page.getByTestId("repair-before-photos-input").setInputFiles(JPEG); await page.getByTestId("repair-photos-input").setInputFiles([JPEG, { ...JPEG, name: "2.jpg" }]);
  await expect(page.getByTestId("repair-photos").locator("img")).toHaveCount(2); await drafted(page); await page.waitForTimeout(600);
  await page.reload(); await openRepair(page);
  await expect(page.getByTestId("draft-restored")).toBeVisible(); await expect(page.getByTestId("repair-notes")).toHaveValue("غيّرت المروحة");
  await expect(page.getByTestId("repair-before-photos").locator("img")).toHaveCount(1); await expect(page.getByTestId("repair-photos").locator("img")).toHaveCount(2);
  await noSideScroll(page);
  await page.getByTestId("draft-discard").click(); await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("repair-notes")).toHaveValue(""); await page.reload(); await openRepair(page);
  await expect(page.getByTestId("repair-notes")).toBeEnabled(); await expect(page.getByTestId("draft-restored")).toHaveCount(0);
});

test("a weekly check and a fault report come back after the app was closed", async ({ page }) => {
  await login(page, "rf"); await page.goto(`./#/service/${UNIT}?mode=weekly`);
  await page.getByRole("button", { name: "سليم", exact: true }).click(); await page.getByTestId("audit-form").locator("input.input").first().fill("4");
  await drafted(page); await page.waitForTimeout(600); await page.reload();
  await expect(page.getByTestId("draft-restored")).toBeVisible(); await expect(page.getByTestId("audit-form").locator("input.input").first()).toHaveValue("4");
  await expect(page.getByRole("button", { name: "سليم", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("a report saved without internet survives closing the app and is sent once, with its photo", async ({ page }) => {
  await login(page, "bm"); await page.goto("./#/faults/new");
  await page.getByTestId("fault-type").getByRole("button", { name: /تلاجة تبريد/ }).click(); await page.getByTestId("fault-number").getByRole("button", { name: "RE-2" }).click();
  await page.getByTestId("fault-desc").fill("مش بتبرد"); await page.getByTestId("fault-photos-input").setInputFiles(JPEG);
  await expect(page.getByTestId("fault-photos").locator("img")).toHaveCount(1);
  await serverGone(page);
  await tap(page.getByTestId("fault-send")); await expect(page).toHaveURL(/#\/faults$/, { timeout: 20_000 });
  await expect(page.getByTestId("outbox-bar")).toContainText("1"); await noSideScroll(page);
  await page.reload();                                                              // closed and opened, still without internet
  await expect(page.getByTestId("outbox-bar")).toBeVisible({ timeout: 20_000 }); await expect(page.getByTestId("old-data")).toBeVisible();
  await page.getByTestId("outbox-open").click(); await expect(page.getByTestId("waiting-fault")).toContainText("RE-2"); await noSideScroll(page);
  await page.keyboard.press("Escape");
  await serverBack(page, "bm");
  await expect(page.getByTestId("outbox-bar")).toHaveCount(0, { timeout: 40_000 }); await expect(page.getByTestId("old-data")).toHaveCount(0);
  expect(sent("fault")).toHaveLength(1); expect(uploads).toHaveLength(1);
  const p = sent("fault")[0].body.p as { offline_seconds: number; body: Record<string, unknown> };
  expect(p.body).toMatchObject({ description: "مش بتبرد", photos: uploads }); expect(p.offline_seconds).toBeGreaterThan(0);
});

test("the server saved it but the answer was lost: sent again under the same id, done once", async ({ page }) => {
  await login(page, "rf"); await page.goto(FAULT); await openRepair(page);
  await page.getByTestId("repair-notes").fill("مروحة"); await page.getByTestId("repair-photos-input").setInputFiles(JPEG);
  await expect(page.getByTestId("repair-photos").locator("img")).toHaveCount(1);
  const ids: string[] = [];
  await page.route(/rpc\/submit_work/, async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    ids.push(JSON.parse(r.request().postData()!).p.client_id);
    if (ids.length > 1) return r.fallback();
    workDone.set(ids[0], { id: "m0000009-0000-4000-8000-000000000000" }); return r.abort();
  });
  await page.getByTestId("repair-save").click(); await expect(page.getByTestId("repair-notes")).toHaveCount(0);
  await expect(page.getByTestId("waiting-here")).toBeVisible();
  await page.getByTestId("outbox-open").click(); await expect(page.getByTestId("waiting-open")).toHaveCount(0);     // it may be saved already: not editable
  await page.getByTestId("sync-now").click(); await expect(page.getByTestId("outbox-bar")).toHaveCount(0);
  expect(ids).toHaveLength(2); expect(ids[1]).toBe(ids[0]); expect(uploads).toHaveLength(1); expect(rpcCalls.some((c) => c.fn === "add_repair")).toBe(false);
});

test("refused later: the reason is shown, it opens again with everything, and is sent after the correction", async ({ page }) => {
  await login(page, "rf"); await page.goto(FAULT); await openRepair(page);
  await page.getByTestId("repair-notes").fill("مروحة"); await page.getByTestId("repair-photos-input").setInputFiles(JPEG);
  await expect(page.getByTestId("repair-photos").locator("img")).toHaveCount(1);
  await serverGone(page); await page.getByTestId("repair-save").click(); await expect(page.getByTestId("repair-notes")).toHaveCount(0, { timeout: 20_000 }); await expect(page.getByTestId("outbox-bar")).toBeVisible();
  rpcRefuse.add_repair = "FAULT_CLOSED";
  try {
    await serverBack(page, "rf"); await expect(page.getByTestId("outbox-bar")).toContainText("رفضه", { timeout: 40_000 });
    await page.getByTestId("outbox-open").click(); await expect(page.getByTestId("waiting-delete")).toBeVisible(); await page.getByTestId("waiting-open").click();
  } finally { delete rpcRefuse.add_repair; }
  await expect(page.getByTestId("repair-notes")).toHaveValue("مروحة"); await expect(page.getByTestId("repair-photos").locator("img")).toHaveCount(1);
  await expect(page.getByTestId("outbox-bar")).toHaveCount(0);
  await page.getByTestId("repair-notes").fill("مروحة وغاز"); await page.getByTestId("repair-save").click(); await expect(page.getByTestId("repair-notes")).toHaveCount(0);
  expect((sent("repair").at(-1)!.body.p as { body: { notes: string } }).body.notes).toBe("مروحة وغاز");
});

test("refused while the form is open: it stays open with its content", async ({ page }) => {
  await login(page, "rf"); await page.goto(FAULT); await openRepair(page);
  rpcRefuse.add_repair = "FAULT_CLOSED";
  try {
    await page.getByTestId("repair-notes").fill("مروحة"); await page.getByTestId("repair-save").click();
    await expect(page.locator(".toast.bad")).toBeVisible(); await expect(page.getByTestId("repair-notes")).toHaveValue("مروحة"); await expect(page.getByTestId("outbox-bar")).toHaveCount(0);
  } finally { delete rpcRefuse.add_repair; }
  await page.getByTestId("repair-save").click(); await expect(page.getByTestId("repair-notes")).toHaveCount(0);
});

test("a finished checklist waits, is not offered as an empty form, and goes with its answers", async ({ page }) => {
  await login(page, "rf"); await page.goto(`./#/audits/new?asset=a0000001-0000-4000-8000-000000000000`);
  await page.getByTestId("pick-template").first().click();
  await page.getByTestId("audit-item-1").getByRole("textbox").first().fill("4");
  for (const n of [2, 3, 4]) await page.getByTestId(`audit-item-${n}`).getByRole("radio", { name: "سليم" }).click();
  await page.getByTestId("audit-photo-4-input").setInputFiles(JPEG); await expect(page.getByTestId("audit-photo-4").locator("img")).toHaveCount(1);
  const url = page.url(); await serverGone(page);
  await page.getByTestId("audit-submit").click(); await expect(page).toHaveURL(/#\/audits$/, { timeout: 20_000 });
  await page.goto(url); await expect(page.getByTestId("waiting-here")).toBeVisible(); await expect(page.getByTestId("draft-restored")).toHaveCount(0);
  await serverBack(page, "rf"); await expect(page.getByTestId("outbox-bar")).toHaveCount(0, { timeout: 40_000 });
  expect(sent("checklist")).toHaveLength(1); expect(uploads).toHaveLength(1);
  const b = (sent("checklist")[0].body.p as { body: { answers: { photos: string[] }[] } }).body; expect(b.answers.flatMap((a) => a.photos)).toEqual(uploads);
});

test("somebody else signing in never sends or sees the waiting work; its owner still has it", async ({ page }) => {
  await login(page, "rf"); await page.goto(FAULT); await openRepair(page); await page.getByTestId("repair-notes").fill("مروحة");
  await page.route(/rpc\/submit_work/, (r) => r.abort());
  await page.getByTestId("repair-save").click(); await expect(page.getByTestId("repair-notes")).toHaveCount(0); await expect(page.getByTestId("outbox-bar")).toBeVisible();   // closed = the first try is over
  // the sign-in screen is showing before the next step: Safari can still be finishing the reload when a new page.goto starts
  const out = async () => { await page.evaluate(() => localStorage.removeItem("fs-auth")); await page.reload(); await expect(page.locator(".lbtn")).toBeVisible(); };
  await out(); await page.unroute(/rpc\/submit_work/); await login(page, "bm");
  await page.waitForTimeout(1000); await expect(page.getByTestId("outbox-bar")).toHaveCount(0); expect(sent("repair")).toHaveLength(0);
  await out(); await login(page, "rf"); await expect.poll(() => sent("repair").length).toBe(1);
});

test("a database that does not have migration 43 yet still gets the work", async ({ page }) => {
  await login(page, "rf"); missingRpc.add("submit_work"); await page.goto(FAULT); await openRepair(page);
  await page.getByTestId("repair-notes").fill("مروحة"); await page.getByTestId("repair-save").click(); await expect(page.getByTestId("repair-notes")).toHaveCount(0);
  await expect(page.getByTestId("outbox-bar")).toHaveCount(0); expect(rpcCalls.filter((c) => c.fn === "add_repair")).toHaveLength(1);
});

for (const [lang, theme] of [["ar", "light"], ["en", "dark"]] as const) test(`opened without internet: the person's own lists, a clear line, nothing cut (${lang}, ${theme})`, async ({ page }) => {
  await login(page, "rf"); if (lang === "en") await setLang(page, "en");
  await page.evaluate((x) => localStorage.setItem("fs-theme", x), theme);
  await page.goto("./#/faults"); await expect(page.locator("main a[href*='/faults/f']").first()).toBeVisible(); await page.goto(FAULT); await expect(page.getByTestId("fault-card")).toBeVisible();
  await page.waitForTimeout(1500);
  await serverGone(page); await page.reload();
  await expect(page.getByTestId("fault-card")).toBeVisible({ timeout: 20_000 }); await expect(page.getByTestId("old-data")).toBeVisible({ timeout: 20_000 }); await noSideScroll(page);
  await page.goto("./#/faults"); await expect(page.locator("main a[href*='/faults/f']").first()).toBeVisible({ timeout: 20_000 }); await noSideScroll(page);
});

test("the kept lists are gone after signing out", async ({ page }) => {
  await login(page, "rf"); await page.goto("./#/faults"); await page.waitForTimeout(1500);
  const kept = () => page.evaluate(() => new Promise<number>((ok) => { const o = indexedDB.open("keyval-store"); o.onsuccess = () => { const q = o.result.transaction("keyval").objectStore("keyval").getAllKeys(); q.onsuccess = () => { ok(q.result.filter((k) => /^off/.test(String(k))).length); o.result.close(); }; }; }));
  expect(await kept()).toBeGreaterThan(3);
  await page.getByTestId("account").click(); await page.getByTestId("sign-out").click(); await expect(page.locator(".lbtn")).toBeVisible();
  await expect.poll(kept).toBe(0);
});

test("work on a fire issue without internet is sent later, in the order it was done", async ({ page }) => {
  myFireIssues.tech = [{ id: "i0000007-0000-4000-8000-000000000000", issue_code: "ISS-0007", store_code: "DS1", store_name: "Maadi", equipment: "al", description: "x", priority: "high", status: "assigned",
    created_at: "2026-12-18T09:00:00+00:00", resolved_at: null, resolution_notes: null, events: [] }];
  try {
    await login(page, "tech"); await page.goto("./#/my-issues"); const row = page.getByTestId("my-issue-ISS-0007"); await expect(row).toBeVisible();
    await serverGone(page);
    await tap(row.getByRole("button", { name: "بدء الإصلاح" })); await page.getByTestId("work-save").click(); await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });
    await tap(row.locator(".btn.wine")); await page.getByRole("dialog").getByRole("textbox").fill("اتغيرت السرينة"); await page.getByTestId("work-save").click(); await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });
    await expect(row.getByTestId("waiting-here")).toBeVisible();
    await serverBack(page, "tech"); await expect(row.getByTestId("waiting-here")).toHaveCount(0, { timeout: 40_000 });
    expect(rpcCalls.filter((c) => c.fn === "work_on_issue").map((c) => c.body.p_status)).toEqual(["in_progress", "resolved"]);
  } finally { delete myFireIssues.tech; }
});

test("opened without internet and with an old session: works at once, and goes on by itself when the internet is back", async ({ page }) => {
  await login(page, "rf"); await page.goto(FAULT); await expect(page.getByTestId("fault-card")).toBeVisible(); await page.waitForTimeout(1500);
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("fs-auth")!); s.expires_at = Math.floor(Date.now() / 1000) - 60; localStorage.setItem("fs-auth", JSON.stringify(s)); });
  await serverGone(page); await page.reload(); await expect(page.getByTestId("fault-card")).toBeVisible({ timeout: 15_000 }); await expect(page.getByTestId("old-data")).toBeVisible();
  await openRepair(page); await page.getByTestId("repair-notes").fill("مروحة"); await page.getByTestId("repair-save").click(); await expect(page.getByTestId("repair-notes")).toHaveCount(0, { timeout: 20_000 });
  test.setTimeout(110_000);                                                                     // supabase-js repeats a failed renewal for up to 30 s
  await serverBack(page, "rf"); await expect(page.getByTestId("old-data")).toHaveCount(0, { timeout: 70_000 }); await expect(page.getByTestId("outbox-bar")).toHaveCount(0, { timeout: 40_000 });
  expect(sent("repair")).toHaveLength(1); await expect(page.getByTestId("fault-card")).toBeVisible();
});
