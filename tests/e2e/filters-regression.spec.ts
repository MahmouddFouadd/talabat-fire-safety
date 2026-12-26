/* Filter regressions: the count and "clear filters" cover the page's own choices, the register keeps its
   filters in the URL (and across its tabs), and a choice that belongs to another department never hides results. */
import { expect, test, type Page } from "@playwright/test";
import { login, openFilters } from "./mock";

const Z1 = "716574a7-a41d-48c0-8de4-a7515c5f4ccc";
const UNIT = "a0000005-0000-4000-8000-000000000000";
const go = async (page: Page, to: string) => { await page.goto(`./#${to}`); await page.locator("main h1").first().waitFor(); };
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) <= 900;

test("issues: an equipment filter is counted and cleared with the other filters", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/issues?equipment=FR&dept=fire");
  const bar = page.getByTestId("issues-filter");
  await expect(bar.getByTestId("issues-filter-open")).toContainText("2");       // department + equipment
  await expect(page.getByTestId("clear-equipment")).toBeVisible();
  await bar.getByTestId("issues-filter-clear").click();
  await expect(page).not.toHaveURL(/equipment=|dept=/);
  await expect(page.getByTestId("clear-equipment")).toHaveCount(0);
  await openFilters(page);
  await expect(bar.getByRole("combobox", { name: "الحالة" })).toHaveValue("active");
});

test("equipment: zone, missing data and search are counted together; zone and missing data live in the URL", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/equipment");
  await page.locator(".filters > input").fill("DS5");
  await openFilters(page);
  await page.locator(".filters select").first().selectOption({ index: 1 });
  await expect(page).toHaveURL(/zone=/);
  await page.locator(".filters input[type=checkbox]").first().check();
  await expect(page).toHaveURL(/missing=1/);
  await expect(page.getByTestId("eq-filter-open").locator(".fbox-n")).toHaveText("3");
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.locator(".filters select").first()).toHaveValue(Z1);       // zone 1 is the first zone of the mock
  await expect(page.locator(".filters input[type=checkbox]").first()).toBeChecked();
  if (phone(page)) {
    await openFilters(page);
    await page.locator(".fbox-clear").click();
    await expect(page).not.toHaveURL(/zone=|missing=/);
    await expect(page.locator(".filters > input")).toHaveValue("");
    await expect(page.locator(".filters input[type=checkbox]").first()).not.toBeChecked();
    await expect(page.locator("main table tbody tr").first()).toBeVisible();
  }
});

test("faults: the repeated-faults link from the dashboard is counted and cleared with the other filters", async ({ page }) => {
  await login(page, "admin"); await go(page, `/faults?repeat=1&category=refrigeration&zone=${Z1}`);
  const bar = page.getByTestId("faults-filter");
  await expect(bar.getByTestId("faults-filter-open")).toContainText("3");       // department + zone + repeated
  await expect(bar.getByTestId("clear-repeat")).toBeVisible();
  await expect(page.locator(".segpills").first().getByRole("button", { name: "لسه مااتقفلتش" })).toHaveAttribute("aria-pressed", "false");
  await bar.getByTestId("faults-filter-clear").click();
  await expect(page).not.toHaveURL(/repeat=|category=|zone=|status=/);
  await expect(bar.getByTestId("clear-repeat")).toHaveCount(0);
  await expect(page.locator(".segpills").first().getByRole("button", { name: "لسه مااتقفلتش" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("fault-list").locator("a")).not.toHaveCount(0);
});

test("audits and due: clear filters resets the status choice with the department and zone", async ({ page }) => {
  await login(page, "admin"); await go(page, "/audits?status=mine&dept=refrigeration");
  const ab = page.getByTestId("audits-filter");
  await expect(ab.getByTestId("audits-filter-open")).toContainText("2");
  await ab.getByTestId("audits-filter-clear").click();
  await expect(page).not.toHaveURL(/status=|dept=/);
  await expect(page.getByTestId("audit-status").getByRole("button", { name: /كل الحالات/ })).toHaveAttribute("aria-pressed", "true");

  await go(page, "/admin/due?dept=refrigeration&status=overdue");
  const db = page.getByTestId("due-filter");
  await expect(db.getByTestId("due-filter-open")).toContainText("2");
  await db.getByTestId("due-filter-clear").click();
  await expect(page).not.toHaveURL(/status=|dept=/);
  const duePills = page.locator(".segpills").filter({ hasText: "متأخرة" });
  await expect(duePills.getByRole("button", { name: "الكل", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("due-list").locator("a")).not.toHaveCount(0);
});

test("assets: switching tabs keeps the branch and department of the register", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/assets?store=DS5&dept=refrigeration");
  await page.getByRole("tab", { name: "فنيين المناطق" }).click();
  await expect(page).toHaveURL(/store=DS5/); await expect(page).toHaveURL(/dept=refrigeration/); await expect(page).toHaveURL(/tab=techs/);
  await page.getByRole("tab", { name: "سجل المعدات" }).click();
  await expect(page).toHaveURL(/#\/admin\/assets\?store=DS5&dept=refrigeration$/);
  await expect(page.getByTestId("reg-filter")).toBeVisible();
  await expect(page.getByTestId("reg-RE")).toBeVisible();
});

test("unit history: the timeline filter is kept in the address", async ({ page }) => {
  await login(page, "admin"); await go(page, `/asset/${UNIT}`);
  await page.getByTestId("tl-filter-recurring").click();
  await expect(page).toHaveURL(/[?&]f=recurring/);
  await page.reload(); await page.locator("main h1").first().waitFor();
  await expect(page.getByTestId("tl-filter-recurring")).toHaveAttribute("aria-pressed", "true");
  await go(page, `/asset/${UNIT}?f=all`);
  await expect(page.getByTestId("tl-filter-all")).toHaveAttribute("aria-pressed", "true");
});

test("performance: a team of another department is dropped, not left as a hidden empty filter", async ({ page }) => {
  await login(page, "admin"); await go(page, "/admin/performance");
  const team = page.getByTestId("perf-team");
  await team.selectOption({ index: 1 });
  await expect(page).toHaveURL(/team=/);
  await expect(page.getByTestId("perf-filter-open")).toContainText("1");
  await openFilters(page);
  await page.getByTestId("perf-filter-dept-ac").click();
  await expect(page).toHaveURL(/dept=ac/);
  await expect(page).not.toHaveURL(/team=/);
  await expect(team).toHaveValue("");
  await expect(page.locator(".empty")).toHaveCount(0);
  await expect(page.getByTestId("perf-ac")).toBeVisible();
});
