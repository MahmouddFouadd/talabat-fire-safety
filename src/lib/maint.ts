/* Refrigeration / AC maintenance data access. RLS decides which rows each role receives. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";
import type { AppNotification, Asset, AssetFault, AssetHistory, AssetPhoto, AssetType, FaultEventRow, FaultStatus, ZoneTech } from "./types";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}
const TYPE_ORDER: Record<AssetType, number> = { RE: 1, FR: 2, WC: 3, WF: 4, FRESH: 5, AC: 6 };
export const sortAssets = (a: Asset, b: Asset) => a.store_code.localeCompare(b.store_code) || TYPE_ORDER[a.type_code] - TYPE_ORDER[b.type_code] || a.number - b.number;

export const useAssets = (store?: string | null) => useQuery({
  queryKey: ["assets", store ?? "*"],
  queryFn: async () => {
    let b = supabase.from("assets").select("*");
    if (store) b = b.eq("store_code", store);
    return (await q<Asset[]>(b)).sort(sortAssets);
  },
});
export const useAsset = (id: string | null | undefined) => useQuery({
  enabled: !!id, queryKey: ["asset", id], queryFn: () => q<Asset>(supabase.from("assets").select("*").eq("id", id!).single()),
});
export const useZoneTechs = () => useQuery({ queryKey: ["zone-techs"], queryFn: () => q<ZoneTech[]>(supabase.from("zone_technicians").select("*")) });

export function useAssetMutations() {
  const inv = useInvalidate();
  const done = () => inv("assets", "asset", "maint-dashboard");
  return {
    create: useMutation({
      mutationFn: async (rows: { store_code: string; type_code: AssetType; number: number }[]) => { await q(supabase.from("assets").insert(rows)); },
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: async ({ id, ...patch }: { id: string; store_code?: string; number?: number; active?: boolean; notes?: string | null }) => {
        await q(supabase.from("assets").update(patch).eq("id", id));
      },
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: async (id: string) => { await q(supabase.rpc("admin_delete_asset", { p_id: id })); },
      onSuccess: done,
    }),
  };
}

export function useZoneTechMutations() {
  const inv = useInvalidate();
  return {
    add: useMutation({
      mutationFn: async (r: { zone_id: string; staff_id: string; discipline: "refrigeration" | "ac" }) => { await q(supabase.from("zone_technicians").insert(r)); },
      onSuccess: () => inv("zone-techs"),
    }),
    remove: useMutation({
      mutationFn: async (r: { zone_id: string; staff_id: string; discipline: "refrigeration" | "ac" }) => {
        await q(supabase.from("zone_technicians").delete().eq("zone_id", r.zone_id).eq("staff_id", r.staff_id).eq("discipline", r.discipline));
      },
      onSuccess: () => inv("zone-techs"),
    }),
  };
}

/* ── refrigeration faults ── */
export const useFaults = (status?: FaultStatus | "active" | null) => useQuery({
  queryKey: ["faults", status ?? "*"],
  queryFn: async () => {
    let b = supabase.from("asset_faults").select("*").order("reported_at", { ascending: false }).limit(500);
    if (status === "active") b = b.neq("status", "resolved"); else if (status) b = b.eq("status", status);
    return q<AssetFault[]>(b);
  },
  refetchInterval: 60_000,
});
export const useFault = (id: string | null | undefined) => useQuery({
  enabled: !!id, queryKey: ["fault", id],
  queryFn: async () => {
    const [f, ev, ph] = await Promise.all([
      q<AssetFault>(supabase.from("asset_faults").select("*").eq("id", id!).single()),
      q<FaultEventRow[]>(supabase.from("asset_fault_events").select("*").eq("fault_id", id!).order("at")),
      q<AssetPhoto[]>(supabase.from("asset_photos").select("*").eq("record_kind", "fault").eq("record_id", id!)),
    ]);
    return { fault: f, events: ev, photos: ph.map((p) => p.path) };
  },
});
export const useAssetHistory = (id: string | null | undefined) => useQuery({
  enabled: !!id, queryKey: ["asset-history", id], queryFn: () => q<AssetHistory>(supabase.rpc("asset_history", { p_asset: id })),
});

export function useFaultMutations() {
  const inv = useInvalidate();
  const done = () => inv("faults", "fault", "asset-history", "notifications", "maint-dashboard");
  return {
    report: useMutation({
      mutationFn: (p: { client_id: string; asset_id: string; description: string; photos: string[] }) =>
        q<{ id: string; code: string; replayed: boolean }>(supabase.rpc("report_fault", { p })),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: (a: { id: string; status: FaultStatus | null; note: string | null }) =>
        q(supabase.rpc("update_fault", { p_fault: a.id, p_status: a.status, p_note: a.note })),
      onSuccess: done,
    }),
    repair: useMutation({
      mutationFn: (p: { client_id: string; fault_id: string | null; asset_id: string; notes: string; photos: string[] }) =>
        q<{ id: string }>(supabase.rpc("add_repair", { p })),
      onSuccess: done,
    }),
  };
}

/* ── in-app notifications (persistent inbox) ── */
export const useNotifications = (enabled = true) => useQuery({
  enabled, queryKey: ["notifications"], refetchInterval: 60_000, refetchOnWindowFocus: true,
  queryFn: () => q<AppNotification[]>(supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(200)),
});
export function useMarkRead() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (ids: number[] | null) => q<number>(supabase.rpc("mark_notifications_read", { p_ids: ids })),
    onSuccess: () => inv("notifications"),
  });
}
