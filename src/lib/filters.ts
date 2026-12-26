import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { supabase } from "./supabase";


/** How a unit of a department counts as checked (migration 34). */
export type UnitCheck = "weekly_audit" | "periodic" | "both" | "none";
/** A department (section) from the admin-managed registry (migration 30). `source` = where its data lives.
 *  The behaviour settings come from migration 34; before it is applied they are filled with the previous fixed behaviour. */
export interface Department {
  code: string; name_ar: string; name_en: string; icon: string; source: "fire" | "assets" | "none"; builtin: boolean; active: boolean; sort: number;
  unit_check: UnitCheck; weekly_target: boolean; fault_prefix: string | null; zone_techs: boolean; zone_tech_limit: number | null;
  builtin_role: string | null; notify_name_ar: string | null;
  /** false until migration 34 is applied (settings then shown read-only with the previous behaviour) */
  configurable?: boolean;
}
type Behaviour = Pick<Department, "unit_check" | "weekly_target" | "fault_prefix" | "zone_techs" | "zone_tech_limit" | "builtin_role" | "notify_name_ar">;
/** What the code did before migration 34 (same values the migration seeds). */
const LEGACY: Record<string, Behaviour> = {
  refrigeration: { unit_check: "weekly_audit", weekly_target: true, fault_prefix: "RF", zone_techs: true, zone_tech_limit: null, builtin_role: "refrigeration_tech", notify_name_ar: "تبريد" },
  ac: { unit_check: "periodic", weekly_target: true, fault_prefix: "AC", zone_techs: true, zone_tech_limit: null, builtin_role: "ac_tech", notify_name_ar: "تكييف" },
};
const DEFAULT_BEHAVIOUR: Behaviour = { unit_check: "periodic", weekly_target: false, fault_prefix: null, zone_techs: false, zone_tech_limit: null, builtin_role: null, notify_name_ar: null };
const withBehaviour = (d: Partial<Department> & { code: string }) =>
  ("unit_check" in d && d.unit_check ? { ...d, configurable: true } : { ...d, ...(LEGACY[d.code] ?? DEFAULT_BEHAVIOUR), configurable: false }) as Department;

/** The table is not in the database yet (its migration is not applied). Any other failure is a real error and is shown. */
export const tableMissing = (e: unknown) => ["42P01", "PGRST205"].includes(String((e as { code?: string } | null)?.code ?? ""));

export const useDepartments = () => useQuery({
  queryKey: ["departments"], staleTime: 5 * 60_000,
  queryFn: async () => {
    const { data, error } = await supabase.from("departments").select("*").order("sort").order("code");
    // before migration 30 is applied: the built-in four, so the filters keep working
    if (error) { if (tableMissing(error)) return FALLBACK; throw error; }
    return (data as Department[]).map(withBehaviour);
  },
});
const FALLBACK: Department[] = ([
  { code: "fire", name_ar: "السلامة من الحريق", name_en: "Fire safety", icon: "flame", source: "fire", builtin: true, active: true, sort: 10 },
  { code: "refrigeration", name_ar: "التبريد والتجميد", name_en: "Refrigeration", icon: "fridge", source: "assets", builtin: true, active: true, sort: 20 },
  { code: "ac", name_ar: "التكييف", name_en: "Air conditioning", icon: "ac", source: "assets", builtin: true, active: true, sort: 30 },
] as Partial<Department>[] as (Partial<Department> & { code: string })[]).map(withBehaviour);

/** Equipment departments (units, faults, maintenance) — every active department whose data is equipment. */
export const unitDepts = (all: Department[] | undefined, includeInactive = false) =>
  (all ?? FALLBACK).filter((d) => d.source === "assets" && (includeInactive || d.active));
/** Department lookups for screens: name, icon, behaviour, and the department of a built-in technician role. */
export function useDeptInfo() {
  const q = useDepartments();
  const all = q.data ?? FALLBACK;
  const by = (code: string | null | undefined) => all.find((d) => d.code === code);
  return {
    all, loading: q.isLoading, by,
    units: unitDepts(all),
    name: (code: string | null | undefined, lang: string) => { const d = by(code); return d ? (lang === "ar" ? d.name_ar : d.name_en) : code ?? ""; },
    icon: (code: string | null | undefined) => by(code)?.icon ?? "wrench",
    check: (code: string | null | undefined): UnitCheck => by(code)?.unit_check ?? "periodic",
    /** the department a built-in technician role belongs to (refrigeration_tech → refrigeration) */
    ofRole: (role: string | null | undefined) => (role ? all.find((d) => d.builtin_role === role)?.code ?? null : null),
  };
}

/** The department param has had several names; all are read, only `dept` is written. */
const DEPT_KEYS = ["dept", "category", "disc", "section"] as const;
/** Params that make up the shared scope filter (department → zone → branch → unit). */
export const SCOPE_KEYS = [...DEPT_KEYS, "zone", "store", "asset"] as const;

export interface Scope { dept: string | null; zone: string | null; store: string | null; asset: string | null }

/** The app-wide scope filter, kept in the URL so it survives reloads and travels with links. */
export function useScope(allowed?: readonly string[]) {
  const [sp, setSp] = useSearchParams();
  const raw = DEPT_KEYS.map((k) => sp.get(k)).find((v) => !!v && v !== "all") ?? null;
  // `allowed` is the list of departments the user may actually use.
  //   undefined  → the department list has not loaded yet: keep the value from the address (do not drop it on first render).
  //   an array    → loading is finished: an empty array is a real "no departments", so a value not in it is dropped.
  const dept = raw && (allowed === undefined || allowed.includes(raw)) ? raw : null;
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


