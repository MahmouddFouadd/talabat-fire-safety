/* QR labels: the template format (v2), the label text, QR helpers and every check — no network code, unit-tested.
   A template is stored exactly as saved (with its version) and is never rewritten by an app update; the renderer
   reads the version it was saved with. All sizes are millimetres, font sizes points. */
import qrcode from "qrcode-generator";

/** The production Worker address, verified serving the app (first resolver; the admin can change it). */
export const DEFAULT_RESOLVER = "https://talabat-maintenan.mafsm1133.workers.dev";

export type ElementId = "qr" | "logo" | "title" | "store_code" | "store_name" | "name" | "type" | "number" | "label" | "department";
export const TEXT_ELEMENTS: ElementId[] = ["title", "store_code", "store_name", "name", "type", "number", "label", "department"];
export const ALL_ELEMENTS: ElementId[] = ["qr", "logo", ...TEXT_ELEMENTS];
export interface LabelElement {
  id: ElementId; show: boolean;
  /** position and size inside the label's content box (label minus padding), mm */
  x: number; y: number; w: number; h: number;
  /** text elements: font size (pt) and weight; the text shrinks to fit its box, never overflows it */
  size_pt?: number; bold?: boolean;
  align_h?: "start" | "center" | "end"; align_v?: "top" | "middle" | "bottom";
}
export type PagePreset = "A4" | "A5" | "A6" | "Letter" | "custom";
export interface LabelSpec {
  version: 2;
  page: { preset: PagePreset; orientation: "portrait" | "landscape"; w: number; h: number;
    margin: { t: number; r: number; b: number; l: number };
    /** the printer's non-printable edge (mm): nothing may be placed closer to the paper edge */
    printer_margin: number };
  label: { w: number; h: number; cols: number; rows: number; gap_x: number; gap_y: number; padding: number;
    border_mm: number; radius_mm: number; style: "plate" | "plain" };
  dir: "ltr" | "rtl"; lang: "en" | "ar";
  elements: LabelElement[];
}
export interface LabelTemplate { id: string; name: string; spec: LabelSpec; is_default: boolean; active: boolean; updated_at?: string }
export interface LabelUnit {
  id: string; store_code: string; store_name: string; category: string; type_code: string; number: number; label: string; name: string | null;
  type_name_ar: string | null; type_name_en: string | null; dept_name_ar?: string | null; dept_name_en?: string | null;
}

/** Paper sizes (portrait, mm). */
export const PAGE_SIZES: Record<Exclude<PagePreset, "custom">, [number, number]> = { A4: [210, 297], A5: [148, 210], A6: [105, 148], Letter: [215.9, 279.4] };
/** The largest page a PDF can describe (200 inches). */
export const PDF_MAX_MM = 5080;
/** Below this module (one QR square) size printers cannot print the code reliably and phone cameras cannot resolve it. */
export const QR_MIN_MODULE_MM = 0.25;
export const QR_GOOD_MODULE_MM = 0.4;
/** Fit-to-box never shrinks text below this; if it still does not fit, the editor reports the element. */
export const FIT_MIN_PT = 4;

const el = (id: ElementId, x: number, y: number, w: number, h: number, extra: Partial<LabelElement> = {}): LabelElement =>
  ({ id, show: true, x, y, w, h, align_h: "start", align_v: "top", ...extra });

/** The steel plates of the branches: A4, 2 × 3 (same values as migration 36 seeds). */
export const PLATE_SPEC: LabelSpec = {
  version: 2,
  page: { preset: "A4", orientation: "portrait", w: 210, h: 297, margin: { t: 10, r: 10, b: 10, l: 10 }, printer_margin: 4 },
  label: { w: 92, h: 69, cols: 2, rows: 3, gap_x: 6, gap_y: 6, padding: 3, border_mm: 0.8, radius_mm: 3, style: "plate" },
  dir: "ltr", lang: "en",
  elements: [
    el("title", 2, 2, 82, 18, { size_pt: 28, bold: true }),
    el("logo", 2, 47, 34, 12, { align_v: "bottom" }),
    el("qr", 56, 33, 28, 28),
    ...(["store_code", "store_name", "name", "type", "number", "label", "department"] as ElementId[]).map((id, i) => el(id, 2, 22 + i * 3, 40, 3, { show: false, size_pt: 9 })),
  ],
};
export const BUILTIN_TEMPLATE: LabelTemplate = { id: "builtin", name: "لوحة معدنية (A4)", spec: PLATE_SPEC, is_default: true, active: true };

/** Ready-made sizes in the editor (all editable afterwards). */
export function presetSpec(kind: "plate" | "a4_3x7" | "a5_2x4" | "thermal_50x30" | "thermal_100x70" | "thermal_100x150", base: LabelSpec = PLATE_SPEC): LabelSpec {
  const page = (preset: PagePreset, w: number, h: number, m: number, pm: number) => ({ preset, orientation: "portrait" as const, w, h, margin: { t: m, r: m, b: m, l: m }, printer_margin: pm });
  const plain = (w: number, h: number, cols: number, rows: number, gap: number, pad: number, qr: number, title: number, sub: number): Pick<LabelSpec, "label" | "elements"> => {
    const cw = w - 2 * pad, ch = h - 2 * pad;
    if (ch > cw) {   // tall label: text on top, QR centred below
      const th = ch - qr - 2;
      return {
        label: { w, h, cols, rows, gap_x: gap, gap_y: gap, padding: pad, border_mm: 0.3, radius_mm: 1.5, style: "plain" },
        elements: [
          el("qr", (cw - qr) / 2, ch - qr, qr, qr),
          el("label", 0, 0, cw, th * 0.4, { size_pt: title, bold: true, align_h: "center" }),
          el("store_name", 0, th * 0.42, cw, th * 0.28, { size_pt: sub, align_h: "center" }),
          el("type", 0, th * 0.72, cw, th * 0.28, { size_pt: sub, align_h: "center" }),
          ...(["title", "store_code", "name", "number", "department"] as ElementId[]).map((id) => el(id, 0, 0, cw, Math.min(4, th), { show: false, size_pt: sub })),
          el("logo", 0, 0, Math.min(20, cw), Math.min(6, th), { show: false }),
        ],
      };
    }
    const tw = cw - qr - 2;
    return {
      label: { w, h, cols, rows, gap_x: gap, gap_y: gap, padding: pad, border_mm: 0.3, radius_mm: 1.5, style: "plain" },
      elements: [
        el("qr", cw - qr, (ch - qr) / 2, qr, qr),
        el("label", 0, 0, tw, ch * 0.34, { size_pt: title, bold: true }),
        el("store_name", 0, ch * 0.36, tw, ch * 0.3, { size_pt: sub }),
        el("type", 0, ch * 0.68, tw, ch * 0.32, { size_pt: sub }),
        ...(["title", "store_code", "name", "number", "department"] as ElementId[]).map((id) => el(id, 0, 0, tw, Math.min(4, ch), { show: false, size_pt: sub })),
        el("logo", 0, 0, Math.min(20, tw), Math.min(6, ch), { show: false }),
      ],
    };
  };
  switch (kind) {
    case "plate": return structuredClone(PLATE_SPEC);
    case "a4_3x7": return { ...base, version: 2, page: page("A4", 210, 297, 6, 4), ...plain(63.5, 38.1, 3, 7, 2.5, 2, 26, 13, 8) };
    case "a5_2x4": return { ...base, version: 2, page: page("A5", 148, 210, 8, 4), ...plain(64, 45, 2, 4, 4, 2.5, 30, 15, 9) };
    case "thermal_50x30": return { ...base, version: 2, page: page("custom", 50, 30, 0, 0), ...plain(50, 30, 1, 1, 0, 1.5, 20, 10, 6) };
    case "thermal_100x70": return { ...base, version: 2, page: page("custom", 100, 70, 0, 0), ...plain(100, 70, 1, 1, 0, 3, 44, 20, 11) };
    case "thermal_100x150": return { ...base, version: 2, page: page("custom", 100, 150, 0, 0), ...plain(100, 150, 1, 1, 0, 4, 80, 24, 13) };
  }
}

/** Page size after orientation for a preset (custom keeps the admin's numbers). */
export function pageSize(preset: PagePreset, orientation: "portrait" | "landscape", w: number, h: number): [number, number] {
  if (preset === "custom") return [w, h];
  const [pw, ph] = PAGE_SIZES[preset];
  return orientation === "landscape" ? [ph, pw] : [pw, ph];
}

/** The text printed in a QR: the permanent unit address. */
export const qrUrl = (resolver: string, id: string) => `${resolver.replace(/\/+$/, "")}/u/${id}`;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** The unit id from anything a QR may hold: "<any host>/u/<id>", an old "…#/asset/<id>" link, or a bare id. */
export function assetIdFromQr(text: string): string | null {
  const s = text.trim();
  const m = new RegExp(`(?:/u/|#/asset/|^)(${UUID})(?:[/?#]|$)`, "i").exec(s);
  return m ? m[1].toLowerCase() : null;
}
/** QR modules per side for a text (error correction M, as printed), plus the quiet zone the label draws (2 each side). */
export function qrModules(text: string) {
  const q = qrcode(0, "M"); q.addData(text); q.make();
  return q.getModuleCount() + 4;
}
/** Size of one QR square (mm) for a QR of `sizeMm` holding the longest address this resolver prints. */
export const qrModuleMm = (sizeMm: number, resolver: string) => sizeMm / qrModules(qrUrl(resolver, "00000000-0000-4000-8000-000000000000"));

/** Text of an element for a unit. */
export function plateName(u: Pick<LabelUnit, "type_code" | "number"> & { type_name_ar?: string | null }, sameType: number, lang: "en" | "ar" = "en") {
  const room: Record<string, string> = { WC: "Walk in Chiller", WF: "Walk in Freezer", FRESH: "Fresh Room" };
  if (room[u.type_code]) {
    // rooms print a name, in the label's language; the other types print their code (RE1, AC 1)
    const name = (lang === "ar" && u.type_name_ar) || room[u.type_code];
    return sameType > 1 || u.number > 1 ? `${name} ${u.number}` : name;
  }
  if (u.type_code === "AC") return `AC ${u.number}`;
  return `${u.type_code}${u.number}`;
}
export function elementText(id: ElementId, u: LabelUnit, lang: "en" | "ar", sameType: number): string {
  switch (id) {
    case "title": return `${u.store_code} - ${u.name || plateName(u, sameType, lang)}`;
    case "store_code": return u.store_code;
    case "store_name": return u.store_name;
    case "name": return u.name || plateName(u, sameType, lang);
    case "type": return (lang === "ar" ? u.type_name_ar : u.type_name_en) || u.type_code;
    case "number": return String(u.number);
    case "label": return u.label;
    case "department": return (lang === "ar" ? u.dept_name_ar : u.dept_name_en) || u.category;
    default: return "";
  }
}

export type Problem = { code: string; el?: ElementId; value?: number };
/** Checks the template the way the database does (_label_spec_problem), plus QR readability (needs the real code size).
    Only genuine limits: positive sizes, the PDF page limit, the grid inside the printable page, elements inside the label,
    a square QR that does not overlap other elements and whose squares a printer and a phone camera can resolve. */
export function specProblems(s: LabelSpec, resolver = DEFAULT_RESOLVER): Problem[] {
  const out: Problem[] = [];
  const n = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const p = s.page, l = s.label, m = p.margin;
  if (![p.w, p.h, l.w, l.h, l.cols, l.rows, l.gap_x, l.gap_y, l.padding, l.border_mm, l.radius_mm, m.t, m.r, m.b, m.l, p.printer_margin].every(n)) return [{ code: "number" }];
  if (p.w <= 0 || p.h <= 0 || l.w <= 0 || l.h <= 0) out.push({ code: "size_positive" });
  if (p.w > PDF_MAX_MM || p.h > PDF_MAX_MM) out.push({ code: "page_too_large", value: PDF_MAX_MM });
  if (!Number.isInteger(l.cols) || !Number.isInteger(l.rows) || l.cols < 1 || l.rows < 1) out.push({ code: "grid" });
  if ([l.gap_x, l.gap_y, l.padding, l.border_mm, l.radius_mm, m.t, m.r, m.b, m.l, p.printer_margin].some((v) => v < 0)) out.push({ code: "negative" });
  const left = Math.max(m.l, p.printer_margin), right = Math.max(m.r, p.printer_margin), top = Math.max(m.t, p.printer_margin), bottom = Math.max(m.b, p.printer_margin);
  const needW = left + l.cols * l.w + (l.cols - 1) * l.gap_x + right, needH = top + l.rows * l.h + (l.rows - 1) * l.gap_y + bottom;
  if (needW > p.w + 0.01) out.push({ code: "fit_w", value: Math.round(needW * 10) / 10 });
  if (needH > p.h + 0.01) out.push({ code: "fit_h", value: Math.round(needH * 10) / 10 });
  const cw = l.w - 2 * l.padding, ch = l.h - 2 * l.padding;
  if (cw <= 0 || ch <= 0) out.push({ code: "padding" });
  const seen = new Set<ElementId>();
  for (const e of s.elements) {
    if (!ALL_ELEMENTS.includes(e.id) || seen.has(e.id)) { out.push({ code: "element", el: e.id }); continue; }
    seen.add(e.id);
    if (![e.x, e.y, e.w, e.h].every(n)) { out.push({ code: "number", el: e.id }); continue; }
    if (!e.show) continue;
    if (e.w <= 0 || e.h <= 0 || e.x < 0 || e.y < 0) out.push({ code: "element_size", el: e.id });
    if (e.x + e.w > cw + 0.01 || e.y + e.h > ch + 0.01) out.push({ code: "element_outside", el: e.id });
    if (TEXT_ELEMENTS.includes(e.id) && !(n(e.size_pt) && (e.size_pt as number) > 0)) out.push({ code: "font", el: e.id });
  }
  const qr = s.elements.find((e) => e.id === "qr" && e.show);
  if (qr) {
    if (Math.abs(qr.w - qr.h) > 0.01) out.push({ code: "qr_square", el: "qr" });
    const mod = qrModuleMm(Math.min(qr.w, qr.h), resolver);
    if (mod < QR_MIN_MODULE_MM) out.push({ code: "qr_small", el: "qr", value: Math.round(mod * 100) / 100 });
    for (const o of s.elements) {
      if (o.id === "qr" || !o.show) continue;
      if (o.x < qr.x + qr.w - 0.01 && qr.x < o.x + o.w - 0.01 && o.y < qr.y + qr.h - 0.01 && qr.y < o.y + o.h - 0.01) out.push({ code: "qr_overlap", el: o.id });
    }
  }
  return out;
}
/** Advice that does not block saving. */
export function specWarnings(s: LabelSpec, resolver = DEFAULT_RESOLVER): Problem[] {
  const out: Problem[] = [];
  const qr = s.elements.find((e) => e.id === "qr" && e.show);
  if (!qr) out.push({ code: "no_qr" });
  else { const mod = qrModuleMm(qr.w, resolver); if (mod >= QR_MIN_MODULE_MM && mod < QR_GOOD_MODULE_MM) out.push({ code: "qr_tight", el: "qr", value: Math.round(mod * 100) / 100 }); }
  if (s.page.preset !== "custom" && s.page.printer_margin < 3) out.push({ code: "printer_edge" });
  return out;
}
/** Labels per page. */
export const perPage = (s: LabelSpec) => s.label.cols * s.label.rows;

/** Default templates (migration 36): per department and per equipment category / type. */
export interface LabelDefaults { dept: Record<string, string>; type: Record<string, string> }
/** The default template id of a unit: its type, else the nearest category above it, else its department (null = the general default). */
export function defaultTemplateOf(u: { type_code: string; category: string }, defs: LabelDefaults | undefined, parentOf: (code: string) => string | null): string | null {
  if (!defs) return null;
  const seen = new Set<string>();
  for (let c: string | null = u.type_code; c && !seen.has(c); c = parentOf(c)) { seen.add(c); if (defs.type[c]) return defs.type[c]; }
  return defs.dept[u.category] ?? null;
}
