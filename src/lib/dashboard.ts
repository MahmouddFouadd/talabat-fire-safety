/* Customizable dashboard: saved views (per user, in the database) and the admin maintenance summary. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";
import type { AssetType, FaultStatus, DueStatus } from "./types";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}

export type { Size, Slot } from "./rules";
export { cleanLayout } from "./rules";
import type { Slot } from "./rules";
export interface DashView { id: string; name: string; layout: Slot[]; is_default: boolean; updated_at: string }

export const useDashViews = () => useQuery({
  queryKey: ["dash-views"],
  queryFn: () => q<DashView[]>(supabase.from("dashboard_layouts").select("id,name,layout,is_default,updated_at").order("created_at")),
  staleTime: 60_000,
});

export function useDashViewMutations() {
  const inv = useInvalidate();
  const done = () => inv("dash-views");
  return {
    save: useMutation({
      mutationFn: (v: { id: string | null; name: string; layout: Slot[]; makeDefault?: boolean }) =>
        q<string>(supabase.rpc("save_dashboard_layout", { p_id: v.id, p_name: v.name, p_layout: v.layout, p_make_default: !!v.makeDefault })),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => q<null>(supabase.rpc("delete_dashboard_layout", { p_id: id })), onSuccess: done }),
    makeDefault: useMutation({ mutationFn: (id: string) => q<null>(supabase.rpc("set_default_dashboard_layout", { p_id: id })), onSuccess: done }),
  };
}

export interface MaintDashboard {
  /** pending_close, due.unapproved: since migration 42 */
  faults: { open: number; pending_close?: number; in_progress: number; resolved_30d: number; reported_30d: number; repeat_30d: number; avg_resolution_hours: number | null; resolved_90d: number };
  by_zone: { id: string; code: string; name_ar: string; name_en: string; active: number }[];
  by_type: { type_code: AssetType; active: number; last_90d: number }[];
  due: Partial<Record<string, { units: number; ok: number; due: number; overdue: number; no_plan: number; unapproved?: number }>>;
  overdue_units: { asset_id: string; label: string; store_code: string; store_name: string; category: string; days_overdue: number | null; status: DueStatus }[];
  recent: { id: string; fault_code: string; asset_label: string; store_code: string; status: FaultStatus; reported_at: string; description: string }[];
  notifications: { unread_24h: number; recipients_24h: number; sent_7d: number };
  /** migration 21: the department the figures are for (null = all equipment departments) and this week's completion */
  category?: string | null;
  week?: { week_start: string; week_end: string; by_category: Partial<Record<string, { units: number; done: number }>> };
}
export const useMaintDashboard = (zone: string | null, enabled = true, category: string | null = null) => useQuery({
  enabled, queryKey: ["maint-dashboard", zone, category],
  // p_category is sent only when a discipline is chosen, so the whole-company view keeps working before migration 21 is applied
  queryFn: () => q<MaintDashboard>(supabase.rpc("maint_dashboard", category ? { p_zone: zone, p_category: category } : { p_zone: zone })),
  refetchInterval: 60_000,
});
