import { expect, test, type Page } from "@playwright/test";
import { login, permsOverride, setLang } from "./mock";

async function noHorizontalOverflow(page: Page) {
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(sw).toBeLessThanOrEqual(cw + 1);
}

const ROLES = ["admin", "mm", "rf", "ac", "bm"] as const;

for (const role of ROLES) {
  test(`${role}: unified equipment entry is present and opens the equipment page`, async ({ page }) => {
    await login(page, role);
    const menu = async () => {
      const all: string[] = [];
      all.push(...await page.locator(".rail .navi:visible, .bnav button:visible").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "").replace(/\d+$/, ""))));
      const more = page.getByTestId("bnav-more");
      if (await more.isVisible()) { await more.click(); all.push(...await page.locator(".modal .navi").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "").replace(/\d+$/, "")))); await page.keyboard.press("Escape"); }
      return all;
    };
    await expect.poll(() => menu()).toContain("المعدات");
    await page.goto("./#/equipment");
    await expect(page.locator("main h1")).toContainText("المعدات");
    await noHorizontalOverflow(page);
  });
}

test("permission denial: a role without equipment permissions cannot open /equipment", async ({ page }) => {
  permsOverride.rf = [];
  try {
    await login(page, "rf");
    await page.goto("./#/equipment");
    await expect(page).toHaveURL(/#\/m$/);
  } finally {
    delete permsOverride.rf;
  }
});

test("permission denial: electrical tech without permissions cannot open /equipment", async ({ page }) => {
  await login(page, "tech");
  await page.goto("./#/equipment");
  await expect(page).toHaveURL(/#\/tech$/);
});

test("equipment tools: links open their pages and back returns to equipment", async ({ page }) => {
  await login(page, "admin");
  await page.goto("./#/equipment");
  const tools = page.getByTestId("eq-tools");
  await expect(tools).toBeVisible();
  const links = tools.locator("a");
  const count = await links.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const href = await links.nth(i).getAttribute("href");
    await links.nth(i).click();
    await page.waitForLoadState("networkidle");
    await page.goBack();
    await expect(page).toHaveURL(/#\/equipment/);
    await expect(page.locator("main h1")).toContainText("المعدات");
  }
});

for (const dept of ["fire", "refrigeration", "ac", "electrical"] as const) {
  test(`department filter does not crash and keeps the page usable: ${dept}`, async ({ page }) => {
    await login(page, "admin");
    await page.goto(`./#/equipment?dept=${dept}`);
    await expect(page.locator("main h1")).toContainText("المعدات");
    await noHorizontalOverflow(page);
  });
}

test("equipment page: English, LTR and dark mode", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("fs-theme", "dark"); });
  await login(page, "admin");
  await setLang(page, "en");
  await page.goto("./#/equipment");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("main h1")).toContainText("Equipment");
  await noHorizontalOverflow(page);
});

test("equipment page: Arabic, RTL and light mode", async ({ page }) => {
  await login(page, "admin");
  await setLang(page, "ar");
  await page.goto("./#/equipment");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  await expect(page.locator("main h1")).toContainText("المعدات");
  await noHorizontalOverflow(page);
});
