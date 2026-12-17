/* Flexible checklist audits (migration 24): templates, audits, review. RLS decides which rows each role receives;
   every write goes through a checked database function. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";
import type { AssetCategory, AssetType } from "./types";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}

export type AnswerType = "pass_fail" | "number" | "text" | "choice";
export type PhotoRule = "none" | "optional" | "required" | "on_fail";
export type AuditStatus = "draft" | "submitted" | "returned" | "approved" | "closed";
export type AuditResult = "ok" | "remarks" | "fault";
export const TEMPLATE_KINDS = ["general", "type", "discipline", "checklist", "custom", "fault_linked", "scheduled", "spot"] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

export interface TemplateItem {
  id?: string; template_id?: string; sort?: number; label_ar: string; label_en: string; answer: AnswerType; choices: string[] | null;
  unit: string | null; min_value: number | null; max_value: number | null; required: boolean; photo: PhotoRule; note_on_fail: boolean;
}
export interface AuditTemplate {
  id: string; code: string | null; name_ar: string; name_en: string; description: string | null; kind: TemplateKind;
  discipline: AssetCategory | null; type_codes: AssetType[] | null; requires_review: boolean; active: boolean; sort: number; updated_at: string;
  audit_template_items?: TemplateItem[];
}
/** an item as copied into the audit when it was started */
export interface SnapItem { id: string; label_ar: string; label_en: string; answer: AnswerType; choices: string[] | null; unit: string | null;
  min: number | null; max: number | null; required: boolean; photo: PhotoRule; note_on_fail: boolean; }
export interface Answer { item_id: string; value: string | null; num?: number | null; fail?: boolean; note: string | null; photos: string[]; }
export interface ChecklistAudit {
  id: string; client_id: string; audit_code: string; template_id: string | null; template_name_ar: string; template_name_en: string; items: SnapItem[];
  asset_id: string; store_code: string; zone_id: string | null; asset_label: string; category: AssetCategory; type_code: AssetType;
  kind: "spot" | "scheduled" | "fault_linked"; related_fault_id: string | null; status: AuditStatus; result: AuditResult | null;
  answers: Answer[]; notes: string | null; fault_id: string | null; performed_by: string | null; performer_name: string;
  started_at: string; updated_at: string; submitted_at: string | null; reviewed_by: string | null; reviewer_name: string | null; reviewed_at: string | null; review_note: string | null;
}
export interface AuditEvent { id: number; audit_id: string; action: string; from_status: string | null; to_status: string | null; note: string | null; actor_name: string; actor_role: string; at: string; }

/** Does a template fit this unit? (same rule as the server) */
export const templateFits = (t: AuditTemplate, category: AssetCategory, type: AssetType) =>
  t.active && (!t.discipline || t.discipline === category) && (!t.type_codes || t.type_codes.length === 0 || t.type_codes.includes(type));

/** Is an answer a problem? pass_fail = fail; number outside the item's limits. Mirrors the server. */
export function isFail(it: Pick<SnapItem, "answer" | "min" | "max">, value: string | null | undefined): boolean {
  const v = (value ?? "").trim();
  if (!v) return false;
  if (it.answer === "pass_fail") return v === "fail";
  if (it.answer === "number") {
    const n = Number(v);
    if (!Number.isFinite(n)) return false;
    return (it.min != null && n < it.min) || (it.max != null && n > it.max);
  }
  return false;
}

/** Problems that would stop a submission, per item id. Empty = ready to send. */
export function validateAnswers(items: SnapItem[], answers: Record<string, { value: string; note: string; photoCount: number }>) {
  const errs: Record<string, "answerReq" | "itemNoteReq" | "photoNeeded" | "INVALID_NUMBER"> = {};
  for (const it of items) {
    const a = answers[it.id] ?? { value: "", note: "", photoCount: 0 };
    const v = a.value.trim();
    if (it.answer === "number" && v && !Number.isFinite(Number(v))) { errs[it.id] = "INVALID_NUMBER"; continue; }
    const fail = isFail(it, v);
    if (it.required && !v) errs[it.id] = "answerReq";
    else if (fail && it.note_on_fail && !a.note.trim()) errs[it.id] = "itemNoteReq";
    else if ((it.photo === "required" || (it.photo === "on_fail" && fail)) && a.photoCount === 0) errs[it.id] = "photoNeeded";
  }
  return errs;
}

export interface AuditFilter { status?: AuditStatus | null; store?: string | null; asset?: string | null; mine?: string | null }
export const useChecklistAudits = (f: AuditFilter = {}) => useQuery({
  queryKey: ["checklist-audits", f],
  queryFn: async () => {
    let b = supabase.from("checklist_audits").select("*").order("updated_at", { ascending: false }).limit(300);
    if (f.status) b = b.eq("status", f.status);
    if (f.store) b = b.eq("store_code", f.store);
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
  const done = () => inv("checklist-audits", "checklist-audit", "asset-history", "faults", "notifications", "maint-dashboard");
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
