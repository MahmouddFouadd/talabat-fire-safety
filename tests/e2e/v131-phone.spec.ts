/* Phone screens: filters behind one button, quantities as cards with the save button in view, forms whose buttons never scroll away. */
import { expect, test } from "@playwright/test";
import { login, openFilters, rpcCalls } from "./mock";
import { layoutProblems } from "./layout";

test.beforeEach(({ page }) => { test.skip((page.viewportSize()?.width ?? 0) > 900, "phone layout only"); rpcCalls.length = 0; });

test("filters: one button opens the list, shows how many are in use, and clears the page's own choices too", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/issues?status=closed&dept=fire");
  const bar = page.getByTestId("issues-filter"); const btn = page.getByTestId("issues-filter-open");
  await expect(btn).toHaveAttribute("aria-expanded", "false"); await expect(btn).toContainText("2");
  await expect(bar.getByTestId("issues-filter-zone")).toBeHidden();
  await openFilters(page);
  await expect(bar.getByTestId("issues-filter-zone")).toBeVisible();
  expect(await layoutProblems(page, { targets: true })).toEqual([]);
  await bar.getByTestId("issues-filter-zone").selectOption({ index: 1 });
  await expect(btn).toContainText("3");
  await page.getByTestId("issues-filter-clear").first().click();
  await expect(page).not.toHaveURL(/zone=|status=|dept=/);
  await expect(bar.getByRole("combobox", { name: "الحالة" })).toHaveValue("active");
});

test("quantities: every type of a branch is on the screen with its name; save stays in view above the menu", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/equipment");
  const ds5 = page.locator("tbody tr").filter({ has: page.locator('[aria-label^="DS5 "]') });
  await expect(ds5).toContainText("خزائن خراطيم الحريق");
  await ds5.locator("input").first().fill("9");
  const bar = page.getByTestId("eq-savebar"); await expect(bar).toBeInViewport({ ratio: 1 });
  const nav = (await page.locator(".bnav").boundingBox())!; const b = (await bar.boundingBox())!;
  expect(b.y + b.height).toBeLessThanOrEqual(nav.y);
  expect(await layoutProblems(page, { targets: true })).toEqual([]);
  await bar.getByRole("button", { name: /^حفظ/ }).click();
  await expect.poll(() => rpcCalls.filter((c) => c.fn === "save_store_quantities").length).toBe(1);
  await expect(bar).toHaveCount(0);
});

test("a long form keeps its save button in view", async ({ page }) => {
  await login(page, "admin"); await page.goto("./#/admin/staff");
  await page.locator(".top-actions button").first().click();
  const dlg = page.getByRole("dialog"); const save = dlg.locator(".actions button").last();
  await expect(save).toBeInViewport({ ratio: 1 });
  await dlg.locator("input,select").last().scrollIntoViewIfNeeded(); await expect(save).toBeInViewport({ ratio: 1 });
});
