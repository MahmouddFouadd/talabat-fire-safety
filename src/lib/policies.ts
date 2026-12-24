/* Maintenance & facilities policies (migration 27): plans, per-unit intervals, manager scopes, branch activation.
   Every write goes through RLS (admin only) or a checked database function. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";
import type { DueBasis, IntervalUnit, ManagerScope, PlanOverride, StoreImpact } from "./types";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}

/** limits per unit, the same as the database's */
export const UNIT_MAX: Record<IntervalUnit, number> = { day: 730, week: 104, month: 36 };
export const validInterval = (v: number, u: IntervalUnit) => Number.isInteger(v) && v >= 1 && v <= UNIT_MAX[u];

export interface PlanInput { type_code: string; interval_value: number; interval_unit: IntervalUnit; active: boolean; approved: boolean;
  due_basis: DueBasis; change_effect: "immediate" | "next_cycle"; anchor_date: string | null }

export function usePolicyMutations() {
  const inv = useInvalidate();
  const due = () => inv("maint-plans", "maint-due", "asset-history", "asset-overview", "maint-dashboard", "plan-overrides");
  return {
    savePlan: useMutation({ mutationFn: (p: PlanInput) => q(supabase.rpc("save_maintenance_plan", { p })), onSuccess: () => { due(); inv("plan-history"); } }),
    deletePlan: useMutation({ mutationFn: (type: string) => q<boolean>(supabase.rpc("delete_maintenance_plan", { p_type: type })), onSuccess: () => { due(); inv("plan-history"); } }),
    saveOverride: useMutation({
      mutationFn: async (r: { asset_id: string; interval_value: number; interval_unit: IntervalUnit; active: boolean; reason: string | null }) => {
        await q(supabase.from("asset_plan_overrides").upsert(r));
      },
      onSuccess: due,
    }),
    setStoreActive: useMutation({
      mutationFn: (a: { store: string; active: boolean; reason: string }) =>
        q<StoreImpact>(supabase.rpc("admin_set_store_active", { p_store: a.store, p_active: a.active, p_reason: a.reason })),
      onSuccess: () => inv("stores", "store-status", "maint-due", "maint-dashboard", "dashboard", "store-impact"),
    }),
    addScope: useMutation({
      mutationFn: async (r: Omit<ManagerScope, "id">) => { await q(supabase.from("manager_scopes").upsert(r, { onConflict: "staff_id,kind,value" })); },
      onSuccess: () => inv("manager-scopes"),
    }),
    removeScope: useMutation({
      mutationFn: async (id: number) => { await q(supabase.from("manager_scopes").delete().eq("id", id)); },
      onSuccess: () => inv("manager-scopes"),
    }),
  };
}
export const usePlanOverrides = () => useQuery({ queryKey: ["plan-overrides"], queryFn: () => q<PlanOverride[]>(supabase.from("asset_plan_overrides").select("*")) });
export const useManagerScopes = () => useQuery({ queryKey: ["manager-scopes"], queryFn: () => q<ManagerScope[]>(supabase.from("manager_scopes").select("*").order("id")) });
export const useStoreImpact = (store: string | null) => useQuery({
  enabled: !!store, queryKey: ["store-impact", store], queryFn: () => q<StoreImpact>(supabase.rpc("store_impact", { p_store: store })),
});
export const useMyTeam = (enabled = true) => useQuery({
  enabled, queryKey: ["my-team"], queryFn: () => q<{ staff_id: string; full_name: string; role: string; active: boolean; zones: string[] }[]>(supabase.rpc("my_team")),
});

/** Change history of one type's maintenance plan (audit log rows, newest first). Before migration 42 only an admin can read it. */
export interface PlanHistoryRow { id: number; at: string; action: string; actor_staff?: string | null; actor_name?: string | null; detail: Record<string, unknown> | null }
const missing = (e: { code?: string } | null) => ["PGRST202", "42883"].includes(e?.code ?? "");
/** The types whose plan this person may change; null = every type (before migration 42 the database refuses on save) */
export const useMyPlanTypes = () => useQuery({
  queryKey: ["my-plan-types"],
  queryFn: async () => {
    const { data, error } = await supabase.rpc("my_plan_types");
    if (error) { if (missing(error)) return null; throw error; }
    return data as string[];
  },
});
export const usePlanHistory = (type: string, on: boolean) => useQuery({
  enabled: on, queryKey: ["plan-history", type],
  queryFn: async () => {
    const { data, error } = await supabase.rpc("maintenance_plan_history", { p_type: type });
    if (!error) return data as PlanHistoryRow[];
    if (!missing(error)) throw error;
    return q<PlanHistoryRow[]>(supabase.from("audit_logs").select("id, at, action, actor_staff, detail").eq("entity", "maintenance_plans").eq("entity_id", type).order("at", { ascending: false }).limit(30));
  },
});

/** The next date on or after `from` that falls on `weekday` (0 = Sunday … 6 = Saturday), as YYYY-MM-DD. */
export function nextWeekday(weekday: number, from = new Date()) {
  const d = new Date(Date.UTC(from.getFullYear(), from.getMonth(), from.getDate()));
  d.setUTCDate(d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
}
export const weekdayOf = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00Z`).getUTCDay() : null);
