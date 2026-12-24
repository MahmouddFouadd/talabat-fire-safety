import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { login, setLang } from "./mock";
import { layoutProblems, type LayoutProblem } from "./layout";
import { ROUTES, ROLE_SCREENS } from "./routes";

/* Layout gate: every screen of every role, in Arabic and in English, on every device size of the run.
   Fails on text or controls that are cut off, words split in the middle, run past the screen edge or sit on top of each other —
   what a person sees, not only whether the page scrolls sideways.
   LAYOUT_REPORT=<dir>: report mode for audits (writes the findings and a screenshot per screen, never fails). */
const report = process.env.LAYOUT_REPORT;
const LAYOUT_PROJECTS = ["small-320", "small-360", "tablet-768", "wide-980", "desktop-1440"];
const screens = [...ROUTES, ...ROLE_SCREENS];
for (const lang of ["ar", "en"] as const) {
  for (const [who, route] of screens) {
    test(`layout: ${route} (${who}, ${lang})`, async ({ page }, info) => {
      // one phone, the large-text phone, a tablet and a desktop are enough to catch layout breaks; the other projects run the functional suite
      test.skip(!LAYOUT_PROJECTS.includes(info.project.name), "layout gate runs on its own device set");
      await login(page, who);
      if (lang === "en") await setLang(page, "en");
      const path = route.split("?")[0];
      if (new URL(page.url()).hash.split("?")[0] !== `#${path}` || route.includes("?")) await page.goto(`./#${route}`);
      await expect(page.locator("main h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(250);
      const mobile = (info.project.use.viewport?.width ?? 1440) < 900;
      const found: LayoutProblem[] = await layoutProblems(page, { targets: mobile });
      // a small desktop window: the tables fit their card, the last column is not pushed out of it
      if (info.project.name === "wide-980") {
        const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".tw")].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => `${x.querySelector("th")?.textContent} ${x.scrollWidth} > ${x.clientWidth}`));
        if (process.env.TABLES) fs.appendFileSync(process.env.TABLES, cut.map((c) => `${lang} ${who} ${route}: ${c}\n`).join("")); else expect(cut, `tables wider than their card on ${route}`).toEqual([]);
      }
      const blocking = found.filter((p) => p.kind !== "small-target");
      if (report) {
        const name = `${info.project.name}-${lang}-${who}-${route.replace(/[^a-z0-9]+/gi, "_")}`;
        fs.mkdirSync(report, { recursive: true });
        fs.writeFileSync(`${report}/${name}.json`, JSON.stringify(found, null, 1));
        await page.screenshot({ path: `${report}/${name}.png`, fullPage: true });
        return;
      }
      expect(blocking, `layout problems on ${route}`).toEqual([]);
    });
  }
}
