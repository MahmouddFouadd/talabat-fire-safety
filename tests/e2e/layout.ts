import type { Page } from "@playwright/test";

/** Layout problems a person would see, found in the rendered page:
    - offscreen: text or a control that reaches past the screen edge (the body hides sideways scrolling, so the page
      itself never scrolls — the content is simply cut off);
    - clipped: text or a control cut by a parent that hides its overflow;
    - overlap: two pieces of text / controls drawn on top of each other;
    - broken-word: a normal word split in the middle over two lines (a column squeezed too far);
    - small-target (phones only): a control under 32 px in either direction;
    - side-scroll (phones only): a box with more content than it shows, reached only by dragging it sideways: people do not
      see that anything is there. Filters wrap, tables become cards;
    - cut-text (phones only): a name or label shortened with "…";
    - hidden-cell (phones only): a table column that is left out on a phone.
    On a computer a table may scroll sideways, so there content inside such a parent is not "offscreen". */
export interface LayoutProblem { kind: "offscreen" | "clipped" | "overlap" | "broken-word" | "small-target" | "side-scroll" | "cut-text" | "hidden-cell"; el: string; other?: string }

export async function layoutProblems(page: Page, opts: { targets?: boolean } = {}): Promise<LayoutProblem[]> {
  return page.evaluate(({ targets }) => {
    const vw = document.documentElement.clientWidth;
    const out: { kind: string; el: string; other?: string }[] = [];
    const css = (el: Element) => getComputedStyle(el);
    const visible = (el: Element) => {
      for (let a: Element | null = el; a; a = a.parentElement) { const s = css(a); if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false; }
      const shut = el.closest("details:not([open])"); if (shut && !el.closest("summary")) return false;         // inside a closed <details>
      const r = el.getBoundingClientRect(); if (r.width <= 1.5 || r.height <= 1.5) return false;          // visually hidden (screen-reader only) text
      return css(el).clip === "auto" || css(el).position !== "absolute";
    };
    const name = (el: Element) => {
      const tid = el.getAttribute("data-testid"); const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join(".") : "";
      return `${el.tagName.toLowerCase()}${tid ? `[${tid}]` : ""}${cls ? `.${cls}` : ""} "${(el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 32)}"`;
    };
    const ownText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim());
    const isControl = (el: Element) => el.matches("button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=button]");
    const inFixed = (el: Element) => { for (let a: Element | null = el; a; a = a.parentElement) if (css(a).position === "fixed") return a; return null; };
    const scroller = (el: Element) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { if (/(auto|scroll)/.test(css(a).overflowX)) return a; } return null; };
    const root = document.querySelector(".modal") ?? document.querySelector("main") ?? document.body;
    const scope = [...root.querySelectorAll("*")].concat(root === document.querySelector("main") ? [...document.querySelectorAll("nav.bnav *")] : []);
    const items = scope.filter((el) => (ownText(el) || isControl(el)) && !el.closest("svg") && visible(el));
    const seen = new Set<string>();
    const add = (kind: string, el: Element, other?: Element) => { const k = `${kind}|${name(el)}|${other ? name(other) : ""}`; if (!seen.has(k)) { seen.add(k); out.push({ kind, el: name(el), other: other && name(other) }); } };
    for (const el of items) {
      const r = el.getBoundingClientRect();
      if ((r.right > vw + 1 || r.left < -1) && !scroller(el) && !inFixed(el)?.matches(".toasts, .toasts *")) add("offscreen", el);
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const s = css(a); if (/(auto|scroll)/.test(s.overflowX)) break;
        if (/(hidden|clip)/.test(s.overflowX)) { const ar = a.getBoundingClientRect(); if (r.right > ar.right + 1.5 || r.left < ar.left - 1.5) add("clipped", el, a); break; }
      }
      // text cut inside its own box (no ellipsis on purpose)
      if (ownText(el) && el.scrollWidth > el.clientWidth + 2 && /(hidden|clip)/.test(css(el).overflowX) && css(el).textOverflow !== "ellipsis") add("clipped", el);
      if (targets && isControl(el) && !el.matches("a:not(.btn):not(.rowitem):not(.navi)") && (r.width < 32 || r.height < 32) && !el.closest(".thumb")) add("small-target", el);
    }
    if (targets) {
      // the label designer is a drawing board with its own zoom
      for (const el of scope) if (visible(el) && !el.closest(".designer-canvas") && !el.matches("input, textarea, select") && /(auto|scroll)/.test(css(el).overflowX) && el.scrollWidth > el.clientWidth + 2) add("side-scroll", el);
      for (const el of items) if (!isControl(el) && css(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) add("cut-text", el);
      for (const td of root.querySelectorAll("td")) if (visible(td.closest("table")!) && css(td).display === "none") add("hidden-cell", td);
    }
    // words split in the middle (long codes, addresses and e-mails may break)
    for (const el of items) for (const n of el.childNodes) {
      if (n.nodeType !== 3 || el.closest(".label-page, .designer-canvas, .lbl")) continue;
      for (const m of (n.textContent ?? "").matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
        if (m[0].length > 16) continue;
        const g = document.createRange(); g.setStart(n, m.index!); g.setEnd(n, m.index! + m[0].length);
        const tops = [...g.getClientRects()].filter((r) => r.width > 0.5).map((r) => r.top);
        if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 5) add("broken-word", el);
      }
    }
    const inBar = (el: Element) => el.closest(".modal .actions, .modal-head, .savebar");
    // overlaps: text / controls drawn on top of each other (badges placed on purpose are skipped)
    const ov = items.filter((el) => !el.matches(".cnt, .bell-dot, .lbl-handle") && !el.closest(".label-page, .designer-canvas, .lbl"));
    // inline text that wraps is measured line by line (its bounding box would cover the words next to it)
    const rects = ov.map((el) => css(el).display === "inline" ? [...el.getClientRects()] : [el.getBoundingClientRect()]);
    const hit = (ra: DOMRect, rb: DOMRect) => {
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left); const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w <= 2 || h <= 2) return false;
      const area = w * h; const small = Math.min(ra.width * ra.height, rb.width * rb.height);
      return area > 30 && area > 0.15 * small;
    };
    for (let i = 0; i < ov.length; i++) for (let j = i + 1; j < ov.length; j++) {
      const a = ov[i], b = ov[j]; if (a.contains(b) || b.contains(a)) continue;
      if (!!inFixed(a) !== !!inFixed(b)) continue; // the bottom bar over scrolled content is expected
      if (inBar(a) !== inBar(b)) continue; // the same for the buttons of a form, which stay in view while its fields pass under them
      if (rects[i].some((ra) => rects[j].some((rb) => hit(ra, rb)))) add("overlap", a, b);
    }
    return out as LayoutProblem[];
  }, { targets: !!opts.targets });
}
