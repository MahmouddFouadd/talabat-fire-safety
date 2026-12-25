/** technician = Fire Safety Technician. The other three roles work on refrigeration / AC maintenance. */
export type Role = "admin" | "technician" | "branch_manager" | "refrigeration_tech" | "ac_tech" | "maintenance_manager" | "custom";
/** "custom": no built-in access — everything comes from the roles / permissions the admin gives (migration 33) */
export const ROLES: Role[] = ["admin", "maintenance_manager", "technician", "branch_manager", "refrigeration_tech", "ac_tech", "custom"];
export const MAINT_ROLES: Role[] = ["branch_manager", "refrigeration_tech", "ac_tech", "maintenance_manager", "custom"];
/** A unit department (refrigeration, ac, or any added in Settings → Departments) and an equipment type from the
    admin-managed catalog (migration 31). Built-in ones are listed below; any other code is valid. */
export type AssetCategory = string;
export type AssetType = string;
export interface Asset { id: string; store_code: string; category: AssetCategory; type_code: AssetType; number: number; label: string; active: boolean; notes: string | null; created_at: string;
  name?: string | null; brand?: string | null; model?: string | null; serial_no?: string | null; install_date?: string | null; specs?: Record<string, string> | null; }
export interface ZoneTech { zone_id: string; staff_id: string; discipline: AssetCategory; assigned_at: string; assigned_by: string | null; }
export type StoreStatus = "ok" | "issues" | "pending" | "overdue" | "never";
export type IssueStatus = "open" | "assigned" | "in_progress" | "resolved" | "closed";
export type Priority = "critical" | "high" | "medium" | "low";
export type BuiltinEq = "p6" | "co2" | "fs" | "hc" | "al" | "fp";
/** Built-in checklist sections (fixed columns). Custom equipment uses any other code. */
export type EqCode = BuiltinEq;
export const BUILTIN: BuiltinEq[] = ["p6", "co2", "fs", "hc", "al", "fp"];

export interface Staff { id: string; legacy_code: string | null; full_name: string; username: string | null; role: Role; zone_id: string | null; phone: string | null; auth_user_id: string | null; active: boolean; branch_code?: string | null; updated_at?: string; }
export interface Zone {
  id: string; code: string; name_ar: string; name_en: string; sort: number; active: boolean;
  /** optional maximum of refrigeration technicians (null = no limit). Absent until migration 20 is applied. */
  max_refrigeration_techs?: number | null;
}
/** The zone's refrigeration technician limit: null = no limit. Before migration 20 the database enforces 2. */
export const zoneRfLimit = (z: Zone | undefined): number | null =>
  z && "max_refrigeration_techs" in z ? (z.max_refrigeration_techs ?? null) : 2;
export interface Store { store_code: string; name: string; zone_id: string | null; assigned_tech_id: string | null; active: boolean; flagged: boolean; notes: string | null; }
export interface StoreEquipment { store_code: string; p6_qty: number; co2_qty: number; fs_qty: number; hc_total: number; updated_at: string; }
export interface EquipmentType { code: string; name_ar: string; name_en: string; has_quantity: boolean; active: boolean; sort: number; kind: "builtin" | "count" | "check"; icon: string | null; issue_priority: Priority; }
export interface StoreItem { store_code: string; type_code: string; qty: number; }
export interface InspectionItem { inspection_id: string; type_code: string; kind: "count" | "check"; qty: number; good: number | null; dmg: number | null; miss: number | null; ok: boolean | null; status: "ok" | "issue"; rmk: string | null; }
export interface StoreStatusRow { store_code: string; name: string; zone_id: string | null; assigned_tech_id: string | null; active: boolean; flagged: boolean; last_date: string | null; last_overall: string | null; last_code: string | null; has_base: boolean; status: StoreStatus; open_issues: number; }
export interface Inspection {
  id: string; inspection_code: string; store_code: string; tech_id: string; week_start: string; inspection_date: string; submitted_at: string;
  /** when it was done, for inspections sent later (migration 39) */
  performed_at?: string | null;
  store_name_snapshot: string; zone_snapshot: string; tech_name_snapshot: string;
  p6_qty: number; p6_good: number; p6_dmg: number; p6_miss: number; p6_status: string; p6_rmk: string | null;
  co2_qty: number; co2_good: number; co2_dmg: number; co2_miss: number; co2_status: string; co2_rmk: string | null;
  fs_qty: number; fs_good: number; fs_dmg: number; fs_miss: number; fs_status: string; fs_rmk: string | null;
  hc_total: number; hc_ok: number; hc_hose: string | null; hc_valve: string | null; hc_glass: string | null; hc_status: string; hc_rmk: string | null;
  al_system: string | null; al_battery: string | null; al_detectors: string | null; al_mcp: string | null; al_sounders: string | null; al_status: string; al_rmk: string | null;
  al_battery_rmk?: string | null; al_detectors_rmk?: string | null; al_mcp_rmk?: string | null; al_sounders_rmk?: string | null;
  fp_available: boolean | null; fp_running: string | null; fp_tested: string | null; fp_status: string; fp_rmk: string | null;
  overall_status: "ok" | "warn"; general_remarks: string | null; duplicate_override: boolean; override_reason: string | null;
}
export interface Issue { id: string; issue_code: string; inspection_id: string | null; store_code: string; equipment: string; description: string; priority: Priority; status: IssueStatus; assigned_to: string | null; created_at: string; resolved_at: string | null; resolution_notes: string | null; /** migration 44 */ seen_count?: number; }
export interface AuditRow { id: number; at: string; actor_staff: string | null; action: string; entity: string; entity_id: string | null; detail: unknown; /** migration 41 */ store_code?: string | null; unit_label?: string | null; }
export interface Dashboard {
  week_start: string; week_end?: string; today: string; stores: number; by_status: Partial<Record<StoreStatus, number>>; no_base: number; flagged: number;
  open_issues: number; issues_by_priority: Partial<Record<Priority, number>>; issues_by_equipment: Record<string, number>; issues_by_status: Partial<Record<IssueStatus, number>>;
  zones: { id: string; code: string; name_ar: string; name_en: string; stores: number; done: number; overdue: number }[];
  techs: { id: string; name: string; stores: number; done: number; overdue: number }[];
  trend: { week_start: string; inspections: number; with_issues: number }[];
}

/* ── refrigeration faults, repairs, notifications, unit history ── */
export type FaultStatus = "open" | "in_progress" | "pending_close" | "resolved";
export interface AssetFault {
  id: string; fault_code: string; asset_id: string; store_code: string; zone_id: string | null; asset_label: string; type_code: AssetType;
  description: string; status: FaultStatus; reported_by: string | null; reporter_name: string; reported_at: string;
  resolved_at: string | null; resolved_by: string | null; resolution_notes: string | null; updated_at: string;
  /** migration 33: who the fault is assigned to */
  assigned_to?: string | null; assigned_at?: string | null;
  /** closing approval (migration 27) */
  close_requested_by?: string | null; close_requested_at?: string | null; approved_by?: string | null; approver_name?: string | null; approved_at?: string | null;
}
export interface FaultEventRow { id: number; fault_id: string; kind: "reported" | "status" | "note" | "assigned"; from_status: FaultStatus | null; to_status: FaultStatus | null; note: string | null; actor_name: string; actor_role: string; at: string; }
export interface AssetPhoto { id: string; path: string; asset_id: string; record_kind: "fault" | "maintenance" | "audit"; record_id: string; slot: string; created_at: string; }
export interface AppNotification { id: number; kind: "fault_new" | "fault_status" | "fault_close_request" | "audit_review" | "audit_returned" | "audit_approved" | "issue_new" | "issue_status" | "fault_assigned"; title: string; body: string; fault_id: string | null; audit_id?: string | null; issue_id?: string | null; asset_id: string | null; store_code: string | null; created_at: string; read_at: string | null; }
export interface AssetHistory {
  asset: Asset;
  store: { store_code: string; name: string; zone_code: string | null; zone_ar: string | null; zone_en: string | null } | null;
  technicians: string[];
  stats: { faults: number; open: number; resolved: number; repeats_30d: number; avg_days_between: number | null; avg_resolution_hours: number | null; last_fault_at: string | null; repairs: number; periodic: number };
  faults: { id: string; code: string; description: string; status: FaultStatus; store_code: string; reporter: string; reported_at: string; resolved_at: string | null; resolution_notes: string | null; photos: string[];
    events: { kind: string; from: FaultStatus | null; to: FaultStatus | null; note: string | null; actor: string; role: string; at: string }[] }[];
  maintenance: { id: string; kind: "corrective" | "periodic"; fault_id: string | null; notes: string | null; by: string; at: string; photos: string[] }[];
}

/* ── refrigeration audit, AC periodic maintenance, preventive plans ── */
export type DueStatus = "ok" | "due" | "overdue" | "no_plan" | "unapproved";
export interface DueRow { asset_id: string; store_code: string; store_name: string; zone_id: string | null; category: AssetCategory; type_code: AssetType; label: string;
  last_service: string | null; interval_days: number | null; due_date: string | null; days_overdue: number | null; status: DueStatus;
  interval_value?: number | null; interval_unit?: IntervalUnit | null; plan_source?: "type" | "asset" | null; due_basis?: DueBasis; }
export type IntervalUnit = "day" | "week" | "month";
export type DueBasis = "last_service" | "schedule";
export interface MaintenancePlan { type_code: AssetType; interval_days: number; active: boolean; updated_at: string;
  interval_value?: number; interval_unit?: IntervalUnit; approved?: boolean; approved_at?: string | null; due_basis?: DueBasis;
  change_effect?: "immediate" | "next_cycle"; anchor_date?: string | null; prev_interval_value?: number | null; prev_interval_unit?: IntervalUnit | null; changed_at?: string | null; }
export interface PlanOverride { asset_id: string; interval_value: number; interval_unit: IntervalUnit; active: boolean; reason: string | null; updated_at: string; }
export interface ManagerScope { id: number; staff_id: string; kind: "discipline" | "zone" | "store" | "tech"; value: string; effect: "allow" | "deny"; }
export interface StoreImpact { store_code: string; name: string; active: boolean; assets: number; assets_active: number; faults: number; faults_open: number;
  maintenance: number; audits: number; inspections: number; changed?: boolean; }
export interface AuditEntry { id: string; week_start: string; condition: "ok" | "problem"; temp: string; digital: string; cleaning: string; notes: string | null; by: string; at: string;
  photos: { temp?: string[]; digital?: string[]; cleaning?: string[] }; }
export interface AssetHistoryFull extends AssetHistory { audits: AuditEntry[]; due: DueRow | null; }

/* ── weekly achievement ── */
export interface WeekRow { staff_id: string; staff_name: string; discipline: string; done: number; by_me: number; total: number; zones: string[]; late?: boolean; }
export interface WeeklyAchievement { week_start: string; week_end: string; current: boolean; archived: boolean; rows: WeekRow[]; weeks: string[]; }

/** tech_performance (migration 22): one refrigeration / AC technician's work in a period, from the permanent records */
export type TechPerfWeek = { week_start: string; resolved: number; service: number };
export type TechPerf = {
  staff_id: string; name: string; active: boolean; discipline: string; zones: string[];
  resolved: number; avg_hours: number | null; started: number; notes: number; repairs: number; service: number;
  open_now: number; oldest_open_days: number | null; weeks: TechPerfWeek[];
};
export type TechPerformance = { from: string; to: string; category: string | null; techs: TechPerf[] };
