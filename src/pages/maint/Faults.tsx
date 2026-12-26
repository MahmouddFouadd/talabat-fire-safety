import { useEffect, useMemo, useState } from "react";
import { TypeName } from "../../components/TypeName";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loaded, Loading, Modal, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { PhotoPicker, PhotoStrip, RepairPhotos } from "../../components/Photos";
import { DraftNote, WaitingHere } from "../../components/WorkNotes";
import { rpc, useSettings, useStores } from "../../lib/api";
import { download, toCsv } from "../../lib/csv";
import { Crumbs } from "../../components/Crumbs";
import { useAuth } from "../../lib/auth";
import { fetchFaults, useFault, useFaultMutations, useFaultPages, useFaults } from "../../lib/maint";
import { cairoStamp } from "../../lib/cairo";
import { cairoToday } from "../../lib/week";
import { useDepartments, useScope } from "../../lib/filters";
import { useCatalog } from "../../lib/catalog";
import { FilterBar } from "../../components/FilterBar";
import { repeatFaults, statusBefore } from "../../lib/rules";
import { useWorkForm } from "../../lib/useWorkForm";
import { assigneeOf } from "../../lib/serverText";
import { useServerText } from "../../lib/useServerText";
import { useI18n, type TKey } from "../../lib/i18n";
import type { AssetFault, FaultStatus } from "../../lib/types";
import { useAssignFault, useCan, useEligibleAssignees, useMyAccess } from "../../lib/access";

const PILL: Record<FaultStatus, string> = { open: "p-bad", in_progress: "p-warn", pending_close: "p-info", resolved: "p-ok" };
export function FaultStatusPill({ s }: { s: FaultStatus }) {
  const { t } = useI18n();
  return <span className={`pill ${PILL[s]}`} data-status={s}>{t(`is_${s}` as TKey)}</span>;
}
const cairoDaysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
/** The date is isolated: next to a code or a Latin name its parts would otherwise change places in Arabic. */
export function useWhen() {
  const { lang } = useI18n();
  return (iso: string | null | undefined) => iso ? `\u2068${new Intl.DateTimeFormat(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Cairo" }).format(new Date(iso))}\u2069` : "—";
}

/** Faults list: branch manager → own branch; refrigeration technician → own zones; admin → all (RLS decides).
    Filters live in the URL (?status=&store=&zone=&asset=&type=&dept=<any unit department>&from=&to=&repeat=1) so dashboard links open a filtered list.
    repeat=1: faults reported in the last 30 days on a unit that had another fault in the 30 days before (same rule as maint_dashboard). */
export default function Faults() {
  const { t, nf } = useI18n();
  const { staff } = useAuth();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const status = (sp.get("status") ?? "active") as "all" | "active" | FaultStatus;
  const repeat = sp.get("repeat") === "1";
  // any unit department of the catalog (refrigeration, AC, electrical, future ones): a fault belongs to its unit type's department
  const depts = useDepartments(); const cat = useCatalog();
  const scope = useScope(depts.isLoading ? undefined : (depts.data ?? []).filter((d) => d.source === "assets").map((d) => d.code));
  const deptTypes = scope.dept ? (cat.data ?? []).filter((n) => n.kind === "type" && n.department === scope.dept).map((n) => n.code) : null;
  const f = { status: status === "all" || repeat ? null : status, store: scope.store, zone: scope.zone, asset: scope.asset, type: sp.get("type"), types: deptTypes,
    from: repeat ? cairoDaysAgo(60) : sp.get("from"), to: repeat ? null : sp.get("to"), by: sp.get("by"), rfrom: sp.get("rfrom"), rto: sp.get("rto") };
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  // repeated faults are worked out from every fault of the last 60 days; any other list comes a page at a time
  const pages = useFaultPages(f, !repeat); const all60 = useFaults(f, repeat); const list = repeat ? all60 : pages;
  const rows = useMemo(() => (repeat ? repeatFaults(all60.data ?? []) : [...new Map((pages.data?.pages ?? []).flatMap((p) => p.rows).map((x) => [x.id, x])).values()]),
    [all60.data, pages.data, repeat]);
  const total = repeat ? rows.length : pages.data?.pages[pages.data.pages.length - 1]?.count ?? null;
  const stores = useStores();
  const name = useMemo(() => new Map((stores.data ?? []).map((s) => [s.store_code, s.name])), [stores.data]);
  const when = useWhen();
  const isAdmin = staff?.role === "admin";
  const can = useCan();
  const canReport = !isAdmin && can("faults.report");
  const title = staff?.role === "branch_manager" ? t("myReports") : staff?.role === "refrigeration_tech" ? t("rfFaults") : staff?.role === "ac_tech" ? t("acFaults")
    : staff?.role === "custom" ? t("ac_faults") : t("fridgeFaults");
  const toastErr = useErrorToast(); const [exporting, setExporting] = useState(false);
  /** every row of the filter, not only the pages opened on the screen */
  const exportCsv = async () => {
    setExporting(true);
    try {
      const data = repeat ? rows : await fetchFaults(f);
      // logged first; an export that cannot be recorded is not made
      await rpc("log_event", { p_action: "export_csv", p_detail: { table: "asset_faults", rows: data.length } });
      const head = [t("code"), t("status"), t("storeCode"), t("storeName"), t("mnt_colUnit"), t("mnt_colProblem"), t("reportedBy"), t("mnt_colReported"), t("mnt_colResolved"), t("mnt_colHow")];
      const csvRows = data.map((x) => [x.fault_code, t(`is_${x.status}` as TKey), x.store_code, name.get(x.store_code) ?? "", x.asset_label, x.description, x.reporter_name,
        cairoStamp(x.reported_at), cairoStamp(x.resolved_at), x.resolution_notes]);
      download(`faults-${cairoToday()}.csv`, toCsv([head, ...csvRows]));
    } catch (e) { toastErr(e); } finally { setExporting(false); }
  };
  const drop = (...ks: string[]) => { const n = new URLSearchParams(sp); ks.forEach((k) => n.delete(k)); setSp(n, { replace: true }); };
  /** the branch manager's bar has no FilterBar: its "clear filters" removes every filter of the list, as it does for the other roles */
  const clearAll = () => drop("dept", "category", "disc", "section", "zone", "store", "asset", "status", "repeat", "type", "from", "to", "by", "rfrom", "rto", "who", "page");
  /** a status tab always shows that status: filters that would hide it are cleared with it */
  const pickStatus = (k: string) => {
    const n = new URLSearchParams(sp); n.delete("repeat");
    if (k !== "resolved" && k !== "all") ["by", "rfrom", "rto", "who"].forEach((x) => n.delete(x));
    if (k === "active") n.delete("status"); else n.set("status", k);
    setSp(n, { replace: true });
  };
  const range = (a: string | null | undefined, z: string | null | undefined) => `${a ?? "…"} → ${z ?? "…"}`;
  const chips = [
    f.by && <button key="by" className="pill p-info" onClick={() => drop("by", "rfrom", "rto", "who")} data-testid="clear-by">{t("resolvedBy")}: {sp.get("who") ?? "…"}{f.rfrom ? ` · ${f.rfrom} → ${f.rto ?? ""}` : ""} ×</button>,
    !f.by && (f.rfrom || f.rto) && <button key="r" className="pill p-info" onClick={() => drop("rfrom", "rto")} data-testid="clear-resolved">{t("resolvedAt")}: <bdi className="num">{range(f.rfrom, f.rto)}</bdi> ×</button>,
    !repeat && (f.from || f.to) && <button key="d" className="pill p-info" onClick={() => drop("from", "to")} data-testid="clear-dates">{t("period")}: <bdi className="num">{range(f.from, f.to)}</bdi> ×</button>,
    f.type && <button key="t" className="pill p-info" onClick={() => set("type", null)} data-testid="clear-type"><TypeName code={f.type} /> ×</button>,
    repeat && <button key="rep" className="pill p-warn" onClick={() => set("repeat", null)} data-testid="clear-repeat">{t("repeatFaults")} ×</button>,
  ].filter(Boolean);

  return (
    <Shell title={title} actions={<>
      {canReport && <button className="btn pri" onClick={() => nav("/faults/new")} data-testid="new-fault"><Icon name="bell" size={16} />{t("reportFault")}</button>}
      {(isAdmin || can("reports.export")) && !!rows.length && <button className="btn" disabled={exporting} onClick={exportCsv} data-testid="faults-export"><Icon name="download" size={16} />{exporting ? t("loading") : t("export")}</button>}
    </>}>
      {isAdmin && <Crumbs items={[{ to: "/admin", label: t("dashboard") }, { label: t("fridgeFaults") }]} />}
      <div className="segpills" role="group" aria-label={t("status")} style={{ marginBottom: 8 }}>
        {([["active", "mnt_activeTab"], ["open", "is_open"], ["in_progress", "is_in_progress"], ["pending_close", "is_pending_close"], ["resolved", "is_resolved"], ["all", "all"]] as const).map(([k, l]) => (
          <button key={k} aria-pressed={!repeat && status === k} onClick={() => pickStatus(k)}>{t(l as TKey)}</button>
        ))}
      </div>
      {staff?.role !== "branch_manager" ? <FilterBar sources={["assets"]} testId="faults-filter" extra={chips.length ? chips : undefined}
        moreCount={[status !== "active", repeat, f.type, !repeat && (f.from || f.to), f.by, !f.by && (f.rfrom || f.rto)].filter(Boolean).length}
        moreKeys={["status", "repeat", "type", "from", "to", "by", "rfrom", "rto", "who"]} />
        : (chips.length > 0 || scope.active > 0) && (
          <div className="filterbar"><div className="filterbar-row" aria-label={t("activeFilters")} data-testid="faults-active">
            {chips}
            <button type="button" className="btn ghost sm" onClick={clearAll} data-testid="faults-active-clear"><Icon name="x" size={14} />{t("clearFilters")}</button>
          </div></div>
        )}
      <Loaded of={scope.dept ? [list, cat] : [list]}>{() => !rows.length ? <Empty text={t("noFaults")} /> : (
        <div className="rowlist" data-testid="fault-list">
          {rows.map((x) => (
            <Link key={x.id} to={`/faults/${x.id}`} className="rowitem one">
              <span className="rowhead"><b><span className="num">{x.asset_label}</span> · {name.get(x.store_code) ?? x.store_code} <span className="code num">{x.store_code}</span></b><FaultStatusPill s={x.status} /></span>
              <span className="muted2 clamp" dir="auto">{x.description}</span>
              <span className="code">{x.fault_code} · {when(x.reported_at)} · {x.reporter_name}</span>
            </Link>
          ))}
        </div>
      )}</Loaded>
      {!repeat && pages.hasNextPage && (
        <button className="btn" style={{ marginTop: 10 }} disabled={pages.isFetchingNextPage} onClick={() => pages.fetchNextPage()} data-testid="faults-more">
          {pages.isFetchingNextPage ? t("loading") : `${t("es_more")} (${nf(rows.length)}${total !== null ? ` / ${nf(total)}` : ""})`}
        </button>
      )}
    </Shell>
  );
}

/** One fault: details, photos, full log; technician/admin actions. */
const DO = ["note", "in_progress", "resolved", "open", "repair"] as const;
export function FaultPage() {
  const { id } = useParams();
  const { t, lang } = useI18n();
  const { staff } = useAuth();
  const q = useFault(id);
  const stores = useStores();
  const when = useWhen();
  // ?do=repair: waiting work opened again from the list
  const [sp, setSp] = useSearchParams(); const again = DO.find((x) => x === sp.get("do")) ?? null;
  const [act, setAct] = useState<null | "note" | "in_progress" | "resolved" | "open" | "repair" | "approve" | "return" | "assign">(null);
  useEffect(() => { if (again) { setAct(again); setSp({}, { replace: true }); } }, [again]);
  const settings = useSettings(); const txt = useServerText();
  const can = useCan(); const access = useMyAccess();
  const title = t("faultTitle");
  if (!q.data) return <Shell title={title}><Loaded of={[q]}>{() => null}</Loaded></Shell>;
  const { fault: f, events, photos, repairs } = q.data;
  const st = stores.data?.find((s) => s.store_code === f.store_code);
  // the person's real permissions (built in, given or DENIED by the admin); the database checks the unit's section and scope
  const worker = can("faults.update"); const repairer = can("faults.repair");
  const isAdmin = staff?.role === "admin";
  const isManager = staff?.role === "maintenance_manager";
  // a maintenance manager's built-in "close / reopen" follow the settings; only a role given on top opens them regardless
  const byRole = (p: string) => can(p) && (!isManager || access.data?.dynamic === true);
  const canAssign = can("faults.assign");
  const lastAssign = [...events].reverse().find((e) => e.kind === "assigned");
  // the server decides; these only choose which buttons to show (Settings → fault closing policy)
  const policy = String(settings.data?.fault_close_policy ?? "manager");
  const approver = f.status === "pending_close" && f.close_requested_by !== staff?.id
    && (isAdmin || (policy === "manager" && ((isManager && can("faults.close") && settings.data?.mm_can_approve_fault_close !== false) || byRole("faults.close"))));
  const canReopen = isAdmin || (isManager && can("faults.reopen") && settings.data?.mm_can_reopen_faults === true) || byRole("faults.reopen");

  return (
    <Shell title={`${title} ${f.asset_label}`}>
      <div className="grid" style={{ maxWidth: 760 }}>
        <WaitingHere match={(i) => i.group === `fault:${f.id}`} />
        <section className="card glass" style={{ padding: 16, display: "grid", gap: 8 }} data-testid="fault-card">
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <h2 style={{ margin: 0 }} className="num">{f.asset_label}</h2><FaultStatusPill s={f.status} />
            <span className="code num" style={{ marginInlineStart: "auto" }}>{f.fault_code}</span>
          </div>
          <div className="muted">{st?.name ?? f.store_code} <span className="code num">{f.store_code}</span></div>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{txt.event(f.description)}</p>
          <PhotoStrip paths={photos} label={t("faultPhoto")} />
          <div className="code">{t("reportedBy")}: {f.reporter_name} · {when(f.reported_at)}</div>
          {f.status === "resolved" && <div className="banner ok" style={{ margin: 0 }}>{t("resolvedAt")}: {when(f.resolved_at)} — {f.resolution_notes}
            {f.approver_name && <span className="code"> · {t("approvedClose")}: {f.approver_name} ({when(f.approved_at)})</span>}</div>}
          {f.status === "pending_close" && <div className="banner info" style={{ margin: 0 }} data-testid="close-pending">{t("closePending")} — {f.resolution_notes}
            <span className="code"> · {when(f.close_requested_at)}</span></div>}
          {f.assigned_to && <div className="banner info" style={{ margin: 0 }} data-testid="assigned-to">
            {f.assigned_to === staff?.id ? t("ac_assignedYou") : `${t("ac_assignedTo")}: ${assigneeOf(lastAssign?.note) ?? "—"}`}
            {f.assigned_at && <span className="code"> · {when(f.assigned_at)}</span>}</div>}
          <Link to={`/asset/${f.asset_id}`} className="btn" style={{ justifySelf: "start" }}><Icon name="timeline" size={16} />{t("unitHistory")}</Link>
          {can("audits.perform") && <Link to={`/audits/new?asset=${f.asset_id}&fault=${f.id}`} className="btn" style={{ justifySelf: "start" }} data-testid="fault-audit"><Icon name="inspections" size={16} />{t("au_auditFault")}</Link>}
        </section>

        {(worker || (repairer && (f.status === "open" || f.status === "in_progress")) || canAssign || approver || (f.status === "resolved" && canReopen)) && (
          <section className="card glass" style={{ padding: 14 }}>
            <div className="chips" data-testid="fault-actions">
              {worker && f.status === "open" && <button className="chip" onClick={() => setAct("in_progress")}>{t("startWork")}</button>}
              {canAssign && f.status !== "resolved" && <button className="chip" onClick={() => setAct("assign")} data-testid="assign-open"><Icon name="staff" size={16} /> {t(f.assigned_to ? "ac_reassign" : "ac_assign")}</button>}
              {repairer && (f.status === "open" || f.status === "in_progress") && <button className="chip" onClick={() => setAct("repair")}><Icon name="wrench" size={16} /> {t("addRepair")}</button>}
              {worker && (f.status === "open" || f.status === "in_progress") && <button className="chip" onClick={() => setAct("resolved")} data-testid="resolve">
                <Icon name="check" size={16} /> {t(policy === "direct" ? "markResolved" : "requestClose")}</button>}
              {approver && <button className="chip c-ok" onClick={() => setAct("approve")} data-testid="approve-close"><Icon name="check" size={16} />{t("approveClose")}</button>}
              {approver && <button className="chip c-bad" onClick={() => setAct("return")} data-testid="return-close">{t("returnClose")}</button>}
              {f.status === "pending_close" && f.close_requested_by === staff?.id && worker && <button className="chip" onClick={() => setAct("in_progress")} data-testid="withdraw-close">{t("withdrawClose")}</button>}
              {f.status === "resolved" && canReopen && <button className="chip" onClick={() => setAct("open")}>{t("reopen")}</button>}
              {worker && <button className="chip" onClick={() => setAct("note")}>{t("addNote")}</button>}
            </div>
          </section>
        )}

        {repairs.length > 0 && (
          <section className="card glass" style={{ padding: 16 }} data-testid="fault-repairs">
            <h3 style={{ marginTop: 0 }}>{t("repairsDone")}</h3>
            {repairs.map((r) => (
              <div key={r.id} className="banner info" style={{ margin: "6px 0 0", display: "block" }}>
                <b><Icon name="wrench" size={14} /> {t("repairBy")} {r.performer_name}</b> · <span className="code">{when(r.performed_at)}</span>
                <div style={{ whiteSpace: "pre-wrap" }}>{r.notes}</div>
                <RepairPhotos photos={r.photos} before={r.before} />
              </div>
            ))}
          </section>
        )}

        <section className="card glass" style={{ padding: 16 }}>
          <h3 style={{ marginTop: 0 }}>{t("faultLog")}</h3>
          <ol className="tl" data-testid="fault-log">
            {events.map((e, i) => (
              <li key={e.id} className={`t-${e.to_status ?? ""}`}>
                <b>{e.kind === "reported" ? t("evReported") : e.kind === "note" ? t("evNote") : e.kind === "assigned" ? t("ac_evAssigned") : `${t(`is_${statusBefore(events, i)}` as TKey)} ${lang === "ar" ? "←" : "→"} ${t(`is_${e.to_status}` as TKey)}`}</b>
                {e.note && <div style={{ whiteSpace: "pre-wrap" }}>{txt.event(e.note)}</div>}
                <div className="code">{e.actor_name} · {t(`role_${e.actor_role}` as TKey)} · {when(e.at)}</div>
              </li>
            ))}
          </ol>
        </section>
      </div>
      {act === "repair" && <RepairDialog fault={f} storeName={st?.name} onClose={() => setAct(null)} />}
      {act === "assign" && <AssignDialog fault={f} onClose={() => setAct(null)} />}
      {(act === "approve" || act === "return") && <CloseReviewDialog fault={f} decision={act} onClose={() => setAct(null)} />}
      {act && act !== "repair" && act !== "approve" && act !== "return" && act !== "assign" && <StatusDialog fault={f} storeName={st?.name} to={act === "note" ? null : act} onClose={() => setAct(null)} />}
    </Shell>
  );
}

const NOTE_SLOTS: never[] = []; const REPAIR_SLOTS = ["before_photos", "photos"] as const;
const placeOf = (f: AssetFault, storeName?: string) => ({ label: `${f.asset_label} · ${f.fault_code}`, asset: f.asset_id, store: f.store_code, storeName });

function StatusDialog({ fault, storeName, to, onClose }: { fault: AssetFault; storeName?: string; to: FaultStatus | null; onClose: () => void }) {
  const { t } = useI18n();
  const form = useWorkForm("faultnote", `${fault.id}:${to ?? "note"}`, { note: "" }, NOTE_SLOTS); const { note } = form.f;
  const needs = to === null || to === "resolved" || to === "open";
  const settings = useSettings();
  const title = to === null ? t("addNote") : to === "resolved" ? t(settings.data?.fault_close_policy === "direct" ? "markResolved" : "requestClose")
    : to === "open" ? t("reopen") : fault.status === "pending_close" ? t("withdrawClose") : t("startWork");
  const save = async () => {
    if (needs && !note.trim()) return;
    const r = await form.save({ open: `/faults/${fault.id}?do=${to ?? "note"}`, group: `fault:${fault.id}`, place: placeOf(fault, storeName), body: { fault_id: fault.id, status: to, note: note.trim() || null } });
    if (r) { form.saved(r); onClose(); }
  };
  return (
    <Modal title={`${title} — ${fault.asset_label}`} onClose={onClose} dirty={false}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={!form.ready || !!form.busy || (needs && !note.trim())} onClick={save} data-testid="status-save">{form.busy ?? t("save")}</button></>}>
      <div style={{ display: "grid", gap: 10 }}>
        <DraftNote form={form} />
        <Field label={to === "resolved" ? t("resolutionDetails") : t("notes")} hint={needs ? t("required") : undefined}>
          <textarea className="input" maxLength={2000} value={note} disabled={!form.ready} onChange={(e) => form.set({ note: e.target.value })} data-testid="status-note" />
        </Field>
      </div>
    </Modal>
  );
}

function RepairDialog({ fault, storeName, onClose }: { fault: AssetFault; storeName?: string; onClose: () => void }) {
  const { t } = useI18n();
  const form = useWorkForm("repair", fault.id, { notes: "" }, REPAIR_SLOTS); const { notes } = form.f;
  const save = async () => {
    if (!notes.trim() || form.busy) return;
    const r = await form.save({ open: `/faults/${fault.id}?do=repair`, group: `fault:${fault.id}`, place: placeOf(fault, storeName), body: { fault_id: fault.id, asset_id: fault.asset_id, notes: notes.trim() } });
    if (r) { form.saved(r); onClose(); }
  };
  return (
    <Modal title={`${t("addRepair")} — ${fault.asset_label}`} onClose={onClose} dirty={false}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={!form.ready || !!form.busy || !notes.trim()} onClick={save} data-testid="repair-save">{form.busy ?? t("save")}</button></>}>
      <div style={{ display: "grid", gap: 10 }}>
        <DraftNote form={form} />
        <Field label={t("repairDone")} hint={t("required")}>
          <textarea className="input" maxLength={2000} value={notes} disabled={!form.ready} onChange={(e) => form.set({ notes: e.target.value })} placeholder={t("repairPh")} data-testid="repair-notes" />
        </Field>
        <PhotoPicker files={form.files.before_photos} onChange={(l) => form.setFiles("before_photos", l)} min={0} label={t("beforePhotos")} testId="repair-before-photos" />
        <PhotoPicker files={form.files.photos} onChange={(l) => form.setFiles("photos", l)} min={0} label={t("afterPhotos")} testId="repair-photos" />
      </div>
    </Modal>
  );
}

/** Approve or return a closing request (policy: manager / admin). The server checks who may decide. */
function CloseReviewDialog({ fault, decision, onClose }: { fault: AssetFault; decision: "approve" | "return"; onClose: () => void }) {
  const { t } = useI18n();
  const { reviewClose } = useFaultMutations();
  const toast = useToast(); const err = useErrorToast();
  const [note, setNote] = useState("");
  const needs = decision === "return";
  const save = async () => {
    if (needs && !note.trim()) return;
    try { await reviewClose.mutateAsync({ id: fault.id, decision, note: note.trim() || null }); toast(t("saved"), "ok"); onClose(); } catch (e) { err(e); }
  };
  return (
    <Modal title={`${t(decision === "approve" ? "approveClose" : "returnClose")} — ${fault.asset_label}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className={`btn ${decision === "approve" ? "pri" : "danger"}`} disabled={reviewClose.isPending || (needs && !note.trim())} onClick={save} data-testid="close-review-save">{t("save")}</button></>}>
      <p style={{ marginTop: 0, whiteSpace: "pre-wrap" }}>{fault.resolution_notes}</p>
      <Field label={needs ? t("returnReason") : t("notes")} hint={needs ? t("required") : t("optional")}>
        <textarea className="input" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="close-review-note" />
      </Field>
    </Modal>
  );
}

/** Assign / reassign / unassign: only people who may receive this fault (built-in technicians of the section in the
    branch's zone, or a role / ALLOW with faults.receive covering it) are listed; the database checks again. */
function AssignDialog({ fault, onClose }: { fault: AssetFault; onClose: () => void }) {
  const { t } = useI18n();
  const who = useEligibleAssignees(fault.id);
  const assign = useAssignFault();
  const toast = useToast(); const err = useErrorToast();
  const [sel, setSel] = useState<string>(fault.assigned_to ?? ""); const [note, setNote] = useState("");
  const save = async () => {
    try { await assign.mutateAsync({ fault: fault.id, staff: sel || null, note: note.trim() || null }); toast(t("saved"), "ok"); onClose(); } catch (e) { err(e); }
  };
  return (
    <Modal title={`${t(fault.assigned_to ? "ac_reassign" : "ac_assign")} — ${fault.asset_label}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={assign.isPending || sel === (fault.assigned_to ?? "")} onClick={save} data-testid="assign-save">{t("save")}</button></>}>
      {who.isLoading ? <Loading /> : who.error ? <ErrorBox error={who.error} onRetry={() => who.refetch()} /> : (
        <div style={{ display: "grid", gap: 10 }}>
          <Field label={t("ac_assignee")} hint={!who.data?.length ? t("ac_noEligible") : t("ac_eligibleHint")}>
            <select className="input" value={sel} onChange={(e) => setSel(e.target.value)} data-testid="assignee">
              <option value="">{t("ac_unassigned")}</option>
              {(who.data ?? []).map((p) => <option key={p.staff_id} value={p.staff_id}>{p.full_name} · {t(`role_${p.role}` as TKey)}</option>)}
            </select>
          </Field>
          <Field label={t("notes")} hint={t("optional")}>
            <textarea className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} data-testid="assign-note" />
          </Field>
        </div>
      )}
    </Modal>
  );
}