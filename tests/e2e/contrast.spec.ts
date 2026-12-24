import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { login, setLang } from "./mock";
import { ROUTES, ROLE_SCREENS } from "./routes";

/* Every screen, in the light and the dark look: all visible text can be read (4.5:1, large text 3:1).
   CONTRAST_REPORT=<dir>: writes the findings and a screenshot per screen, never fails. */
const report = process.env.CONTRAST_REPORT;
const lowContrast = (page: Page) => page.evaluate(() => {
  type C = [number, number, number, number];
  const parse = (s: string): C => {
    const n = (s.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
    if (s.startsWith("color(")) return [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1];
    return [n[0], n[1], n[2], n[3] ?? 1];
  };
  const over = (a: C, b: C): C => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1) as C;
  const lum = (c: C) => { const f = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const back = (el: Element): C | null => {
    const layers: C[] = [];
    for (let e: Element | null = el; e; e = e.parentElement) {
      const s = getComputedStyle(e); if (s.backgroundImage !== "none") return null;   // a picture or gradient: judged by eye
      const c = parse(s.backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] === 1) break;
    }
    return layers.reduceRight((under, c) => over(c, under), [255, 255, 255, 1] as C);
  };
  const out = new Set<string>();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const text = w.currentNode.textContent!.trim(); const el = w.currentNode.parentElement!;
    if (!text || !el.getClientRects().length || el.closest("[disabled],[aria-disabled=true],script,style,svg,option")) continue;
    const s = getComputedStyle(el); const r = el.getBoundingClientRect();
    if (s.visibility === "hidden" || r.width < 2 || r.height < 2) continue;
    let op = 1; for (let e: Element | null = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    const bg = back(el); if (!bg || op < 0.05) continue;
    const fg = parse(s.color); fg[3] *= op; const [a, b] = [lum(over(fg, bg)), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05); const px = parseFloat(s.fontSize);
    const need = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < need - 0.05) out.add(`${ratio.toFixed(2)} < ${need}: "${text.slice(0, 40)}" .${el.className || el.tagName}`);
  }
  return [...out];
});

for (const theme of ["light", "dark"] as const) for (const [who, route] of [...ROUTES, ...ROLE_SCREENS]) {
  test(`contrast: ${route} (${who}, ${theme})`, async ({ page }, info) => {
    test.skip(!["small-360", "desktop-1440"].includes(info.project.name) && !report, "one phone and one desktop");
    await page.addInitScript((t) => localStorage.setItem("fs-theme", t), theme);
    await login(page, who);
    if (process.env.CONTRAST_LANG === "en") await setLang(page, "en");
    await page.goto(`./#${route}`);
    await expect(page.locator("main h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle"); await page.waitForTimeout(400);
    const found = await lowContrast(page);
    if (report) {
      const name = `${info.project.name}-${process.env.CONTRAST_LANG ?? "ar"}-${theme}-${who}-${route.replace(/[^a-z0-9]+/gi, "_")}`;
      fs.mkdirSync(report, { recursive: true }); fs.writeFileSync(`${report}/${name}.json`, JSON.stringify(found, null, 1));
      await page.screenshot({ path: `${report}/${name}.png` }); return;
    }
    expect(found, `text that is hard to read on ${route} (${theme})`).toEqual([]);
  });
}
