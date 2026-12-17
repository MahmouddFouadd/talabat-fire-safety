/* QR labels (migration 36): label data from the server (scope-checked), saved templates, the QR resolver address.
   The QR holds only "<resolver>/u/<unit id>" — never the branch, number or name — so a printed label keeps working
   after the unit is moved or renamed, and after the app moves to another address (the resolver redirects). */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";
import { useAuth } from "./auth";
import { useAssets } from "./maint";
import { useCatalog } from "./catalog";
import type { LabelDefaults } from "./labelSpec";
export { defaultTemplateOf, type LabelDefaults } from "./labelSpec";
import { useStores } from "./api";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}
const missing = (e: unknown) => ["PGRST202", "42883", "PGRST205", "42P01"].includes(String((e as { code?: string } | null)?.code ?? ""));

export * from "./labelSpec";
import { DEFAULT_RESOLVER, BUILTIN_TEMPLATE, type LabelSpec, type LabelTemplate, type LabelUnit } from "./labelSpec";
/** v2 templates only; anything else (unknown future format) is left out rather than printed wrongly. */
const usable = (t: LabelTemplate) => (t.spec as { version?: number })?.version === 2;

/** Saved templates (active); before migration 36 only the built-in plate. */
export const useLabelTemplates = () => useQuery({
  queryKey: ["label-templates"],
  queryFn: async (): Promise<{ list: LabelTemplate[]; saved: boolean }> => {
    try {
      const list = await q<LabelTemplate[]>(supabase.from("label_templates").select("*").eq("active", true).order("is_default", { ascending: false }).order("name"));
      const ok = list.filter(usable);
      return { list: ok.length ? ok : [BUILTIN_TEMPLATE], saved: true };
    } catch (e) { if (missing(e)) return { list: [BUILTIN_TEMPLATE], saved: false }; throw e; }
  },
});
/** Default templates (migration 36): per department and per equipment category / type; empty before it. */
export const useLabelDefaults = () => useQuery({
  queryKey: ["label-defaults"],
  queryFn: async (): Promise<LabelDefaults> => {
    try {
      const [d, t] = await Promise.all([
        q<{ department: string; template_id: string }[]>(supabase.from("label_defaults").select("department, template_id")),
        q<{ type_code: string; template_id: string }[]>(supabase.from("label_type_defaults").select("type_code, template_id")),
      ]);
      return { dept: Object.fromEntries(d.map((r) => [r.department, r.template_id])), type: Object.fromEntries(t.map((r) => [r.type_code, r.template_id])) };
    } catch (e) { if (missing(e)) return { dept: {}, type: {} }; throw e; }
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
    setDefault: useMutation({
      mutationFn: (p: ({ department: string } | { type_code: string }) & { template_id: string | null; reason: string }) => q<null>(supabase.rpc("set_label_default", { p })),
      onSuccess: () => inv("label-defaults"),
    }),
    resolver: useMutation({
      mutationFn: async (url: string) => { await q(supabase.from("label_settings").update({ resolver_url: url }).eq("id", true)); },
      onSuccess: () => inv("label-settings", "label-data"),
    }),
  };
}
/** https + host (+ port) only, as the database requires. */
export const validResolver = (s: string) => /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?$/.test(s) && s.length <= 200;
