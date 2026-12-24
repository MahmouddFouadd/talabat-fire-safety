import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { reportSessionExpired } from "./auth";
import type { QtyChange } from "./quantities";
import type { InspectionItem, StoreItem, AuditRow, Dashboard, EquipmentType, Inspection, Issue, IssueStatus, Staff, Store, StoreEquipment, StoreStatusRow, Zone } from "./types";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown; count?: number | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}

export const PAGE = 25;

export const useZones = () => useQuery({ queryKey: ["zones"], queryFn: () => q<Zone[]>(supabase.from("zones").select("*").order("sort").order("code")) });
export const useStaff = (enabled = true) => useQuery({ enabled, queryKey: ["staff"], queryFn: () => q<Staff[]>(supabase.from("staff").select("*").order("role").order("full_name")) });
export const useStoreStatus = () => useQuery({ queryKey: ["store-status"], queryFn: () => q<StoreStatusRow[]>(supabase.from("v_store_status").select("*").order("store_code")) });
export const useStores = () => useQuery({ queryKey: ["stores"], queryFn: () => q<Store[]>(supabase.from("stores").select("*").order("store_code")) });
// every row: a list cut at 1000 rows would show the missing quantities as 0
export const useStoreEquipment = () => useQuery({ queryKey: ["store-equipment"], queryFn: () => fetchAll<StoreEquipment>((a, z) => supabase.from("store_equipment").select("*").order("store_code").range(a, z)) });
export const useStoreItems = () => useQuery({ queryKey: ["store-items"], queryFn: () => fetchAll<StoreItem>((a, z) => supabase.from("store_items").select("store_code,type_code,qty").order("store_code").order("type_code").range(a, z)) });
export async function fetchInspectionItems(ids: string[]) {
  const out: InspectionItem[] = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...await fetchAll<InspectionItem>((a, z) => supabase.from("inspection_items").select("*").in("inspection_id", ids.slice(i, i + 100)).order("inspection_id").order("type_code").range(a, z)));
  return out;
}
export const useInspectionItems = (ids: string[]) => useQuery({ enabled: ids.length > 0, queryKey: ["inspection-items", ids.join(",")], queryFn: () => fetchInspectionItems(ids) });
/** Reads every row (PostgREST returns at most 1000 rows per request, so a plain .limit(50000) is silently cut). */
export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, pageSize = 1000, max = 200_000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += pageSize) {
    const page = await q<T[]>(build(from, from + pageSize - 1));
    out.push(...page);
    if (page.length < pageSize) break;
  }
  return out;
}
/** Writes an audit row for actions that happen only in the browser (exports). Admin-only on the server.
    Throws when the row was not written: call it before the download, so no export leaves without a trace. */
export async function logEvent(action: "export_csv" | "export_backup", detail: Record<string, unknown>) {
  await rpc("log_event", { p_action: action, p_detail: detail });
}
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>) { const { data, error } = await supabase.rpc(fn, args); if (error) throw error; return data as T; }
export const useEquipmentTypes = () => useQuery({ queryKey: ["equipment-types"], queryFn: () => q<EquipmentType[]>(supabase.from("equipment_types").select("*").order("sort").order("code")) });
export const useSettings = () => useQuery({
  queryKey: ["settings"],
  queryFn: async () => Object.fromEntries((await q<{ key: string; value: unknown }[]>(supabase.from("app_settings").select("key,value"))).map((r) => [r.key, r.value])) as Record<string, unknown>,
});
export const usePublicSettings = () => useQuery({ queryKey: ["public-settings"], queryFn: () => q<Record<string, string>>(supabase.rpc("public_settings")), staleTime: 3_600_000 });
export const useDashboard = (zone: string | null, enabled = true) => useQuery({ enabled, queryKey: ["dashboard", zone], queryFn: () => q<Dashboard>(supabase.rpc("dashboard_summary", { p_zone: zone })) });

export interface InspectionFilter { page: number; store?: string; /** "1": store is the full code, not a part of one */ exact?: string; tech?: string; zone?: string; status?: string; from?: string; to?: string; }
export const useInspections = (f: InspectionFilter) => useQuery({
  queryKey: ["inspections", f], placeholderData: keepPreviousData,
  queryFn: async () => {
    let b = supabase.from("inspections").select("*", { count: "exact" }).order("submitted_at", { ascending: false }).range(f.page * PAGE, f.page * PAGE + PAGE - 1);
    if (f.store) b = f.exact ? b.eq("store_code", f.store) : b.ilike("store_code", `%${f.store}%`);
    if (f.tech) b = b.eq("tech_id", f.tech);
    if (f.zone) b = b.eq("zone_snapshot", f.zone);
    if (f.status) b = b.eq("overall_status", f.status);
    if (f.from) b = b.gte("inspection_date", f.from);
    if (f.to) b = b.lte("inspection_date", f.to);
    const { data, error, count } = await b;
    if (error) throw error;
    return { rows: data as Inspection[], count: count ?? 0 };
  },
});
export const useInspection = (id: string | null) => useQuery({ enabled: !!id, queryKey: ["inspection", id], queryFn: () => q<Inspection>(supabase.from("inspections").select("*").eq("id", id!).single()) });
export const useLatestPerStore = () => useQuery({
  queryKey: ["latest-per-store"],
  queryFn: async () => {
    // latest inspection per store (≤ 1 per store per week → at most stores × weeks rows in the window)
    const since = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
    const rows = await fetchAll<Inspection>((a, z) => supabase.from("inspections").select("*").gte("inspection_date", since).order("submitted_at", { ascending: false }).order("id").range(a, z));
    const seen = new Map<string, Inspection>();
    rows.forEach((r) => { if (!seen.has(r.store_code)) seen.set(r.store_code, r); });
    return [...seen.values()];
  },
});

export interface IssueFilter { status?: string; priority?: string; zone?: string; store?: string; equipment?: string; page: number; }
export const useIssues = (f: IssueFilter) => useQuery({
  queryKey: ["issues", f], placeholderData: keepPreviousData,
  queryFn: async () => {
    let b = supabase.from("issues").select("*, stores!inner(name, zone_id)", { count: "exact" })
      .order("status").order("priority").order("created_at", { ascending: false }).range(f.page * PAGE, f.page * PAGE + PAGE - 1);
    if (f.status === "active") b = b.not("status", "in", "(resolved,closed)");
    else if (f.status === "done") b = b.in("status", ["resolved", "closed"]);
    else if (f.status) b = b.eq("status", f.status);
    if (f.priority) b = b.eq("priority", f.priority);
    if (f.zone) b = b.eq("stores.zone_id", f.zone);
    if (f.store) b = b.eq("store_code", f.store);
    if (f.equipment) b = b.eq("equipment", f.equipment);
    const { data, error, count } = await b;
    if (error) throw error;
    return { rows: data as (Issue & { stores: { name: string; zone_id: string } })[], count: count ?? 0 };
  },
});
export const useIssueEvents = (id: string | null) => useQuery({
  enabled: !!id, queryKey: ["issue-events", id],
  queryFn: () => q<{ id: number; from_status: IssueStatus | null; to_status: IssueStatus; note: string | null; actor_id: string | null; at: string }[]>(
    supabase.from("issue_events").select("*").eq("issue_id", id!).order("at")),
});

export const useAudit = (page: number, entity: string, actor = "", store = "") => useQuery({
  queryKey: ["audit", page, entity, actor, store], placeholderData: keepPreviousData,
  queryFn: async () => {
    let b = supabase.from("audit_logs").select("*", { count: "exact" }).order("at", { ascending: false }).range(page * 50, page * 50 + 49);
    if (entity) b = b.eq("entity", entity);
    if (actor) b = b.eq("actor_staff", actor);
    // before migration 41 the branch was kept in entity_id
    if (store) b = b.or(`store_code.eq.${store},entity_id.eq.${store}`);
    const { data, error, count } = await b;
    if (error) throw error;
    return { rows: data as AuditRow[], count: count ?? 0 };
  },
});

/* ── mutations ── */
export function useInvalidate() {
  const qc = useQueryClient();
  // whom a team may add depends on the users and their zones
  return (...keys: string[]) => Promise.all((keys.some((k) => k === "staff" || k === "zone-techs") ? [...keys, "team-people"] : keys).map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

/** Saves a branch and only the quantities the person changed, in one step (migration 40): a failure leaves nothing half saved. */
export function useSaveStore() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: ({ isNew, store, changes }: { isNew: boolean; store: Partial<Store> & { store_code: string }; changes: QtyChange[] }) =>
      rpc("admin_save_store", { p_store: store, p_is_new: isNew, p_changes: changes }),
    networkMode: "always",   // without internet it fails at once; by default it would wait silently and save later, even after Cancel
    // also after an error (not awaited, the message must not wait): the answer may have been lost after the save, or someone else changed the numbers
    onSettled: (_d, error) => { const done = inv("stores", "store-status", "store-equipment", "dashboard"); return error ? undefined : done; },
  });
}

export function useUpdateIssue() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: async (a: { id: string; status: IssueStatus; assigned?: string | null; note?: string | null }) => {
      await q(supabase.rpc("update_issue", { p_issue: a.id, p_status: a.status, p_assigned: a.assigned ?? null, p_note: a.note ?? null }));
    },
    onSuccess: () => inv("issues", "issue-events", "dashboard", "store-status"),
  });
}

/** Returns a valid access token, renewing it first when it is expired or about to expire. */
async function freshAccessToken(force = false): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  if (!s) return null;
  const expiresSoon = (s.expires_at ?? 0) * 1000 - Date.now() < 60_000;
  if (!force && !expiresSoon) return s.access_token;
  const { data: r, error } = await supabase.auth.refreshSession();
  if (error || !r.session) {
    // A network failure is not an expired session — only give up on a real auth rejection.
    if (error && /fetch|network|timed? ?out|abort/i.test(error.message ?? "")) throw new Error("NETWORK");
    return null;
  }
  return r.session.access_token;
}

async function readFnError(error: unknown): Promise<{ status: number; code: string; detail?: string }> {
  const res = (error as { context?: Response }).context;
  if (!(res instanceof Response)) {
    const name = (error as { name?: string }).name ?? "";
    return { status: 0, code: name === "FunctionsFetchError" ? "NETWORK" : "UNKNOWN", detail: (error as Error).message };
  }
  let body: Record<string, unknown> = {};
  try { body = await res.clone().json(); } catch { /* not JSON */ }
  // our function returns {error}; the Supabase gateway returns {code, message} / {msg} (e.g. "Invalid JWT")
  const code = typeof body.error === "string" ? body.error : "";
  const detail = [body.detail, body.message, body.msg].find((v) => typeof v === "string") as string | undefined;
  return { status: res.status, code: code || (res.status === 401 ? "NOT_AUTHENTICATED" : `HTTP_${res.status}`), detail };
}

export async function adminUsers(body: Record<string, unknown>) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await freshAccessToken(attempt > 0);
    if (!token) { reportSessionExpired(); throw new Error("SESSION_EXPIRED"); }
    const { data, error } = await supabase.functions.invoke("admin-users", { body, headers: { Authorization: `Bearer ${token}` } });
    if (!error) return data;
    const e = await readFnError(error);
    if (e.status === 401 && attempt === 0) continue;          // token rejected → renew once and retry
    if (e.status === 401) { reportSessionExpired(); throw new Error("SESSION_EXPIRED"); }
    throw Object.assign(new Error(e.code), { detail: e.detail, status: e.status });
  }
  throw new Error("SESSION_EXPIRED");
}
