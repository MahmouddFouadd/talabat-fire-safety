/* Flexible checklist audits (migration 24): templates, audits, review. RLS decides which rows each role receives;
   every write goes through a checked database function. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}

export * from "./auditRules";
import type { AuditEvent, AuditResult, AuditStatus, AuditTemplate, ChecklistAudit } from "./auditRules";

export interface AuditFilter { status?: AuditStatus | null; store?: string | null; asset?: string | null; mine?: string | null; category?: string | null; zone?: string | null }
export const useChecklistAudits = (f: AuditFilter = {}) => useQuery({
  queryKey: ["checklist-audits", f],
  queryFn: async () => {
    let b = supabase.from("checklist_audits").select("*").order("updated_at", { ascending: false }).limit(300);
    if (f.status) b = b.eq("status", f.status);
    if (f.store) b = b.eq("store_code", f.store);
    if (f.zone) b = b.eq("zone_id", f.zone);
    if (f.category) b = b.eq("category", f.category);
    if (f.asset) b = b.eq("asset_id", f.asset);
    if (f.mine) b = b.eq("performed_by", f.mine);
    return q<ChecklistAudit[]>(b);
  },
});
export const useChecklistAudit = (id: string | null | undefined) => useQuery({
  enabled: !!id, queryKey: ["checklist-audit", id],
  queryFn: async () => {
    const [a, ev] = await Promise.all([
      q<ChecklistAudit>(supabase.from("checklist_audits").select("*").eq("id", id!).single()),
      q<AuditEvent[]>(supabase.from("checklist_audit_events").select("*").eq("audit_id", id!).order("at")),
    ]);
    return { audit: a, events: ev };
  },
});
export const useAuditTemplates = () => useQuery({
  queryKey: ["audit-templates"],
  queryFn: async () => {
    const l = await q<AuditTemplate[]>(supabase.from("audit_templates").select("*, audit_template_items(*)").order("sort").order("name_ar"));
    l.forEach((t) => t.audit_template_items?.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)));
    return l;
  },
});

export interface SaveAuditPayload {
  client_id: string; id?: string | null; template_id?: string; asset_id?: string; related_fault_id?: string | null;
  answers: { item_id: string; value: string | null; note: string | null; photos: string[] }[]; notes: string | null;
  submit: boolean; create_fault?: boolean; fault_description?: string | null;
}
export interface SaveAuditResult { id: string; code: string; status: AuditStatus; result: AuditResult | null; fault_id: string | null; fault_code?: string | null; replayed: boolean }

export function useAuditMutations() {
  const inv = useInvalidate();
  const done = () => inv("checklist-audits", "checklist-audit", "asset-history", "asset-overview", "asset-timeline", "faults", "notifications", "maint-dashboard");
  return {
    save: useMutation({ mutationFn: (p: SaveAuditPayload) => q<SaveAuditResult>(supabase.rpc("save_checklist_audit", { p })), onSuccess: done }),
    review: useMutation({
      mutationFn: (a: { id: string; decision: "approve" | "return"; note: string | null }) =>
        q<{ id: string; status: AuditStatus }>(supabase.rpc("review_checklist_audit", { p_id: a.id, p_decision: a.decision, p_note: a.note })),
      onSuccess: done,
    }),
  };
}

export function useTemplateMutations() {
  const inv = useInvalidate();
  const done = () => inv("audit-templates");
  return {
    save: useMutation({ mutationFn: (p: Record<string, unknown>) => q<string>(supabase.rpc("save_audit_template", { p })), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: string) => q(supabase.rpc("delete_audit_template", { p_id: id })), onSuccess: done }),
  };
}

export function useResetSettings() {
  const inv = useInvalidate();
  return useMutation({ mutationFn: (keys: string[] | null) => q<number>(supabase.rpc("admin_reset_settings", { p_keys: keys })), onSuccess: () => inv("settings", "public-settings") });
}

/** item photos are stored with slot 'q' + item id without dashes */
export const photoSlot = (itemId: string) => `q${itemId.replace(/-/g, "")}`;
