/* Pure audit rules (no Supabase import, so unit tests run on any Node). Mirrors save_checklist_audit (migration 24). */
import type { AssetCategory, AssetType } from "./types";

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

/** What was typed as a reading, in the digits the server reads: ٢٥٫٥ / ۲۵,۵ → 25.5 */
export const readingText = (v: string) => v.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => String((c.charCodeAt(0) & 0xf) % 10))
  .replace(/\u066C/g, "").replace(/[,\u060C\u066B]/g, ".").replace(/\u2212/g, "-");

/** The search box as a PostgREST "or" filter over the list's columns; null = nothing to search. Characters with a meaning in the filter are dropped. */
export function auditSearch(text: string): string | null {
  const s = text.replace(/["\\%*]/g, " ").trim();
  return s ? ["audit_code", "asset_label", "store_code", "template_name_ar", "template_name_en", "performer_name"].map((c) => `${c}.ilike."*${s}*"`).join(",") : null;
}

/** A photo "only on a problem" needs an answer that can be a problem; for a text or a choice the server treats it as optional. */
export const canFail = (a: AnswerType) => a === "pass_fail" || a === "number";
export const photoRuleFor = (a: AnswerType, p: PhotoRule): PhotoRule => (p === "on_fail" && !canFail(a) ? "optional" : p);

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

