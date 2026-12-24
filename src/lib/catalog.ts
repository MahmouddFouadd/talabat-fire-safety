import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";
import { useI18n, type TKey } from "./i18n";
import { tableMissing } from "./filters";

/** One node of the admin-managed equipment catalog (migration 31): a category / system ('group') or a type units are registered as. */
export interface CatalogNode {
  code: string; department: string; parent_code: string | null; kind: "group" | "type";
  name_ar: string; name_en: string; max_number: number; active: boolean; builtin: boolean; sort: number;
}

/** Before migration 31 is applied the catalog is the six built-in types, so every screen keeps working. */
const BUILTIN: CatalogNode[] = [
  ["RE", "refrigeration", "تلاجة تبريد", "Reach-in fridge", 15, 10], ["FR", "refrigeration", "تلاجة تجميد", "Reach-in freezer", 15, 20],
  ["WC", "refrigeration", "غرفة تبريد", "Walk-in cooler", 15, 30], ["WF", "refrigeration", "غرفة تجميد", "Walk-in freezer", 15, 40],
  ["FRESH", "refrigeration", "غرفة فريش", "Fresh room", 15, 50], ["AC", "ac", "تكييف", "Air conditioner", 99, 10],
].map(([code, department, name_ar, name_en, max_number, sort]) => ({
  code: code as string, department: department as string, parent_code: null, kind: "type" as const, name_ar: name_ar as string, name_en: name_en as string,
  max_number: max_number as number, active: true, builtin: true, sort: sort as number,
}));

export const useCatalog = () => useQuery({
  queryKey: ["asset-types"], staleTime: 5 * 60_000,
  queryFn: async () => {
    const { data, error } = await supabase.from("asset_types").select("*").order("department").order("sort").order("code");
    if (error) { if (tableMissing(error)) return BUILTIN; throw error; }
    return data as CatalogNode[];
  },
});

/** Display name of an equipment type: the catalog's name, else the built-in translation, else the code. */
export function useTypeName() {
  const { t, lang } = useI18n(); const c = useCatalog();
  return (code: string | null | undefined) => {
    if (!code) return "";
    const n = c.data?.find((x) => x.code === code);
    if (n) return lang === "ar" ? n.name_ar : n.name_en;
    const k = `t_${code}` as TKey; const tr = t(k);
    return tr && tr !== k ? tr : code;
  };
}

/** "System › Sub-category" above a node, for headings and pickers. */
export function catalogPath(all: CatalogNode[], code: string, lang: string) {
  const out: string[] = []; let cur = all.find((x) => x.code === code)?.parent_code ?? null; let guard = 0;
  while (cur && guard++ < 10) { const n = all.find((x) => x.code === cur); if (!n) break; out.unshift(lang === "ar" ? n.name_ar : n.name_en); cur = n.parent_code; }
  return out.join(" › ");
}

/** The types and sub-categories below a node that are still switched on (switching a category off does not switch them off). */
export function activeBelow(all: CatalogNode[], code: string) {
  const out: CatalogNode[] = []; const seen = new Set([code]);
  const walk = (c: string) => all.filter((x) => x.parent_code === c && !seen.has(x.code)).forEach((x) => { seen.add(x.code); if (x.active) out.push(x); walk(x.code); });
  walk(code);
  return out;
}

/** The unit code the database gives a unit ("RE-3", "Fresh-1", "AC 5"). */
export const unitCode = (type: string, n: number) => (type === "AC" ? `AC ${n}` : `${type === "FRESH" ? "Fresh" : type}-${n}`);

/** Extra-data rows → what is saved. A value without a name, or the same name twice, would be lost silently: refused. */
export function specsOf(rows: [string, string][]): { specs: Record<string, string>; problem?: "name" | "dup" } {
  const list = rows.map(([k, v]) => [k.trim(), v.trim()] as const).filter(([k, v]) => k || v);
  const specs = Object.fromEntries(list);
  if (list.some(([k]) => !k)) return { specs, problem: "name" };
  return new Set(list.map(([k]) => k)).size < list.length ? { specs, problem: "dup" } : { specs };
}

/** Depth-first order (parents before children) for a department's tree. */
export function catalogTree(all: CatalogNode[], dept: string) {
  const mine = all.filter((x) => x.department === dept);
  const out: { node: CatalogNode; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    mine.filter((x) => x.parent_code === parent).sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code))
      .forEach((n) => { out.push({ node: n, depth }); if (depth < 8) walk(n.code, depth + 1); });
  };
  walk(null, 0);
  return out;
}

export type CatalogInput = Omit<CatalogNode, "builtin">;
export function useCatalogMutations() {
  const inv = useInvalidate();
  const done = () => inv("asset-types", "departments", "label-data");
  return {
    create: useMutation({ mutationFn: async (n: CatalogInput) => { const { error } = await supabase.from("asset_types").insert(n); if (error) throw error; }, onSuccess: done }),
    update: useMutation({
      mutationFn: async ({ code, ...rest }: Partial<CatalogInput> & { code: string }) => { const { error } = await supabase.from("asset_types").update(rest).eq("code", code); if (error) throw error; },
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: async (code: string) => { const { error } = await supabase.from("asset_types").delete().eq("code", code); if (error) throw error; }, onSuccess: done }),
  };
}
