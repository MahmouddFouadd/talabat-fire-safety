/* Refrigeration / AC maintenance data access. RLS decides which rows each role receives. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";
import type { Asset, AssetType, ZoneTech } from "./types";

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
