/* Admin-controlled roles, permissions and scopes (migration 33).
   The app only decides which screens and buttons to show; the database checks every read and write. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useAuth } from "./auth";
import { fetchAll, useInvalidate } from "./api";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}

export type Effect = "allow" | "deny";
export type ScopeKind = "dept" | "type" | "zone" | "store" | "asset" | "mode" | "team";
export interface Permission { code: string; category: string; name_ar: string; name_en: string; scoped: boolean; grantable: boolean; sensitive: boolean; sort: number }
export interface AccessRole { id: string; code: string; name_ar: string; name_en: string; description: string | null; system_role: string | null; active: boolean; created_at: string; updated_at: string }
export interface RolePermission { role_id: string; permission: string; effect: Effect }
export interface Scope { kind: ScopeKind; value: string; effect: Effect }
export interface RoleScope extends Scope { id: number; role_id: string }
export interface StaffRole { staff_id: string; role_id: string; created_at: string }
export interface StaffPermission { staff_id: string; permission: string; effect: Effect; note: string | null }
export interface StaffScope extends Scope { id: number; staff_id: string; permission: string | null }
export interface MyAccess { role: string; perms: string[]; dynamic: boolean }
export interface PreviewPerm {
  code: string; category: string; name_ar: string; name_en: string; scoped: boolean; grantable: boolean; builtin: boolean;
  user: { effect: Effect; note: string | null } | null; user_scope: Scope[];
  roles: { name_ar: string; name_en: string; active: boolean; effect: Effect; scope: Scope[] }[];
  effective: "allow" | "deny" | "none" | "inactive";
}
export interface AccessPreview { staff: { id: string; full_name: string; role: string; active: boolean }; roles: { id: string; code: string; name_ar: string; name_en: string; active: boolean }[]; limits: Scope[]; permissions: PreviewPerm[] }
export interface AccessCheck { allowed: boolean | null; reason: "admin" | "inactive" | "user_deny" | "role_deny" | "outside_limits" | "role" | "user_allow" | "builtin" | "missing"; role?: string;
  /** with migration 41 */ role_en?: string }
export interface HistoryRow { id: number; at: string; actor: string; action: string; entity: string; entity_id: string | null; detail: Record<string, unknown> | null }

/** What the built-in roles can do (same list as public._legacy_perms); used before migration 33 is applied. */
export const BUILTIN_PERMS: Record<string, string[]> = {
  branch_manager: ["equipment.view", "equipment.history", "faults.view", "faults.report", "audits.view", "photos.view", "photos.upload"],
  refrigeration_tech: ["equipment.view", "equipment.history", "faults.view", "faults.receive", "faults.update", "faults.repair", "maintenance.view", "audits.view", "audits.perform", "photos.view", "photos.upload"],
  ac_tech: ["equipment.view", "equipment.history", "faults.view", "faults.receive", "faults.update", "faults.repair", "maintenance.view", "maintenance.perform", "audits.view", "audits.perform", "photos.view", "photos.upload"],
  maintenance_manager: ["equipment.view", "equipment.history", "faults.view", "faults.update", "faults.assign", "faults.close", "faults.reopen", "maintenance.view", "audits.view", "audits.approve", "photos.view", "photos.upload", "reports.performance", "team.view"],
  technician: [],
  custom: [],
};
const missing = (e: unknown) => ["PGRST202", "42883", "PGRST205", "42P01"].includes(String((e as { code?: string } | null)?.code ?? ""));

/** The signed-in user's permissions. Falls back to the built-in list when the database has no migration 33 yet. */
export function useMyAccess() {
  const { staff } = useAuth();
  return useQuery({
    enabled: !!staff, queryKey: ["my-access", staff?.id], staleTime: 60_000,
    queryFn: async (): Promise<MyAccess> => {
      try { return await q<MyAccess>(supabase.rpc("my_access")); }
      catch (e) { if (missing(e)) return { role: staff!.role, perms: BUILTIN_PERMS[staff!.role] ?? [], dynamic: false }; throw e; }
    },
  });
}

/** can("faults.report") → show the screen / button. The main admin can do everything. */
export function useCan() {
  const { staff } = useAuth();
  const a = useMyAccess();
  const perms = new Set(a.data?.perms ?? (staff ? BUILTIN_PERMS[staff.role] ?? [] : []));
  return Object.assign((p: string) => staff?.role === "admin" || perms.has(p), { loading: a.isLoading });
}

/** What a built-in technician may do with the units of their own department: everything the department needs,
    unless the admin denied it (a permission the role has built in but my_access no longer lists). */
export const notDenied = (role: string | undefined, can: (p: string) => boolean, p: string) => can(p) || !(BUILTIN_PERMS[role ?? ""] ?? []).includes(p);

// ── admin ─────────────────────────────────────────────────────────────
export const usePermissions = () => useQuery({ queryKey: ["permissions"], staleTime: 300_000,
  queryFn: () => q<Permission[]>(supabase.from("permissions").select("*").order("sort")) });
export const useAccessRoles = () => useQuery({ queryKey: ["access-roles"],
  queryFn: () => q<AccessRole[]>(supabase.from("access_roles").select("*").order("system_role", { nullsFirst: false }).order("name_ar")) });
export const useRolePermissions = () => useQuery({ queryKey: ["role-permissions"],
  // every row: the role editor saves the full list back, so a list cut at 1000 rows would remove permissions
  queryFn: () => fetchAll<RolePermission>((a, z) => supabase.from("role_permissions").select("*").order("role_id").order("permission").range(a, z)) });
export const useRoleScopes = () => useQuery({ queryKey: ["role-scopes"], queryFn: () => fetchAll<RoleScope>((a, z) => supabase.from("role_scopes").select("*").order("id").range(a, z)) });
export const useStaffRoles = () => useQuery({ queryKey: ["staff-roles"], queryFn: () => fetchAll<StaffRole>((a, z) => supabase.from("staff_roles").select("*").order("staff_id").order("role_id").range(a, z)) });
export const useStaffOverrides = (staffId: string | null) => useQuery({
  enabled: !!staffId, queryKey: ["staff-overrides", staffId],
  queryFn: async () => ({
    permissions: await q<StaffPermission[]>(supabase.from("staff_permissions").select("*").eq("staff_id", staffId!)),
    scopes: await q<StaffScope[]>(supabase.from("staff_scopes").select("*").eq("staff_id", staffId!).order("id")),
  }),
});
export const useAccessPreview = (staffId: string | null) => useQuery({ enabled: !!staffId, queryKey: ["access-preview", staffId],
  queryFn: () => q<AccessPreview>(supabase.rpc("access_preview", { p_staff: staffId })) });
export const useAccessHistory = (staffId: string | null, roleId: string | null) => useQuery({ queryKey: ["access-history", staffId, roleId],
  queryFn: () => q<HistoryRow[]>(supabase.rpc("access_history", { p_staff: staffId, p_role: roleId, p_limit: 200 })) });
export const accessCheck = (a: { staff: string; perm: string; store: string | null; dept: string | null }) =>
  q<AccessCheck>(supabase.rpc("access_check", { p_staff: a.staff, p_perm: a.perm, p_store: a.store, p_dept: a.dept, p_type: null }));

export interface RoleInput { id?: string; code: string; name_ar: string; name_en: string; description: string; active: boolean; permissions: { code: string; effect: Effect }[]; scopes: Scope[]; reason: string;
  /** the role as the form was opened (migration 41 refuses a save over somebody else's change) */
  base?: { updated_at: string; permissions: { code: string; effect: Effect }[]; scopes: Scope[] } }
export interface StaffAccessInput { staff_id: string; roles: string[]; permissions: { code: string; effect: Effect; note?: string | null }[]; scopes: (Scope & { permission: string | null })[]; reason: string;
  base?: { roles: string[]; permissions: { code: string; effect: Effect }[]; scopes: (Scope & { permission: string | null })[] } }
export function useAccessMutations() {
  const inv = useInvalidate();
  // awaited: the form closes when the lists are new, so opening it again never starts from the old copy
  const all = () => inv("access-roles", "role-permissions", "role-scopes", "staff-roles", "staff-overrides", "access-preview", "access-history", "my-access");
  const stale = async (e: unknown) => { if (String((e as Error)?.message).startsWith("ACCESS_CHANGED")) await all(); };   // show the new state behind the form
  return {
    saveRole: useMutation({ mutationFn: (p: RoleInput) => q<{ id: string; code: string }>(supabase.rpc("save_access_role", { p })), onSuccess: all, onError: stale }),
    setStaffAccess: useMutation({ mutationFn: (p: StaffAccessInput) => q(supabase.rpc("set_staff_access", { p })), onSuccess: all, onError: stale }),
  };
}

// ── fault assignment ──────────────────────────────────────────────────
export const useEligibleAssignees = (faultId: string | null) => useQuery({ enabled: !!faultId, queryKey: ["eligible-assignees", faultId],
  queryFn: () => q<{ staff_id: string; full_name: string; role: string }[]>(supabase.rpc("eligible_assignees", { p_fault: faultId })) });
export function useAssignFault() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (a: { fault: string; staff: string | null; note: string | null }) =>
      q<{ id: string; changed: boolean }>(supabase.rpc("assign_fault", { p_fault: a.fault, p_staff: a.staff, p_note: a.note })),
    onSuccess: () => { inv("fault"); inv("faults"); inv("eligible-assignees"); inv("asset-timeline"); inv("asset-overview"); inv("asset-history"); },
  });
}
