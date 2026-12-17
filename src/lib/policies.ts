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
  const due = () => inv("maint-plans", "maint-due", "asset-history", "maint-dashboard", "plan-overrides");
  return {
    savePlan: useMutation({ mutationFn: (p: PlanInput) => q(supabase.rpc("save_maintenance_plan", { p })), onSuccess: due }),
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
