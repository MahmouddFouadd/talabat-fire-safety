/* Equipment search across branches and the complete, paginated history of one unit (migration 38).
   The database decides what each user may find and see (search_equipment / asset_overview / asset_timeline). */
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import type { Asset, DueRow, FaultStatus } from "./types";

/** the function / table is not in the database yet (migration 38 not applied) */
export const isMissing = (e: unknown) => ["PGRST202", "42883", "PGRST205", "42P01"].includes(String((e as { code?: string } | null)?.code ?? ""));

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

/* ── search ── */
export interface SearchParams { store?: string; q?: string; type?: string; dept?: string; active?: "all" | "active" | "inactive" }
export interface SearchRow {
  id: string; store_code: string; store_name: string; store_active: boolean; zone_code: string | null; zone_ar: string | null; zone_en: string | null;
  category: string; dept_ar: string | null; dept_en: string | null; type_code: string; type_ar: string | null; type_en: string | null;
  number: number; label: string; name: string | null; serial_no: string | null; brand: string | null; model: string | null;
  active: boolean; open_faults: number; last_fault_at: string | null; can_history: boolean;
}
export interface SearchPage { total: number; limit: number; offset: number; rows: SearchRow[] }
export const SEARCH_PAGE = 25;

export const useEquipmentSearch = (p: SearchParams, enabled = true) => useInfiniteQuery({
  queryKey: ["equipment-search", p],
  enabled,
  initialPageParam: 0,
  placeholderData: keepPreviousData,
  queryFn: ({ pageParam }) => rpc<SearchPage>("search_equipment", { p: { ...p, limit: SEARCH_PAGE, offset: pageParam } }),
  getNextPageParam: (last) => (last.offset + last.rows.length < last.total ? last.offset + last.rows.length : undefined),
  retry: (n, e) => !isMissing(e) && n < 2,
});

/* ── one unit ── */
export type TimelineKind = "fault" | "maintenance" | "audit" | "checklist" | "transfer";
export interface Overview {
  asset: Asset;
  type: { name_ar: string; name_en: string } | null;
  store: { store_code: string; name: string; zone_code: string | null; zone_ar: string | null; zone_en: string | null } | null;
  technicians: string[];
  stats: { faults: number; open: number; resolved: number; repeats_30d: number; avg_days_between: number | null; avg_resolution_hours: number | null;
    last_fault_at: string | null; repairs: number; periodic: number };
  counts: Record<TimelineKind, number>;
  due: DueRow | null;
}
export const useAssetOverview = (id: string | null | undefined) => useQuery({
  enabled: !!id, queryKey: ["asset-overview", id],
  queryFn: () => rpc<Overview>("asset_overview", { p_asset: id }),
  retry: (n, e) => !isMissing(e) && n < 2,
});

export interface FaultEvent { kind: string; from: FaultStatus | null; to: FaultStatus | null; note: string | null; actor: string; role: string; at: string }
export interface Repair { id: string; kind: "corrective" | "periodic"; notes: string | null; by: string; at: string; photos: string[]; /** the ones taken before the repair (migration 42) */ before?: string[] }
export type TimelineEntry =
  | { kind: "fault"; at: string; rid: string; data: { id: string; code: string; description: string; status: FaultStatus; store_code: string; asset_label: string;
      reporter: string; reported_at: string; assigned_to: string | null; assigned_at: string | null; assigned_by: string | null;
      close_requested_at: string | null; approver: string | null; approved_at: string | null; resolved_at: string | null; resolved_by: string | null;
      resolution_notes: string | null; source_audit_id: string | null; recurring: boolean; gap_days: number | null;
      events: FaultEvent[]; repairs: Repair[]; photos: string[] } }
  | { kind: "maintenance"; at: string; rid: string; data: Repair & { store_code: string } }
  | { kind: "audit"; at: string; rid: string; data: { id: string; condition: "ok" | "problem"; temp: string; digital: string; cleaning: string; notes: string | null;
      by: string; at: string; week_start: string; store_code: string; photos: { temp?: string[]; digital?: string[]; cleaning?: string[] } } }
  | { kind: "checklist"; at: string; rid: string; data: { id: string; code: string; template_ar: string; template_en: string; status: string; result: string | null;
      by: string; at: string; reviewer: string | null; reviewed_at: string | null; fault_id: string | null; store_code: string } }
  | { kind: "transfer"; at: string; rid: string; data: { id: number; from_store: string; to_store: string; from_number: number; to_number: number; reason: string; at: string; by: string | null } };

export type TimelineFilter = "all" | "faults" | "open" | "resolved" | "recurring" | "maintenance" | "audits" | "moves";
const FILTER: Record<TimelineFilter, { kinds?: TimelineKind[]; fault_status?: "open" | "resolved" | "recurring" }> = {
  all: {}, faults: { kinds: ["fault"] }, open: { kinds: ["fault"], fault_status: "open" }, resolved: { kinds: ["fault"], fault_status: "resolved" },
  recurring: { kinds: ["fault"], fault_status: "recurring" }, maintenance: { kinds: ["maintenance"] }, audits: { kinds: ["audit", "checklist"] }, moves: { kinds: ["transfer"] },
};
interface TimelinePage { entries: TimelineEntry[]; has_more: boolean; next: { before_at: string; before_id: string } | null }
export const TIMELINE_PAGE = 20;

export const useAssetTimeline = (id: string | null | undefined, f: TimelineFilter, enabled = true) => useInfiniteQuery({
  enabled: !!id && enabled, queryKey: ["asset-timeline", id, f],
  initialPageParam: null as TimelinePage["next"],
  queryFn: ({ pageParam }) => rpc<TimelinePage>("asset_timeline", { p: { asset: id, limit: TIMELINE_PAGE, ...FILTER[f], ...(pageParam ?? {}) } }),
  getNextPageParam: (last) => (last.has_more ? last.next : undefined),
  retry: (n, e) => !isMissing(e) && n < 2,
});
