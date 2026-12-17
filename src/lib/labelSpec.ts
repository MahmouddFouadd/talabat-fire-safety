/* QR labels: pure helpers and types (no network code), shared by the app, the Worker tests and the label pages. */
/** The production Worker address, verified serving the app (first resolver; the admin can change it). */
export const DEFAULT_RESOLVER = "https://talabat-maintenan.mafsm1133.workers.dev";
export type LabelLine = "store_code" | "store_name" | "name" | "type" | "number" | "label";
export const LABEL_LINES: LabelLine[] = ["store_code", "name", "label", "type", "store_name", "number"];
export interface LabelSpec {
  page: "A4" | "A5" | "custom"; page_w: number; page_h: number; label_w: number; label_h: number; cols: number; rows: number;
  gap: number; margin: number; qr: number; title_pt: number; sub_pt: number; logo: boolean; border: boolean;
  style: "plate" | "plain"; dir: "ltr" | "rtl"; lang: "en" | "ar"; lines: LabelLine[];
}
export interface LabelTemplate { id: string; name: string; spec: LabelSpec; is_default: boolean; active: boolean; updated_at?: string }
export interface LabelUnit {
  id: string; store_code: string; store_name: string; category: string; type_code: string; number: number; label: string; name: string | null;
  type_name_ar: string | null; type_name_en: string | null;
}

/** The steel plates of the branches: A4, 2 × 3, logo, QR bottom-right (same values as migration 36 seeds). */
export const PLATE_SPEC: LabelSpec = { page: "A4", page_w: 210, page_h: 297, label_w: 92, label_h: 69, cols: 2, rows: 3, gap: 6, margin: 10, qr: 24,
  title_pt: 30, sub_pt: 15, logo: true, border: true, style: "plate", dir: "ltr", lang: "en", lines: ["store_code", "name"] };
export const BUILTIN_TEMPLATE: LabelTemplate = { id: "builtin", name: "لوحة معدنية (A4)", spec: PLATE_SPEC, is_default: true, active: true };
export const PAGE_SIZES = { A4: [210, 297], A5: [148, 210] } as const;

/** The text printed in a QR: the permanent unit address. */
export const qrUrl = (resolver: string, id: string) => `${resolver.replace(/\/+$/, "")}/u/${id}`;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** The unit id from anything a QR may hold: "<any host>/u/<id>", an old "…#/asset/<id>" link, or a bare id. */
export function assetIdFromQr(text: string): string | null {
  const s = text.trim();
  const m = new RegExp(`(?:/u/|#/asset/|^)(${UUID})(?:[/?#]|$)`, "i").exec(s);
  return m ? m[1].toLowerCase() : null;
}

/** Checks a template the same way the database does (_label_spec_ok); returns the first problem, or null. */
export function specProblem(s: LabelSpec): "fit_w" | "fit_h" | "qr" | "page" | "range" | "lines" | null {
  const num = [s.page_w, s.page_h, s.label_w, s.label_h, s.cols, s.rows, s.gap, s.margin, s.qr, s.title_pt, s.sub_pt];
  if (num.some((n) => typeof n !== "number" || Number.isNaN(n))) return "range";
  if (!Number.isInteger(s.cols) || !Number.isInteger(s.rows) || s.cols < 1 || s.cols > 20 || s.rows < 1 || s.rows > 20) return "range";
  if (s.page_w < 20 || s.page_w > 500 || s.page_h < 20 || s.page_h > 500 || s.label_w < 10 || s.label_w > 400 || s.label_h < 10 || s.label_h > 400) return "range";
  if (s.gap < 0 || s.gap > 30 || s.margin < 0 || s.margin > 50 || s.title_pt < 6 || s.title_pt > 72 || s.sub_pt < 5 || s.sub_pt > 48) return "range";
  if (s.page !== "custom") { const [w, h] = PAGE_SIZES[s.page]; if (!((s.page_w === w && s.page_h === h) || (s.page_w === h && s.page_h === w))) return "page"; }
  if (s.qr < 12 || s.qr > Math.min(s.label_w, s.label_h)) return "qr";
  if (2 * s.margin + s.cols * s.label_w + (s.cols - 1) * s.gap > s.page_w + 0.01) return "fit_w";
  if (2 * s.margin + s.rows * s.label_h + (s.rows - 1) * s.gap > s.page_h + 0.01) return "fit_h";
  if (!s.lines.length || s.lines.length > 4) return "lines";
  return null;
}

