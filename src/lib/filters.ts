import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { supabase } from "./supabase";


/** A department (section) from the admin-managed registry (migration 30). `source` = where its data lives. */
export interface Department { code: string; name_ar: string; name_en: string; icon: string; source: "fire" | "assets" | "none"; builtin: boolean; active: boolean; sort: number }

export const useDepartments = () => useQuery({
  queryKey: ["departments"], staleTime: 5 * 60_000,
  queryFn: async () => {
    const { data, error } = await supabase.from("departments").select("*").order("sort").order("code");
    // before migration 30 is applied: the built-in four, so the filters keep working
    if (error) return FALLBACK;
    return data as Department[];
  },
});
const FALLBACK: Department[] = [
  { code: "fire", name_ar: "السلامة من الحريق", name_en: "Fire safety", icon: "flame", source: "fire", builtin: true, active: true, sort: 10 },
  { code: "refrigeration", name_ar: "التبريد والتجميد", name_en: "Refrigeration", icon: "fridge", source: "assets", builtin: true, active: true, sort: 20 },
  { code: "ac", name_ar: "التكييف", name_en: "Air conditioning", icon: "ac", source: "assets", builtin: true, active: true, sort: 30 },
];

/** The department param has had several names; all are read, only `dept` is written. */
const DEPT_KEYS = ["dept", "category", "disc", "section"] as const;
/** Params that make up the shared scope filter (department → zone → branch → unit). */
export const SCOPE_KEYS = [...DEPT_KEYS, "zone", "store", "asset"] as const;

export interface Scope { dept: string | null; zone: string | null; store: string | null; asset: string | null }

/** The app-wide scope filter, kept in the URL so it survives reloads and travels with links. */
export function useScope(allowed?: readonly string[]) {
  const [sp, setSp] = useSearchParams();
  const raw = DEPT_KEYS.map((k) => sp.get(k)).find((v) => !!v && v !== "all") ?? null;
  const dept = raw && (!allowed || allowed.includes(raw)) ? raw : null;
  const scope: Scope = { dept, zone: sp.get("zone"), store: sp.get("store"), asset: sp.get("asset") };
  const write = (n: URLSearchParams) => { n.delete("page"); setSp(n, { replace: true }); };
  const set = (k: keyof Scope, v: string | null) => {
    const n = new URLSearchParams(sp);
    if (k === "dept") DEPT_KEYS.forEach((x) => n.delete(x)); else n.delete(k);
    if (v) n.set(k, v);
    if (k === "zone") n.delete("store");            // a branch belongs to one zone
    if (k === "zone" || k === "store") n.delete("asset");
    write(n);
  };
  const clear = () => { const n = new URLSearchParams(sp); SCOPE_KEYS.forEach((k) => n.delete(k)); write(n); };
  const active = (scope.dept ? 1 : 0) + (scope.zone ? 1 : 0) + (scope.store ? 1 : 0) + (scope.asset ? 1 : 0);
  return { ...scope, set, clear, active };
}

/** Carry the current scope into a link (drill-down keeps the filters). */
export function withScope(path: string, s: Partial<Scope>, extra: Record<string, string | null | undefined> = {}) {
  const [base, qs] = path.split("?");
  const n = new URLSearchParams(qs ?? "");
  if (s.dept) n.set("dept", s.dept);
  if (s.zone) n.set("zone", s.zone);
  if (s.store) n.set("store", s.store);
  if (s.asset) n.set("asset", s.asset);
  for (const [k, v] of Object.entries(extra)) if (v) n.set(k, v); else n.delete(k);
  const out = n.toString();
  return out ? `${base}?${out}` : base;
}


