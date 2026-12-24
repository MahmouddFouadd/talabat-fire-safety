/* Moving a unit to another branch (migration 37): the unit keeps its id (QR), its records and their branch. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";

export interface AssetTransfer { id: number; asset_id: string; from_store: string; to_store: string; from_number: number; to_number: number; reason: string; moved_by: string | null; moved_at: string }
const missing = (e: unknown) => ["PGRST202", "42883", "PGRST205", "42P01"].includes(String((e as { code?: string } | null)?.code ?? ""));

/** Where the unit has been, newest first. available = false before migration 37 (no move log, no moving). */
export const useAssetTransfers = (assetId: string | null | undefined) => useQuery({
  enabled: !!assetId, queryKey: ["asset-transfers", assetId],
  queryFn: async (): Promise<{ list: AssetTransfer[]; available: boolean }> => {
    const { data, error } = await supabase.from("asset_transfers").select("*").eq("asset_id", assetId!).order("moved_at", { ascending: false });
    if (error) { if (missing(error)) return { list: [], available: false }; throw error; }
    return { list: data as AssetTransfer[], available: true };
  },
});

export function useTransferAsset() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: async (p: { asset_id: string; to_store: string; number: number | null; reason: string }) => {
      const { data, error } = await supabase.rpc("transfer_asset", { p });
      if (error) throw error;
      return data as { id: string; store_code: string; number: number; label: string };
    },
    onSuccess: () => inv("asset", "asset-history", "asset-overview", "asset-timeline", "equipment-search", "asset-transfers", "assets", "label-data", "maint-due", "maint-dashboard"),
  });
}
