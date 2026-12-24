import { expect, test, type Page, type Route } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { login, rpcCalls, setLang, tap, uploads, writes } from "./mock";

test.beforeEach(({}, info) => { test.skip(!["desktop-1440", "android-pixel7"].includes(info.project.name), "one phone and one desktop are enough"); });   // eslint-disable-line no-empty-pattern

type Row = Record<string, unknown>;
const fixture = (n: string) => JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures", `${n}.json`), "utf8")) as Row[];
const JPEG = { name: "p.jpg", mimeType: "image/jpeg", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64") };
const KARIM = "c1000000-0000-4000-8000-000000000001"; const RE1 = "a0000001-0000-4000-8000-000000000000";
const NEW = `./#/audits/new?asset=${RE1}&template=7a000001-0000-4000-8000-000000000000`;
const saves = () => rpcCalls.filter((c) => c.fn === "save_checklist_audit").map((c) => c.body.p as { client_id: string; submit: boolean; related_fault_id: string | null; answers: { value: string | null; photos: string[] }[] });

/** answers a table's reads with these rows (filters: eq / in on the columns used here), counting like the server */
async function serve(page: Page, table: string, rows: () => Row[]) {
  await page.route(new RegExp(`/rest/v1/${table}(\\?|$)`), async (route: Route) => {
    const req = route.request(); if (req.method() !== "GET" && req.method() !== "HEAD") return route.fallback();
    const sp = new URL(req.url()).searchParams;
    let l = rows();
    for (const [k, v] of sp) {
      if (v.startsWith("eq.")) l = l.filter((r) => String(r[k]) === v.slice(3));
      else if (v.startsWith("in.")) l = l.filter((r) => v.slice(4, -1).split(",").includes(String(r[k])));
    }
    const total = l.length; const from = Number(sp.get("offset") ?? 0); l = l.slice(from, from + Number(sp.get("limit") ?? 1000));
    const one = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "content-range", "content-range": `${from}-${from + l.length - 1}/${total}` },
      body: JSON.stringify(one ? l[0] : l) });
  });
}
const audit = (p: Row): Row => ({ ...fixture("checklist_audits")[0], ...p });

test("answers survive leaving the audit, and can be discarded", async ({ page }) => {
  await login(page, "rf");
  await page.goto(NEW);
  await page.getByTestId("audit-item-1").getByRole("textbox").first().fill("٢٥٫٥");
  await expect(page.getByTestId("audit-item-1").getByRole("textbox").first()).toHaveValue("25.5");            // Arabic digits are a number
  await page.getByTestId("audit-item-2").getByRole("radio", { name: "سليم" }).click();
  await page.getByTestId("audit-photo-4-input").setInputFiles(JPEG);
  await page.locator("main").getByRole("link", { name: /تاريخ/ }).first().click();                             // straight away, without saving
  await expect(page).toHaveURL(/#\/asset\//);
  await expect(page.getByTestId("audit-editor")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId("draft-restored")).toBeVisible();
  await expect(page.getByTestId("audit-item-1").getByRole("textbox").first()).toHaveValue("25.5");
  await expect(page.getByTestId("audit-item-2").getByRole("radio", { name: "سليم" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("audit-photo-4").locator("img")).toHaveCount(1);
  await page.reload();                                                                                          // the app was closed
  await expect(page.getByTestId("audit-photo-4").locator("img")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByTestId("draft-discard").click();
  await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("draft-restored")).toHaveCount(0);
  await expect(page.getByTestId("audit-item-1").getByRole("textbox").first()).toHaveValue("");
  await page.reload();
  await expect(page.getByTestId("audit-editor")).toBeVisible();
  await expect(page.getByTestId("draft-restored")).toHaveCount(0);
});

test("a failed send keeps the answers and the same id; once sent nothing is restored", async ({ page }) => {
  await login(page, "rf");
  await page.goto(NEW);
  await page.getByTestId("audit-item-2").getByRole("radio", { name: "سليم" }).click();
  rpcCalls.length = 0; let down = true; const ids: string[] = [];
  await page.route(/rpc\/save_checklist_audit/, (r) => { if (r.request().method() === "POST") ids.push(JSON.parse(r.request().postData()!).p.client_id); return down ? r.abort() : r.fallback(); });
  await page.getByTestId("audit-draft").click();
  await expect(page.locator(".toast.bad")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("draft-restored")).toBeVisible();
  down = false;
  await page.getByTestId("audit-draft").click();
  await expect(page).toHaveURL(/#\/audits\/ca000001/);
  expect(new Set(ids).size).toBe(1); expect(ids).toHaveLength(2);
  await page.goto(NEW);
  await expect(page.getByTestId("audit-editor")).toBeVisible();
  await expect(page.getByTestId("draft-restored")).toHaveCount(0);
});

test("a saved draft: photos are not sent twice, and a saved photo can be taken off", async ({ page }) => {
  let row = audit({ status: "draft", submitted_at: null, result: null, updated_at: "2026-12-20T08:00:00+00:00" });
  await login(page, "rf");
  await serve(page, "checklist_audits", () => [row]);
  await page.goto(`./#/audits/${String(row.id)}`);
  await page.getByTestId("audit-photo-1-input").setInputFiles(JPEG);
  rpcCalls.length = 0; uploads.length = 0;
  await page.route(/rpc\/save_checklist_audit/, async (r) => {
    if (r.request().method() === "POST") { const p = JSON.parse(r.request().postData()!).p; row = { ...row, answers: p.answers, updated_at: new Date().toISOString() }; }
    return r.fallback();
  });
  await page.getByTestId("audit-draft").click();
  await expect.poll(() => saves().length).toBe(1);
  await expect(page.getByTestId("audit-saved-x-1")).toBeVisible();                       // it is a saved photo now
  await expect(page.getByTestId("audit-draft")).toBeEnabled();
  await page.getByTestId("audit-saved-x-2").click();
  await page.getByTestId("confirm-yes").click();
  await expect(page.getByTestId("audit-saved-x-2")).toHaveCount(0);
  await page.getByTestId("audit-draft").click();
  await expect.poll(() => saves().length).toBe(2);
  expect(uploads).toHaveLength(1);
  expect(saves()[1].answers.map((a) => a.photos)).toEqual([[uploads[0]], [], [], saves()[0].answers[3].photos]);
});

test("the list: numbers from the server, pages, 'mine' shows what it counts, template name in the chosen language", async ({ page }, info) => {
  const many = Array.from({ length: 330 }, (_, i) => audit({ id: `ca1${String(i).padStart(5, "0")}-0000-4000-8000-000000000000`, audit_code: `AU-${i}`, status: i === 329 ? "submitted" : "approved" }));
  const mine = audit({ id: "ca200000-0000-4000-8000-000000000000", audit_code: "AU-RET", status: "returned", performed_by: KARIM });
  const other = audit({ id: "ca300000-0000-4000-8000-000000000000", audit_code: "AU-OTHER", status: "returned", performed_by: "c1000000-0000-4000-8000-000000000002" });
  await login(page, "rf");
  await serve(page, "checklist_audits", () => [mine, other, ...many]);
  await page.goto("./#/audits");
  const chips = page.getByTestId("audit-status");
  await expect(chips).toContainText(/كل الحالات \((332|٣٣٢)\)/);
  await expect(chips).toContainText(/معتمد \((329|٣٢٩)\)/);
  await expect(page.locator(".pager")).toBeVisible();
  await page.locator(".kpi", { hasText: "مسوداتي والراجعة لي" }).click();
  await expect(page.getByTestId("audit-list").locator(".rowitem")).toHaveCount(1);
  await expect(page.getByTestId("audit-list")).toContainText("AU-RET");
  await chips.getByRole("button", { name: /مستني المراجعة/ }).click();                   // the oldest of 332 is still reachable
  await expect(page.getByTestId("audit-list")).toContainText("AU-329");
  await expect(page.getByTestId("audit-list")).toContainText("فحص تبريد عام");
  await page.screenshot({ path: `test-results/shots/${info.project.name}-v130-audits.png`, fullPage: true });
  await setLang(page, "en");
  await expect(page.getByTestId("audit-list")).toContainText("General refrigeration audit");
});

test("the list: no match says so; a failed count is a dash with retry, never 0; no technician card for a branch manager", async ({ page }) => {
  await login(page, "bm");
  await page.goto("./#/audits");
  await expect(page.getByTestId("audit-status")).toBeVisible();
  await expect(page.getByText("مسوداتي والراجعة لي")).toHaveCount(0);
  await page.getByRole("searchbox").fill("zzzz");
  await expect(page.locator(".empty")).toHaveText("مفيش فحوصات بالفلتر أو البحث ده.");
  await page.route(/rest\/v1\/checklist_audits/, (r) => (r.request().method() === "HEAD" ? r.fulfill({ status: 500 }) : r.fallback()));
  await page.reload();
  await expect(page.getByRole("alert").getByRole("button", { name: "حاول تاني" })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".kpi .val").first()).toHaveText("—");
});

test("an audit started from a fault is linked to it", async ({ page }) => {
  await login(page, "rf");
  await page.goto("./#/faults/f0000001-0000-4000-8000-000000000000");
  await page.getByTestId("fault-audit").click();
  await expect(page.getByTestId("audit-for-fault")).toBeVisible();
  await page.getByTestId("pick-template").first().click();
  await page.getByTestId("audit-item-2").getByRole("radio", { name: "سليم" }).click();
  rpcCalls.length = 0;
  await page.getByTestId("audit-draft").click();
  await expect.poll(() => saves()[0]?.related_fault_id).toBe("f0000001-0000-4000-8000-000000000000");
});

test("template editor: a switched-off type stays, a missing field is shown, a choice has no 'photo on a problem'", async ({ page }) => {
  await login(page, "admin");
  await serve(page, "asset_types", () => fixture("asset_types").map((x) => (x.code === "WC" ? { ...x, active: false } : x)));
  await serve(page, "audit_templates", () => fixture("audit_templates").slice(0, 1).map((x) => ({ ...x, type_codes: ["WC"] })));
  await page.goto("./#/admin/audit-templates"); await page.reload();                       // the catalog was read at sign-in
  await page.getByTestId("template-list").getByRole("button", { name: "تعديل" }).click();
  await expect(page.getByTestId("tpl-types").getByRole("button", { pressed: true })).toContainText("موقوف");
  const photo = page.getByTestId("tpl-item-2").getByLabel("الصور");
  await expect(photo).toHaveValue("on_fail");
  await page.getByTestId("tpl-item-2").getByLabel("نوع الإجابة").selectOption("text");
  await expect(photo).toHaveValue("optional");
  await expect(photo.locator("option[value=on_fail]")).toHaveCount(0);
  await tap(page.getByTestId("add-item"));
  rpcCalls.length = 0;
  await page.getByTestId("save-template").click();
  await expect(page.locator(".toast.bad")).toContainText("فيه خانات ناقصة");
  await expect(page.getByTestId("tpl-item-5").locator(".err").first()).toBeInViewport();
  expect(rpcCalls.find((c) => c.fn === "save_audit_template")).toBeUndefined();
  await page.getByTestId("tpl-item-5").getByRole("button", { name: "حذف" }).click();
  await page.getByTestId("save-template").click();
  await expect.poll(() => rpcCalls.find((c) => c.fn === "save_audit_template")?.body.p).toMatchObject({ type_codes: ["WC"] });
  expect((rpcCalls.find((c) => c.fn === "save_audit_template")!.body.p as { items: { photo: string }[] }).items[1].photo).toBe("optional");
});

test("saving one settings card keeps what is not saved in another, and sends only what changed", async ({ page }) => {
  const stored = fixture("app_settings");
  await login(page, "admin");
  await serve(page, "app_settings", () => stored);
  await page.route(/rpc\/save_settings/, (r) => {
    for (const x of (JSON.parse(r.request().postData()!) as { p_changes: Row[] }).p_changes) stored.find((s) => s.key === x.key)!.value = x.to;
    return r.fallback();
  });
  await page.goto("./#/admin/maintenance-settings");
  await page.getByTestId("fc-admin").click();
  rpcCalls.length = 0;
  await page.getByTestId("set-notify_managers_on_fault").uncheck();
  await page.getByTestId("sec-notify-save").click();
  await expect(page.getByTestId("sec-notify-save")).toBeDisabled();                       // saved and read back
  expect(rpcCalls.find((c) => c.fn === "save_settings")!.body.p_changes).toEqual([{ key: "notify_managers_on_fault", from: true, to: false }]);
  await expect(page.getByTestId("fc-admin")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("sec-fault-close-save")).toBeEnabled();
});

test("departments: switching one off asks first; the name, icon and order can be changed", async ({ page }, info) => {
  await login(page, "admin");
  await page.goto("./#/admin/maintenance-settings");
  const sec = page.getByTestId("dept-electrical");
  writes.length = 0;
  await sec.getByRole("checkbox").click();
  await expect(page.getByRole("dialog")).toContainText("إيقاف قسم الكهرباء؟");
  await page.getByTestId("confirm-no").click();
  expect(writes).toHaveLength(0);
  await expect(sec.getByRole("checkbox")).toBeChecked();
  await sec.getByRole("checkbox").click();
  await page.getByTestId("confirm-yes").click();
  await expect.poll(() => writes[0]?.body).toEqual({ active: false });
  writes.length = 0;
  await page.getByTestId("dept-settings-electrical").click();
  await page.getByTestId("dept-edit-ar").fill("كهرباء الفروع");
  await page.getByTestId("dept-edit-sort").fill("15");
  await page.getByTestId("dept-edit-icon").getByRole("radio").nth(1).click();
  await page.screenshot({ path: `test-results/shots/${info.project.name}-v130-dept.png`, fullPage: true });
  await page.getByTestId("dept-basics-save").click();
  await expect.poll(() => writes[0]?.body).toEqual({ name_ar: "كهرباء الفروع", sort: 15, icon: "fridge" });
});

test("intervals: out of range says so; replacing a unit's own interval asks first", async ({ page }) => {
  await login(page, "admin");
  await serve(page, "asset_plan_overrides", () => [{ asset_id: RE1, interval_value: 3, interval_unit: "month", active: true, reason: null }]);
  await page.goto("./#/admin/maintenance-settings");
  await page.getByLabel("الفترة RE", { exact: true }).fill("900");
  await page.getByLabel("وحدة الفترة RE", { exact: true }).selectOption("day");
  await expect(page.getByTestId("plan-RE")).toContainText("القيمة برّه الحدود المسموحة.");
  const sec = page.getByTestId("sec-overrides");
  await sec.locator("select").nth(0).selectOption("DS5");
  await sec.locator("select").nth(1).selectOption(RE1);
  await expect(sec.getByTestId("override-current")).toContainText("3 شهر");
  await sec.getByRole("spinbutton").fill("2");
  writes.length = 0;
  await sec.getByRole("button", { name: "إضافة فترة خاصة" }).click();
  await expect(page.getByRole("dialog")).toContainText("3 شهر ← 2 شهر");
  expect(writes).toHaveLength(0);
  await page.getByTestId("confirm-yes").click();
  await expect.poll(() => writes[0]?.body).toMatchObject({ asset_id: RE1, interval_value: 2, interval_unit: "month" });
});

test("manager scope: the technician's own department, a branch with a rule is not offered again, the pressed button keeps focus", async ({ page }) => {
  const mm = "e1000000-0000-4000-8000-000000000001"; const rules: Row[] = [{ id: 1, staff_id: mm, kind: "store", value: "DS5", effect: "deny" }];
  await login(page, "admin");
  await serve(page, "manager_scopes", () => rules);
  await page.route(/rest\/v1\/manager_scopes/, (r) => { if (r.request().method() === "POST") rules.push({ id: rules.length + 1, ...JSON.parse(r.request().postData()!) }); return r.fallback(); });
  await serve(page, "zone_technicians", () => fixture("zone_technicians").map((z) => (z.staff_id === KARIM ? { ...z, discipline: "electrical" } : z)));
  await page.goto("./#/admin/maintenance-settings");
  await page.getByTestId("scope-manager").selectOption(mm);
  await expect(page.getByTestId("scope-techs").getByRole("radiogroup", { name: /Karim/ })).toHaveAttribute("aria-label", "Karim · الكهرباء");
  const add = page.getByTestId("scope-editor").getByLabel("إضافة فرع");
  await expect(add.locator("option[value=DS7]")).toHaveCount(1);
  await expect(add.locator("option[value=DS5]")).toHaveCount(0);
  const deny = page.getByTestId("scope-techs").getByRole("radiogroup", { name: /Walid/ }).getByRole("radio", { name: "منع" });
  await deny.focus(); await page.keyboard.press("Enter");
  await expect(deny).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".toast.ok")).toBeVisible();
  await expect(deny).toBeFocused();
});

test("switching a branch off explains switching off", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/admin/maintenance-settings");
  await page.getByTestId("reactivate-DS99").click();
  await expect(page.getByTestId("store-impact")).toContainText("التفعيل بيرجّع نفس الفرع");
  await page.keyboard.press("Escape");
  await page.goto("./#/admin/stores");
  await page.locator("tr td.mh button").first().dispatchEvent("click");                    // hidden on a phone, where the branch form has it
  await expect(page.getByTestId("store-impact")).toContainText("معداته وتاريخه بيفضلوا محفوظين");
  await expect(page.getByTestId("store-impact")).not.toContainText("التفعيل بيرجّع");
});

test("an audit changed after a lost answer is never shown as sent: the answers stay and can go as a new audit", async ({ page }) => {
  await login(page, "rf"); await page.goto(NEW);
  await page.getByTestId("audit-item-1").getByRole("textbox").first().fill("4");
  await page.getByTestId("audit-item-2").getByRole("radio", { name: "سليم" }).click();
  for (const n of [3, 4]) await page.getByTestId(`audit-item-${n}`).getByRole("radio", { name: "سليم" }).click();
  await page.getByTestId("audit-photo-4-input").setInputFiles(JPEG);
  const ids: string[] = [];
  await page.route(/rpc\/save_checklist_audit/, (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    ids.push((JSON.parse(r.request().postData()!) as { p: { client_id: string } }).p.client_id);
    if (ids.length === 1) return r.abort();
    return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ id: "ca000001-0000-4000-8000-000000000000", code: "AU-1", status: "submitted", replayed: ids.filter((x) => x === ids.at(-1)).length > 1 }) });
  });
  await page.getByTestId("audit-submit").click(); await expect(page.locator(".toast.bad")).toBeVisible();
  await page.reload(); await expect(page.getByTestId("draft-restored")).toBeVisible();          // days later
  await page.getByTestId("audit-item-1").getByRole("textbox").first().fill("9");
  await page.getByTestId("audit-submit").click();
  await expect(page.getByTestId("first-version-kept")).toBeVisible();
  await expect(page.getByTestId("audit-item-1").getByRole("textbox").first()).toHaveValue("9");
  await page.getByTestId("audit-submit").click(); await expect(page).toHaveURL(/#\/audits\/ca000001/);
  expect(ids).toHaveLength(3); expect(ids[1]).toBe(ids[0]); expect(ids[2]).not.toBe(ids[0]);
});
