/* Refrigeration / AC maintenance data access. RLS decides which rows each role receives. */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { fetchAll, useInvalidate } from "./api";
import { cairoDayEnd, cairoDayStart } from "./cairo";
import type { AppNotification, Asset, TechPerformance, AssetFault, AssetHistoryFull, DueRow, MaintenancePlan, WeeklyAchievement, AssetPhoto, AssetType, FaultEventRow, FaultStatus, ZoneTech } from "./types";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}
/** the built-in types keep their familiar order; any other type (from the catalog) follows, by department then code */
const TYPE_ORDER: Record<AssetType, number> = { RE: 1, FR: 2, WC: 3, WF: 4, FRESH: 5, AC: 6 };
const typeRank = (t: AssetType) => TYPE_ORDER[t] ?? 100;
export const sortAssets = (a: Asset, b: Asset) => a.store_code.localeCompare(b.store_code) || typeRank(a.type_code) - typeRank(b.type_code)
  || a.category.localeCompare(b.category) || a.type_code.localeCompare(b.type_code) || a.number - b.number;

export const useAssets = (store?: string | null) => useQuery({
  queryKey: ["assets", store ?? "*"],
  // every row: one request is cut at 1000 rows without a word
  queryFn: async () => (await fetchAll<Asset>((a, z) => {
    let b = supabase.from("assets").select("*").order("id").range(a, z);
    if (store) b = b.eq("store_code", store);
    return b;
  })).sort(sortAssets),
});
export const useAsset = (id: string | null | undefined) => useQuery({
  enabled: !!id, queryKey: ["asset", id], queryFn: () => q<Asset>(supabase.from("assets").select("*").eq("id", id!).single()),
});
/** The branch a unit is in now: its photos must be saved under it, also for a fault reported before the unit moved. */
export const currentStore = async (id: string) => (await q<{ store_code: string }>(supabase.from("assets").select("store_code").eq("id", id).single())).store_code;
export const useZoneTechs = () => useQuery({ queryKey: ["zone-techs"], queryFn: () => q<ZoneTech[]>(supabase.from("zone_technicians").select("*")) });

export function useAssetMutations() {
  const inv = useInvalidate();
  const done = () => inv("assets", "asset", "equipment-search", "asset-overview", "maint-dashboard", "label-data");
  return {
    create: useMutation({
      mutationFn: async (rows: { store_code: string; type_code: AssetType; number: number }[]) => { await q(supabase.from("assets").insert(rows)); },
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: async ({ id, ...patch }: { id: string; store_code?: string; number?: number; active?: boolean; notes?: string | null; name?: string | null;
        brand?: string | null; model?: string | null; serial_no?: string | null; install_date?: string | null; specs?: Record<string, string> }) => {
        // RLS answers a refused update with zero rows and no error
        const rows = await q<{ id: string }[]>(supabase.from("assets").update(patch).eq("id", id).select("id"));
        if (!rows.length) throw new Error("NOT_AUTHORIZED");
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
      mutationFn: async (r: { zone_id: string; staff_id: string; discipline: string }) => { await q(supabase.from("zone_technicians").insert(r)); },
      onSuccess: () => inv("zone-techs"),
    }),
    remove: useMutation({
      mutationFn: async (r: { zone_id: string; staff_id: string; discipline: string }) => {
        await q(supabase.from("zone_technicians").delete().eq("zone_id", r.zone_id).eq("staff_id", r.staff_id).eq("discipline", r.discipline));
      },
      onSuccess: () => inv("zone-techs"),
    }),
  };
}

/* ── refrigeration faults ── */
export interface FaultFilter { status?: FaultStatus | "active" | null; store?: string | null; zone?: string | null; asset?: string | null; type?: string | null;
  /** the equipment types of one department (from the catalog); an empty list matches nothing */
  types?: string[] | null; from?: string | null; to?: string | null;
  /** resolved by this technician, closed between rfrom and rto (Cairo days) — the performance page links here */
  by?: string | null; rfrom?: string | null; rto?: string | null;
  /** only what the home cards count: not closed yet, or reported / closed in the last 61 days (repeated faults look 60 days back) */
  recent?: boolean }
export const FAULT_PAGE = 50;
function faultQuery(f: FaultFilter) {
  let b = supabase.from("asset_faults").select("*", { count: "exact" }).order("reported_at", { ascending: false }).order("id");
  if (f.status === "active") b = b.neq("status", "resolved"); else if (f.status) b = b.eq("status", f.status);
  if (f.store) b = b.eq("store_code", f.store);
  if (f.zone) b = b.eq("zone_id", f.zone);
  if (f.asset) b = b.eq("asset_id", f.asset);
  if (f.type) b = b.eq("type_code", f.type);
  if (f.types) b = b.in("type_code", f.types.length ? f.types : ["-"]);
  if (f.from) b = b.gte("reported_at", cairoDayStart(f.from));
  if (f.to) b = b.lt("reported_at", cairoDayEnd(f.to));
  if (f.by) b = b.eq("resolved_by", f.by);
  if (f.rfrom) b = b.gte("resolved_at", cairoDayStart(f.rfrom));
  if (f.rto) b = b.lt("resolved_at", cairoDayEnd(f.rto));
  if (f.recent) { const since = new Date(Date.now() - 61 * 86400_000).toISOString(); b = b.or(`status.neq.resolved,reported_at.gte.${since},resolved_at.gte.${since}`); }
  return b;
}
/** Every matching fault, read in pages (counts, exports). */
export const fetchFaults = (f: FaultFilter) => fetchAll<AssetFault>((a, z) => faultQuery(f).range(a, z));
/** Faults for a list, a page at a time. */
export const useFaultPages = (f: FaultFilter, enabled = true) => useInfiniteQuery({
  enabled, queryKey: ["faults", "pages", f], initialPageParam: 0, refetchInterval: 60_000,
  queryFn: async ({ pageParam }) => {
    const { data, error, count } = await faultQuery(f).range(pageParam, pageParam + FAULT_PAGE - 1);
    if (error) throw error;
    return { rows: data as AssetFault[], count };
  },
  getNextPageParam: (last, pages) => (last.rows.length === FAULT_PAGE && pages.length * FAULT_PAGE !== last.count ? pages.length * FAULT_PAGE : undefined),
});
export const useFaults = (f: FaultFilter = {}, enabled = true) => useQuery({
  enabled, queryKey: ["faults", f], queryFn: () => fetchFaults(f),
  refetchInterval: 60_000,
});
export interface FaultRepair { id: string; performer_name: string | null; performed_at: string; notes: string | null }
export const useFault = (id: string | null | undefined) => useQuery({
  enabled: !!id, queryKey: ["fault", id],
  queryFn: async () => {
    const [f, ev, ph, rep] = await Promise.all([
      q<AssetFault>(supabase.from("asset_faults").select("*").eq("id", id!).single()),
      q<FaultEventRow[]>(supabase.from("asset_fault_events").select("*").eq("fault_id", id!).order("at")),
      q<AssetPhoto[]>(supabase.from("asset_photos").select("*").eq("record_kind", "fault").eq("record_id", id!)),
      q<FaultRepair[]>(supabase.from("asset_maintenance").select("id, performer_name, performed_at, notes").eq("fault_id", id!).order("performed_at")),
    ]);
    const rph = rep.length ? await q<AssetPhoto[]>(supabase.from("asset_photos").select("*").eq("record_kind", "maintenance").in("record_id", rep.map((r) => r.id))) : [];
    return { fault: f, events: ev, photos: ph.map((p) => p.path), repairs: rep.map((r) => ({ ...r, photos: rph.filter((p) => p.record_id === r.id).map((p) => p.path), before: rph.filter((p) => p.record_id === r.id && p.slot === "before").map((p) => p.path) })) };
  },
});
export const useAssetHistory = (id: string | null | undefined) => useQuery({
  enabled: !!id, queryKey: ["asset-history", id], queryFn: () => q<AssetHistoryFull>(supabase.rpc("asset_history_full", { p_asset: id })),
});

export function useFaultMutations() {
  const inv = useInvalidate();
  const done = () => inv("faults", "fault", "asset-history", "asset-overview", "asset-timeline", "equipment-search", "notifications", "maint-dashboard");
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
    reviewClose: useMutation({
      mutationFn: (a: { id: string; decision: "approve" | "return"; note: string | null }) =>
        q(supabase.rpc("review_fault_close", { p_fault: a.id, p_decision: a.decision, p_note: a.note })),
      onSuccess: done,
    }),
    repair: useMutation({
      mutationFn: (p: { client_id: string; fault_id: string | null; asset_id: string; notes: string; photos: string[]; before_photos?: string[] }) =>
        q<{ id: string; replayed?: boolean }>(supabase.rpc("add_repair", { p })),
      onSuccess: done,
    }),
  };
}

/* ── in-app notifications (persistent inbox) ── */
/** The caller's own inbox. Filtered by recipient explicitly: an admin may read everyone's (delivery monitor). */
export const useNotifications = (staffId: string | null | undefined, limit = 200) => useQuery({
  enabled: !!staffId, queryKey: limit === 200 ? ["notifications", staffId] : ["notifications", staffId, limit], placeholderData: limit === 200 ? undefined : keepPreviousData, refetchInterval: 60_000, refetchOnWindowFocus: true,
  queryFn: () => q<AppNotification[]>(supabase.from("notifications").select("*").eq("recipient_id", staffId!).order("created_at", { ascending: false }).limit(limit)),
});
export interface NotificationOverview { recipient_id: string; recipient_name: string; recipient_role: string; recipient_active: boolean; total: number; unread: number; unread_over_24h: number; last_at: string | null; last_read_at: string | null; }
export const useNotificationOverview = (days: number) => useQuery({
  queryKey: ["notif-overview", days], queryFn: () => q<NotificationOverview[]>(supabase.rpc("notification_overview", { p_days: days })),
});
export const NOTIF_PAGE = 100;
/** Admin: everyone's notifications of the last N days (the same period as the overview), a page at a time. */
export const useAllNotifications = (recipient: string | null, days: number) => useInfiniteQuery({
  queryKey: ["notif-all", recipient ?? "*", days], initialPageParam: 0,
  queryFn: ({ pageParam }) => {
    let b = supabase.from("notifications").select("*").gte("created_at", new Date(Date.now() - days * 86400_000).toISOString())
      .order("created_at", { ascending: false }).order("id", { ascending: false }).range(pageParam, pageParam + NOTIF_PAGE - 1);
    if (recipient) b = b.eq("recipient_id", recipient);
    return q<(AppNotification & { recipient_id: string })[]>(b);
  },
  getNextPageParam: (last, pages) => (last.length === NOTIF_PAGE ? pages.length * NOTIF_PAGE : undefined),
});
export function useMarkRead(onError: (e: unknown) => void) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (ids: number[] | null) => q<number>(supabase.rpc("mark_notifications_read", { p_ids: ids })),
    networkMode: "always",   // without internet: say so at once instead of waiting silently
    onSuccess: () => inv("notifications"),
    onError,                 // here, not in mutate(): a tapped row leaves the page before the answer comes
  });
}

/* ── audits, AC periodic maintenance, preventive plans ── */
export const useDue = (category: string | null) => useQuery({
  queryKey: ["maint-due", category ?? "*"], queryFn: () => fetchAll<DueRow>((a, z) => supabase.rpc("maintenance_due", { p_category: category }).order("asset_id").range(a, z)),
});
export const usePlans = () => useQuery({ queryKey: ["maint-plans"], queryFn: () => q<MaintenancePlan[]>(supabase.from("maintenance_plans").select("*")) });
export interface AuditPayload {
  client_id: string; asset_id: string; condition: "ok" | "problem"; temp_reading: string; digital_reading: string; cleaning_notes: string; notes: string | null;
  temp_photos: string[]; digital_photos: string[]; cleaning_photos: string[];
}
export function useServiceMutations() {
  const inv = useInvalidate();
  const done = () => inv("asset-history", "asset-overview", "asset-timeline", "maint-due", "maint-dashboard", "weekly");
  return {
    audit: useMutation({ mutationFn: (p: AuditPayload) => q<{ id: string; replayed: boolean }>(supabase.rpc("submit_asset_audit", { p })), onSuccess: done }),
    periodic: useMutation({
      mutationFn: (p: { client_id: string; asset_id: string; notes: string | null; photos: string[] }) => q<{ id: string; replayed?: boolean }>(supabase.rpc("add_periodic_maintenance", { p })),
      onSuccess: done,
    }),
  };
}

/* ── weekly achievement (Saturday → Friday, Cairo) ── */
export const useWeekly = (week: string | null) => useQuery({
  queryKey: ["weekly", week ?? "current"], queryFn: () => q<WeeklyAchievement>(supabase.rpc("weekly_achievement", { p_week: week })),
});
export function useCaptureWeeks() {
  const inv = useInvalidate();
  return useMutation({ mutationFn: () => q<number>(supabase.rpc("capture_weekly_snapshots", {})), onSuccess: (n) => { if (n) inv("weekly"); } });
}

/** Admin: per-technician fault and service figures for [from, to] (Cairo days), optionally one section. */
export const useTechPerformance = (from: string, to: string, category: string | null) => useQuery({
  queryKey: ["tech-performance", from, to, category],
  queryFn: () => q<TechPerformance>(supabase.rpc("tech_performance", { p_from: from, p_to: to, p_category: category })),
});
