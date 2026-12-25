import { expect, test, type Page } from "@playwright/test";
import { fireIssues, login, missingRpc, mockSupabase, myFireIssues, resetFireIssues, rpcCalls, setLang, tap, uploads, workDone } from "./mock";

/* Fire problems between inspections, and one issue for one defect (migration 44; tests/sql/99y checks the database side). */
const JPEG = { name: "p.jpg", mimeType: "image/jpeg", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64") };
const DB = /\/(rest|auth|storage|functions)\/v1\//;
test.beforeEach(() => { rpcCalls.length = uploads.length = 0; missingRpc.clear(); workDone.clear(); resetFireIssues(); });
test.afterEach(() => { delete myFireIssues.tech; });
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
const reports = () => rpcCalls.filter((c) => c.fn === "report_fire_issue").map((c) => c.body.p as Record<string, unknown>);

test("the branch manager reports a fire problem with a photo, then follows it", async ({ page }) => {
  await login(page, "bm"); await tap(page.getByTestId("home-fire"));
  await tap(page.getByTestId("fire-send")); await expect(page.locator(".banner.bad")).toBeVisible(); expect(reports()).toHaveLength(0);
  await page.getByTestId("fire-eq-hc").click(); await expect(page.getByTestId("fire-same")).toHaveCount(0);
  await page.getByTestId("fire-desc").fill("باب الكابينة مكسور"); await page.getByTestId("fire-photos-input").setInputFiles(JPEG);
  await expect(page.getByTestId("fire-photos").locator("img")).toHaveCount(1);
  await page.getByTestId("fire-urgent").check(); await noSideScroll(page);
  await tap(page.getByTestId("fire-send")); await expect(page).toHaveURL(/#\/fire\?store=DS5&issue=/);
  expect(uploads).toHaveLength(1); expect(uploads[0]).toMatch(/^DS5\/fire\/[0-9a-f-]{36}\.jpg$/);
  expect(reports()).toEqual([expect.objectContaining({ store_code: "DS5", equipment: "hc", description: "باب الكابينة مكسور", urgent: true, issue_id: null, photos: uploads })]);
  await expect(page.getByTestId("fire-FIR-261220-NEW001")).toContainText("باب الكابينة مكسور");
  await expect(page.getByTestId("fire-done")).toContainText("اتغيّرت السارينة"); await noSideScroll(page);
});

test("the same problem goes to its open issue; the person must choose", async ({ page }) => {
  await login(page, "bm"); await page.goto("./#/fire/new");
  await page.getByTestId("fire-eq-p6").click(); await expect(page.getByTestId("fire-same")).toContainText("محتاجة شحن");
  await page.getByTestId("fire-desc").fill("لسه فاضية"); await page.getByTestId("fire-photos-input").setInputFiles(JPEG);
  await tap(page.getByTestId("fire-send")); await expect(page.getByTestId("fire-same").locator(".banner.bad")).toBeVisible(); expect(reports()).toHaveLength(0);
  await page.getByTestId("fire-same").getByRole("radio").first().click(); await tap(page.getByTestId("fire-send"));
  await expect(page).toHaveURL(/issue=f1000001/); expect(reports()[0].issue_id).toBe("f1000001-0000-4000-8000-000000000000");
  await expect(page.getByTestId("fire-INS-261212-DS5-01").getByTestId("seen-again")).toBeVisible();
  expect(fireIssues.DS5.filter((i) => i.equipment === "p6")).toHaveLength(1);
});

test("a fire report written without internet survives closing the app and is sent once", async ({ page }) => {
  await login(page, "bm"); await page.goto("./#/fire/new");
  await page.getByTestId("fire-eq-hc").click(); await page.getByTestId("fire-desc").fill("الخرطوم مقطوع"); await page.getByTestId("fire-photos-input").setInputFiles(JPEG);
  await expect(page.getByTestId("fire-photos").locator("img")).toHaveCount(1); await page.waitForTimeout(600);
  await page.route(DB, (r) => r.abort("internetdisconnected"));
  await tap(page.getByTestId("fire-send")); await expect(page).toHaveURL(/#\/fire\?store=DS5$/, { timeout: 20_000 });
  await page.reload(); await expect(page.getByTestId("outbox-bar")).toContainText("1", { timeout: 20_000 }); await noSideScroll(page);
  await page.unroute(DB); await mockSupabase(page, "bm"); await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByTestId("outbox-bar")).toHaveCount(0, { timeout: 20_000 });
  expect(reports()).toHaveLength(1); expect(uploads).toHaveLength(1);
});

test("the technician reports from the list of stores; an inspection asks: the same issue or a new one", async ({ page }) => {
  fireIssues.DS4 = [{ ...fireIssues.DS5[0], store_code: "DS4", id: "f1000004-0000-4000-8000-000000000000", issue_code: "FIR-261201-DS4001" }];
  await login(page, "tech"); await expect(page.getByTestId("fire-report-DS4")).toBeVisible();
  await page.goto("./#/tech/inspect/DS4"); const row = page.locator(".counter");
  await row.nth(0).getByRole("button", { name: "−" }).click(); await row.nth(1).getByRole("button", { name: "+" }).click();
  const send = page.getByRole("button", { name: "إرسال الفحص" }); for (let i = 0; i < 12 && !(await send.isVisible()); i++) await tap(page.getByRole("button", { name: "التالي" }));
  const ask = page.getByTestId("rev-issue-p6"); await expect(ask).toContainText("FIR-261201-DS4001");
  await expect(ask.getByRole("radio", { name: "نفس الملاحظة" })).toHaveAttribute("aria-checked", "true"); await noSideScroll(page);
  await ask.getByRole("radio", { name: "ملاحظة جديدة" }).click();
  await tap(send); const yes = page.getByTestId("confirm-yes"); await yes.click();
  await expect(page.getByTestId("inspection-result")).toBeVisible();
  expect((rpcCalls.find((c) => c.fn === "submit_inspection")!.body.p as { new_issues: string[] }).new_issues).toEqual(["p6"]);
});

test("the repair of a fire issue takes photos, and a server without the update shows no form", async ({ page }) => {
  myFireIssues.tech = [{ ...fireIssues.DS5[0], status: "in_progress" }];
  await login(page, "tech"); await page.goto("./#/my-issues");
  await page.getByRole("button", { name: "تم الحل" }).or(page.locator(".issue .btn.wine")).first().click();
  await page.getByRole("dialog").locator("textarea").fill("اتشحنت"); await page.getByTestId("issue-photos-input").setInputFiles(JPEG);
  await expect(page.getByTestId("issue-photos").locator("img")).toHaveCount(1); await page.getByTestId("work-save").click();
  await expect(page.getByRole("dialog")).toHaveCount(0); expect(uploads[0]).toMatch(/^DS5\/fire\//);
  const body = (rpcCalls.find((c) => c.fn === "submit_work")!.body.p as { body: Record<string, unknown> }).body; expect(body.photos).toEqual(uploads);
  missingRpc.add("fire_branch"); await page.goto("./#/fire/new?store=DS5");
  await expect(page.locator(".banner.warn")).toContainText("44"); await expect(page.getByTestId("fire-send")).toHaveCount(0);
});

test("English: known words of the problem and its history are translated", async ({ page }) => {
  await login(page, "bm"); await setLang(page, "en"); await page.goto("./#/fire");
  const card = page.getByTestId("fire-INS-261212-DS5-01"); await expect(card).toContainText("1 damaged · of 5 in total");
  await card.locator("summary").click(); await expect(card).toContainText("Still there in inspection INS-261219-DS5: 1 damaged"); await noSideScroll(page);
});
