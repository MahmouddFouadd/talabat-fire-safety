/* Global filters: every list keeps its choices in the URL, filters the real rows, counts and clears them,
   and keeps working on a phone, in English, in the dark look and for every role.
   Existing suites cover the individual screens; this file covers the remaining controls and the combinations. */
import { expect, test, type Page } from "@playwright/test";
import { login, openFilters, setLang } from "./mock";

const Z1 = "716574a7-a41d-48c0-8de4-a7515c5f4ccc";
const Z2 = "59bd0a55-1cfb-474e-beec-09c16192a227";
const go = async (page: Page, to: string) => { await page.goto(`./#${to}`); await page.locator("main h1").first().waitFor(); };
const width = (page: Page) => page.viewportSize()?.width ?? 0;
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("dashboard: the zone and the department section live in the URL, survive a reload and clear", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin");
  const zone = page.getByTestId("dash-zone");
  await zone.selectOption({ index: 1 });
  await expect(page).toHaveURL(new RegExp(`zone=${Z1}`));
  await page.getByTestId("section-ac").click();
  await expect(page).toHaveURL(/dept=ac/); await expect(page).toHaveURL(new RegExp(`zone=${Z1}`));
  await expect(page.getByTestId("section-ac")).toHaveAttribute("aria-pressed", "true");
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.getByTestId("dash-zone")).toHaveValue(Z1);
  await expect(page.getByTestId("section-ac")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("section-all").click();
  await expect(page).not.toHaveURL(/dept=/); await expect(page).toHaveURL(new RegExp(`zone=${Z1}`));
  await page.getByTestId("dash-zone").selectOption("");
  await expect(page).not.toHaveURL(/zone=/);
});

test("stores: search combines with the zone and flagged filters; clear resets the filters, not the search", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/stores");
  const rows = page.locator("main table tbody tr");
  await expect(rows.first()).toBeVisible();
  const all = await rows.count(); expect(all).toBeGreaterThan(1);
  await page.locator(".filters > input").fill("Lebanon");
  await expect(rows).toHaveCount(1); await expect(rows.first()).toContainText("DS5");
  await expect(page).toHaveURL(/[?&]q=Lebanon/);
  await openFilters(page);
  await page.locator(".filters select").first().selectOption({ index: 1 });       // zone 1, the zone of DS5
  await expect(page).toHaveURL(new RegExp(`zone=${Z1}`));
  await page.locator(".filters .check input[type=checkbox]").first().check();      // flagged only
  await expect(page).toHaveURL(/flagged=1/);
  await expect(page.getByTestId("stores-filter-open")).toContainText("2");       // zone + flagged (search is separate)
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.locator(".filters > input")).toHaveValue("Lebanon");
  await expect(page.getByTestId("stores-filter-open")).toContainText("2");
  await page.getByTestId("stores-filter-clear").click();
  await expect(page).not.toHaveURL(/zone=|flagged=/); await expect(page).toHaveURL(/[?&]q=Lebanon/);
  await expect(page.locator(".filters > input")).toHaveValue("Lebanon");
  await expect(rows).toHaveCount(1);
});

test("staff: role and status filters are counted, cleared and kept on reload", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/staff");
  const rows = page.locator("main table tbody tr");
  await expect(rows.first()).toBeVisible();
  const all = await rows.count();
  await openFilters(page);
  await page.getByTestId("staff-role-filter").selectOption("refrigeration_tech");
  await expect(page).toHaveURL(/role=refrigeration_tech/);
  await expect(rows).toHaveCount(2);
  await page.getByTestId("staff-status-filter").selectOption("active");
  await expect(page).toHaveURL(/status=active/);
  await expect(page.getByTestId("staff-filter-open")).toContainText("2");
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.getByTestId("staff-filter-open")).toContainText("2");
  await expect(rows).toHaveCount(2);
  await page.getByTestId("staff-filter-clear").click();
  await expect(page).not.toHaveURL(/role=|status=/);
  await expect(rows).toHaveCount(all);
});

test("audit log: entity, person and branch filters combine, are counted and cleared in one tap", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/audit");
  const rows = page.locator("main table tbody tr");
  await expect(rows.first()).toBeVisible();
  const all = await rows.count();
  await openFilters(page);
  await page.getByTestId("audit-store").selectOption("DS1");
  await expect(page).toHaveURL(/store=DS1/);
  await page.getByTestId("audit-actor").selectOption("131d2d1e-4afc-48f8-8142-fc8394bf8f0e");
  await expect(page).toHaveURL(/actor=/);
  await page.getByTestId("audit-entity").selectOption("issues");
  await expect(page).toHaveURL(/entity=issues/);
  await expect(page.getByTestId("audit-filter-open")).toContainText("3");
  await expect.poll(() => rows.count()).toBeLessThan(all);
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.getByTestId("audit-filter-open")).toContainText("3");
  await page.getByTestId("audit-filter-clear").click();
  await expect(page).not.toHaveURL(/store=|actor=|entity=/);
  await expect(rows).toHaveCount(all);
});

test("inspections: status and zone filter the rows together, are counted, kept on reload and cleared; an empty result is said", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/inspections");
  const rows = page.locator("main table tbody tr");
  await expect(rows.first()).toBeVisible();
  await openFilters(page);
  await page.getByTestId("ins-status").selectOption("warn");
  await expect(page).toHaveURL(/status=warn/);
  await page.getByTestId("ins-zone").selectOption("Zone 2");
  await expect(page).toHaveURL(/zone=Zone/);
  await expect(page.getByTestId("ins-filter-open")).toContainText("2");
  await expect(rows).toHaveCount(1); await expect(rows.first()).toContainText("DS1");
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.getByTestId("ins-filter-open")).toContainText("2");
  await expect(rows).toHaveCount(1);
  await openFilters(page);
  await page.getByTestId("ins-status").selectOption("ok");
  await expect(page.locator(".empty").first()).toBeVisible();
  await expect(page.getByTestId("ins-filter-clear").first()).toBeVisible();
  await page.getByTestId("ins-filter-clear").first().click();
  await expect(page).not.toHaveURL(/status=|zone=/);
  await expect(rows.first()).toBeVisible();
  await expect(page.getByTestId("ins-filter-open").locator(".fbox-n")).toHaveCount(0);
});

test("notifications: period and person live in the URL; the person chip clears only the person", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/notifications");
  const periods = page.locator(".segpills").first();
  await periods.getByRole("button", { name: /90/ }).click();
  await expect(page).toHaveURL(/[?&]days=90/);
  await page.locator("tr.click").first().click();
  await expect(page).toHaveURL(/recipient=/); await expect(page).toHaveURL(/days=90/);
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(periods.getByRole("button", { name: /90/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("notif-clear")).toBeVisible();
  await page.getByTestId("notif-clear").click();
  await expect(page).not.toHaveURL(/recipient=/); await expect(page).toHaveURL(/days=90/);
  await expect(page.getByTestId("notif-clear")).toHaveCount(0);
});

test("weekly achievement: the section filter is kept in the URL and clears back to all", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/weekly");
  await page.getByTestId("wsec-ac").click();
  await expect(page).toHaveURL(/disc=ac/);
  await expect(page.getByTestId("wsec-ac")).toHaveAttribute("aria-pressed", "true");
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.getByTestId("wsec-ac")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("wsec-all").click();
  await expect(page).not.toHaveURL(/disc=/);
  await expect(page.getByTestId("wsec-all")).toHaveAttribute("aria-pressed", "true");
});

test("reports: the equipment tab and the branches-with-issues switch live in the URL and respond to back", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/reports");
  const tabs = page.locator(".segpills.tabs [role=tab]");
  await tabs.nth(1).click();
  await expect(page).toHaveURL(/tab=co2/);
  await expect(tabs.nth(1)).toHaveAttribute("aria-pressed", "true");
  const view = page.locator(".segpills").last();
  await view.getByRole("button").nth(1).click();
  await expect(page).toHaveURL(/[?&]all=1/);
  await expect(view.getByRole("button").nth(1)).toHaveAttribute("aria-pressed", "true");
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.locator(".segpills.tabs [role=tab]").nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".segpills").last().getByRole("button").nth(1)).toHaveAttribute("aria-pressed", "true");
  await page.locator(".segpills.tabs [role=tab]").nth(0).click();
  await expect(page).not.toHaveURL(/tab=/); await expect(page).toHaveURL(/all=1/);
  await page.goBack();
  await expect(page).toHaveURL(/tab=co2/);
  await expect(page.locator(".segpills.tabs [role=tab]").nth(1)).toHaveAttribute("aria-pressed", "true");
});

test("equipment search: department, type and state filter the results, are counted and cleared together", async ({ page }) => {
  await login(page, "admin"); await go(page, "/equipment-search?dept=ac");
  await expect(page.getByTestId("es-row")).toHaveCount(2);
  await openFilters(page);
  await expect(page.getByTestId("es-open")).toContainText("1");
  await page.getByTestId("es-type").selectOption("AC");
  await expect(page).toHaveURL(/type=AC/);
  await page.locator("[data-testid=es-form] .chips button").nth(2).click();          // inactive
  await expect(page).toHaveURL(/active=inactive/);
  await expect(page.getByTestId("es-open")).toContainText("3");
  await expect(page.getByTestId("es-row")).toHaveCount(0);                    // no inactive AC unit in the mock
  await expect(page.locator(".empty").first()).toBeVisible();
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.getByTestId("es-open")).toContainText("3");
  await page.getByTestId("es-clear").click();
  await expect(page).not.toHaveURL(/dept=|type=|active=/);
  await expect(page.getByTestId("es-store")).toHaveValue("");
  await expect(page.getByTestId("es-row")).toHaveCount(0);
});

test("assets registry: the branch search lives in the URL with the department and the zone filters", async ({ page }) => {
  await login(page, "admin"); await go(page, `/admin/assets?dept=refrigeration&zone=${Z1}`);
  await expect(page.getByTestId("assets-filter-open")).toContainText("2");
  const search = page.locator('input[type=search][placeholder]').first();
  await search.fill("Lebanon");
  await expect(page).toHaveURL(/[?&]q=Lebanon/); await expect(page).toHaveURL(new RegExp(`zone=${Z1}`));
  await expect(page.locator("[data-testid=branch-list] .pick-row")).toHaveCount(1);
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(search).toHaveValue("Lebanon");
  await expect(page.locator("[data-testid=branch-list] .pick-row")).toHaveCount(1);
  await page.getByTestId("assets-filter-clear").click();
  await expect(page).not.toHaveURL(/dept=|zone=/); await expect(page).toHaveURL(/[?&]q=Lebanon/);
  await expect(page.getByTestId("assets-filter-open").locator(".fbox-n")).toHaveCount(0);
  await search.fill("");
  await expect(page).not.toHaveURL(/q=/);
  await expect(page.locator("[data-testid=branch-list] .pick-row").first()).toBeVisible();
});

test("audits: the search is kept in the URL with the status and department; an empty result says so", async ({ page }) => {
  await login(page, "admin"); await go(page, "/audits?status=approved&dept=refrigeration");
  const search = page.locator('main input[type="search"]').first();
  await search.fill("zzzz");
  await expect(page).toHaveURL(/[?&]q=zzzz/);
  await expect(page.locator(".empty").first()).toBeVisible();
  await expect(page.getByTestId("audits-filter-open")).toContainText("2");     // department + status
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.locator('main input[type="search"]').first()).toHaveValue("zzzz");
  await expect(page.locator(".empty").first()).toBeVisible();
  await page.locator('main input[type="search"]').first().fill("");
  await expect(page).not.toHaveURL(/q=zzzz/);
  await expect(page).toHaveURL(/status=approved/);
});

test("technician (fire): my stores status and history filters live in the URL and clear", async ({ page }) => {
  await login(page, "tech"); await go(page, "/tech?f=late");
  const pills = page.locator(".segpills").first();
  await expect(pills.getByRole("button").nth(2)).toHaveAttribute("aria-pressed", "true");   // late
  await pills.getByRole("button").nth(3).click();                                           // issues
  await expect(page).toHaveURL(/[?&]f=issues/);
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.locator(".segpills").first().getByRole("button").nth(3)).toHaveAttribute("aria-pressed", "true");
  await page.locator(".segpills").first().getByRole("button").nth(0).click();              // all
  await expect(page).not.toHaveURL(/f=/);
  await go(page, "/tech/history");
  await openFilters(page);
  await page.getByTestId("ins-status").selectOption("warn");
  await expect(page).toHaveURL(/status=warn/);
  await expect(page.getByTestId("ins-filter-open")).toContainText("1");
  await page.getByTestId("ins-filter-clear").first().click();
  await expect(page).not.toHaveURL(/status=/);
});

test("branch manager: the fault list clear button removes the page's own choices too", async ({ page }) => {
  await login(page, "bm"); await go(page, `/faults?status=all&repeat=1&zone=${Z1}`);
  const bar = page.getByTestId("faults-active");
  await expect(bar).toBeVisible();
  await expect(page.getByTestId("faults-filter")).toHaveCount(0);               // a branch manager sees the chips only
  await expect(page.getByTestId("clear-repeat")).toBeVisible();
  await bar.getByTestId("faults-active-clear").click();
  await expect(page).not.toHaveURL(/repeat=|zone=|status=/);
  await expect(bar).toHaveCount(0);
  await expect(page.locator(".segpills").first().getByRole("button", { name: /لسه مااتقفلتش|Active/ })).toHaveAttribute("aria-pressed", "true");
});

test("maintenance manager: audits and due filters work and clear; only own branch list is offered", async ({ page }) => {
  await login(page, "mm"); await go(page, `/audits?dept=refrigeration&zone=${Z1}`);
  const ab = page.getByTestId("audits-filter");
  await expect(ab.getByTestId("audits-filter-open")).toContainText("2");
  await expect(ab.getByTestId("audits-filter-dept-fire")).toHaveCount(0);
  await openFilters(page);
  await ab.getByTestId("audits-filter-dept-ac").click();
  await expect(page).toHaveURL(/dept=ac/); await expect(page).toHaveURL(new RegExp(`zone=${Z1}`));
  await openFilters(page);
  await ab.getByTestId("audits-filter-clear").click();
  await expect(page).not.toHaveURL(/dept=|zone=/);
  await go(page, "/due?status=overdue&dept=refrigeration");
  await expect(page.getByTestId("due-filter-open")).toContainText("2");
  await expect(page.locator("[data-testid=due-list] a")).not.toHaveCount(0);
  await page.getByTestId("due-filter-clear").click();
  await expect(page).not.toHaveURL(/status=|dept=/);
  await expect(page.locator("[data-testid=due-list] a")).not.toHaveCount(0);
});

test("refrigeration technician: branches are limited by scope and the status tab and clear always respond", async ({ page }) => {
  await login(page, "rf"); await go(page, "/faults?status=resolved");
  await openFilters(page);
  const bar = page.getByTestId("faults-filter");
  await expect(bar.getByTestId("faults-filter-dept-ac")).toHaveCount(0);        // the department is fixed for a technician
  const branches = bar.getByTestId("faults-filter-store");
  expect(await branches.locator("option").count()).toBeGreaterThan(1);
  const offered = await branches.locator("option").evaluateAll((els) => els.map((e) => e.getAttribute("value") ?? ""));
  expect(offered).toContain("DS5");                                             // the technician's own zone
  expect(offered).not.toContain("DS45");                                        // and never another zone
  await branches.selectOption("DS5");
  await expect(page).toHaveURL(/store=DS5/);
  await expect(bar.getByTestId("faults-filter-open")).toContainText("2");       // branch + resolved
  await page.locator(".segpills").first().getByRole("button", { name: /^لسه مااتقفلتش$|^Active$/ }).click();
  await expect(page).not.toHaveURL(/status=resolved/);
  await expect(page).toHaveURL(/store=DS5/);                                     // the status tab keeps the other filters
  await bar.getByTestId("faults-filter-clear").click();
  await expect(page).not.toHaveURL(/store=|status=/);
  await expect(page.locator("[data-testid=fault-list] a").first()).toBeVisible();
});

test("electrical custom role: the fault filters work within the role's scope", async ({ page }) => {
  await login(page, "el"); await go(page, "/faults");
  await openFilters(page);
  const bar = page.getByTestId("faults-filter");
  await bar.getByTestId("faults-filter-store").selectOption({ index: 1 });
  await expect(page).toHaveURL(/store=/);
  await expect(page.getByTestId("faults-filter-open")).toContainText("1");
  await page.locator(".segpills").first().getByRole("button", { name: /جاري الإصلاح|In progress/ }).click();
  await expect(page).toHaveURL(/status=in_progress/);
  await expect(page.getByTestId("faults-filter-open")).toContainText("2");
  await bar.getByTestId("faults-filter-clear").click();
  await expect(page).not.toHaveURL(/store=|status=/);
  await expect(page.locator("[data-testid=fault-list] a").first()).toBeVisible();
});

test("English, left-to-right, dark look: every filter screen opens, fits and clears", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("fs-theme", "dark"); });
  await login(page, "admin");
  await setLang(page, "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const screens = ["/admin", "/admin/stores", "/admin/equipment", "/admin/issues", "/admin/inspections", "/admin/reports", "/admin/staff",
    "/admin/audit", "/admin/assets", "/admin/weekly", "/admin/due", "/admin/performance", "/admin/notifications", "/admin/labels",
    "/equipment-search", "/faults", "/audits"];
  for (const to of screens) {
    await go(page, to);
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const hasFilter = await page.locator('.fbox-btn, .segpills, .filters, [role="search"], .filterbar, select, input[type="search"]').first().count();
    expect(hasFilter, `a filter control on ${to}`).toBeGreaterThan(0);
    expect(await overflow(page), `sideways overflow on ${to}`).toBeLessThanOrEqual(1);
  }
  // the phone button opens and closes the filter list; the clear button is in English
  await go(page, "/admin/issues?dept=fire&equipment=p6");
  const bar = page.getByTestId("issues-filter");
  await expect(bar.getByTestId("issues-filter-open")).toContainText("2");
  await page.getByTestId("issues-filter-open").click();
  await expect(page.getByTestId("issues-filter-open")).toHaveAttribute("aria-expanded", "true");
  if (width(page) <= 900) await expect(bar.getByTestId("issues-filter-zone")).toBeVisible();
  await page.getByTestId("issues-filter-open").click();
  await expect(page.getByTestId("issues-filter-open")).toHaveAttribute("aria-expanded", "false");
  const clear = page.getByTestId("issues-filter-clear");
  await expect(clear).toContainText("Clear filters");
  await clear.click();
  await expect(page).not.toHaveURL(/dept=|equipment=/);
  await expect(bar).not.toContainText("Clear filters");
});
