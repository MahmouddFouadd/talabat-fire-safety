/* QR labels (migration 36): label data from the server (scope-checked), saved templates, the QR resolver address.
   The QR holds only "<resolver>/u/<unit id>" — never the branch, number or name — so a printed label keeps working
   after the unit is moved or renamed, and after the app moves to another address (the resolver redirects). */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";
import { useAuth } from "./auth";
import { useAssets } from "./maint";
import { useCatalog } from "./catalog";
import { useStores } from "./api";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}
const missing = (e: unknown) => ["PGRST202", "42883", "PGRST205", "42P01"].includes(String((e as { code?: string } | null)?.code ?? ""));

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

/** Saved templates (active); before migration 36 only the built-in plate. */
export const useLabelTemplates = () => useQuery({
  queryKey: ["label-templates"],
  queryFn: async (): Promise<{ list: LabelTemplate[]; saved: boolean }> => {
    try {
      const list = await q<LabelTemplate[]>(supabase.from("label_templates").select("*").eq("active", true).order("is_default", { ascending: false }).order("name"));
      return { list: list.length ? list : [BUILTIN_TEMPLATE], saved: true };
    } catch (e) { if (missing(e)) return { list: [BUILTIN_TEMPLATE], saved: false }; throw e; }
  },
});
export const useLabelSettings = () => useQuery({
  queryKey: ["label-settings"],
  queryFn: async (): Promise<{ resolver_url: string; saved: boolean }> => {
    try {
      const r = await q<{ resolver_url: string }[]>(supabase.from("label_settings").select("resolver_url"));
      return { resolver_url: r[0]?.resolver_url ?? DEFAULT_RESOLVER, saved: true };
    } catch (e) { if (missing(e)) return { resolver_url: DEFAULT_RESOLVER, saved: false }; throw e; }
  },
});

/** Label data for a branch, from the server: only units the user may label ("labels.print" in scope).
    Before migration 36 the admin's own unit list is used (labels were admin-only), with the default resolver. */
export function useLabelData(store: string | null) {
  const { staff } = useAuth();
  const rpc = useQuery({
    enabled: !!store, queryKey: ["label-data", store], retry: false,
    queryFn: () => q<{ resolver: string; units: LabelUnit[] }>(supabase.rpc("label_data", { p_store: store, p_asset_ids: null })),
  });
  const fallback = !!store && missing(rpc.error) && staff?.role === "admin";
  const assets = useAssets(fallback ? store : null); const cat = useCatalog(); const stores = useStores();
  if (!fallback) return { data: rpc.data, isLoading: rpc.isLoading, error: rpc.error, legacy: false };
  const st = stores.data?.find((s) => s.store_code === store);
  const units: LabelUnit[] = (assets.data ?? []).filter((a) => a.active).map((a) => {
    const t = cat.data?.find((x) => x.code === a.type_code);
    return { id: a.id, store_code: a.store_code, store_name: st?.name ?? a.store_code, category: a.category, type_code: a.type_code, number: a.number, label: a.label,
      name: (a as { name?: string | null }).name ?? null, type_name_ar: t?.name_ar ?? null, type_name_en: t?.name_en ?? null };
  });
  return { data: assets.data ? { resolver: DEFAULT_RESOLVER, units } : undefined, isLoading: assets.isLoading, error: assets.error, legacy: true };
}

export function useLabelMutations() {
  const inv = useInvalidate();
  return {
    save: useMutation({
      mutationFn: (p: { id?: string | null; name: string; spec: LabelSpec; is_default: boolean; reason: string }) =>
        q<string>(supabase.rpc("save_label_template", { p: { ...p, id: p.id && p.id !== "builtin" ? p.id : null } })),
      onSuccess: () => inv("label-templates"),
    }),
    archive: useMutation({
      mutationFn: (p: { id: string; reason: string }) => q<null>(supabase.rpc("archive_label_template", { p })),
      onSuccess: () => inv("label-templates"),
    }),
    resolver: useMutation({
      mutationFn: async (url: string) => { await q(supabase.from("label_settings").update({ resolver_url: url }).eq("id", true)); },
      onSuccess: () => inv("label-settings", "label-data"),
    }),
  };
}
/** https + host (+ port) only, as the database requires. */
export const validResolver = (s: string) => /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?$/.test(s) && s.length <= 200;
