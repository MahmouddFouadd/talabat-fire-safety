import { useMemo, useRef, useState } from "react";
import { TypeName } from "../../components/TypeName";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loading, Modal, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { PhotoPicker, PhotoStrip } from "../../components/Photos";
import { useSettings, useStores } from "../../lib/api";
import { download, toCsv } from "../../lib/csv";
import { Crumbs } from "../../components/Crumbs";
import { useAuth } from "../../lib/auth";
import { useFault, useFaultMutations, useFaults } from "../../lib/maint";
import { useDepartments, useScope } from "../../lib/filters";
import { useCatalog } from "../../lib/catalog";
import { FilterBar } from "../../components/FilterBar";
import { repeatFaults, statusBefore } from "../../lib/rules";
import { discardPhotos, newId, uploadPhotos } from "../../lib/photos";
import { errorCode } from "../../lib/errors";
import { useI18n, type TKey } from "../../lib/i18n";
import type { AssetFault, FaultStatus } from "../../lib/types";
import { useAssignFault, useCan, useEligibleAssignees, useMyAccess } from "../../lib/access";

const PILL: Record<FaultStatus, string> = { open: "p-bad", in_progress: "p-warn", pending_close: "p-info", resolved: "p-ok" };
export function FaultStatusPill({ s }: { s: FaultStatus }) {
  const { t } = useI18n();
  return <span className={`pill ${PILL[s]}`} data-status={s}>{t(`is_${s}` as TKey)}</span>;
}
const cairoDaysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
export function useWhen() {
  const { lang } = useI18n();
  return (iso: string | null | undefined) => iso ? new Intl.DateTimeFormat(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Cairo" }).format(new Date(iso)) : "—";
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
  const scope = useScope((depts.data ?? []).filter((d) => d.source === "assets").map((d) => d.code));
  const deptTypes = scope.dept ? (cat.data ?? []).filter((n) => n.kind === "type" && n.department === scope.dept).map((n) => n.code) : null;
  const f = { status: status === "all" || repeat ? null : status, store: scope.store, zone: scope.zone, asset: scope.asset, type: sp.get("type"), types: deptTypes,
    from: repeat ? cairoDaysAgo(60) : sp.get("from"), to: repeat ? null : sp.get("to"), by: sp.get("by"), rfrom: sp.get("rfrom"), rto: sp.get("rto") };
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const list = useFaults(f);
  const rows = useMemo(() => (repeat ? repeatFaults(list.data ?? []) : list.data ?? []), [list.data, repeat]);
  const stores = useStores();
  const name = useMemo(() => new Map((stores.data ?? []).map((s) => [s.store_code, s.name])), [stores.data]);
  const when = useWhen();
  const isAdmin = staff?.role === "admin";
  const can = useCan();
  const canReport = staff?.role === "branch_manager" || (staff?.role !== "admin" && can("faults.report"));
  const title = staff?.role === "branch_manager" ? t("myReports") : staff?.role === "refrigeration_tech" ? t("rfFaults") : staff?.role === "ac_tech" ? t("acFaults")
    : staff?.role === "custom" ? t("ac_faults") : t("fridgeFaults");
  const exportCsv = () => {
    const head = ["code", "status", "store_code", "store", "unit", "description", "reporter", "reported_at", "resolved_at", "resolution"];
    const csvRows = rows.map((x) => [x.fault_code, x.status, x.store_code, name.get(x.store_code) ?? "", x.asset_label, x.description, x.reporter_name,
      x.reported_at, x.resolved_at, x.resolution_notes]);
    download(`faults-${new Date().toISOString().slice(0, 10)}.csv`, toCsv([head, ...csvRows]));
  };

  return (
    <Shell title={title} actions={<>
      {canReport && <button className="btn pri" onClick={() => nav("/faults/new")} data-testid="new-fault"><Icon name="bell" size={16} />{t("reportFault")}</button>}
      {(isAdmin || can("reports.export")) && !!rows.length && <button className="btn" onClick={exportCsv} data-testid="faults-export"><Icon name="download" size={16} />{t("export")}</button>}
    </>}>
      {isAdmin && <Crumbs items={[{ to: "/admin", label: t("dashboard") }, { label: t("fridgeFaults") }]} />}
      <div className="segpills" role="group" aria-label={t("status")} style={{ marginBottom: 10 }}>
        {([["active", "activeFaults"], ["open", "is_open"], ["in_progress", "is_in_progress"], ["pending_close", "is_pending_close"], ["resolved", "is_resolved"], ["all", "all"]] as const).map(([k, l]) => (
          <button key={k} aria-pressed={status === k} onClick={() => set("status", k === "active" ? null : k)}>{t(l as TKey)}</button>
        ))}
      </div>
      {staff?.role !== "branch_manager" && (
        <FilterBar sources={["assets"]} testId="faults-filter" extra={<>
          {f.by && <button className="pill p-info" onClick={() => { const n = new URLSearchParams(sp); ["by", "rfrom", "rto", "who"].forEach((k) => n.delete(k)); setSp(n, { replace: true }); }} data-testid="clear-by">{t("resolvedBy")}: {sp.get("who") ?? "…"}{f.rfrom ? ` · ${f.rfrom} → ${f.rto ?? ""}` : ""} ×</button>}
          {f.type && <button className="pill p-info" onClick={() => set("type", null)} data-testid="clear-type"><TypeName code={f.type} /> ×</button>}
          {repeat && <button className="pill p-warn" onClick={() => set("repeat", null)} data-testid="clear-repeat">{t("repeatFaults")} ×</button>}
        </>} />
      )}
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={() => list.refetch()} /> : !rows.length ? <Empty text={t("noFaults")} /> : (
        <div className="rowlist" data-testid="fault-list">
          {rows.map((x) => (
            <Link key={x.id} to={`/faults/${x.id}`} className="rowitem">
              <span style={{ minWidth: 0, display: "grid", gap: 2 }}>
                <b><span className="num">{x.asset_label}</span> · {name.get(x.store_code) ?? x.store_code} <span className="code num">{x.store_code}</span></b>
                <span className="muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{x.description}</span>
                <span className="code">{x.fault_code} · {when(x.reported_at)} · {x.reporter_name}</span>
              </span>
              <FaultStatusPill s={x.status} />
            </Link>
          ))}
        </div>
      )}
      {list.data && list.data.length >= 500 && <p className="code">{nf(500)}+</p>}
    </Shell>
  );
}

/** One fault: details, photos, full log; technician/admin actions. */
export function FaultPage() {
  const { id } = useParams();
  const { t, lang } = useI18n();
  const { staff } = useAuth();
  const q = useFault(id);
  const stores = useStores();
  const when = useWhen();
  const [act, setAct] = useState<null | "note" | "in_progress" | "resolved" | "open" | "repair" | "approve" | "return" | "assign">(null);
  const settings = useSettings();
  const can = useCan(); const access = useMyAccess();
  const title = t("faultTitle");
  if (q.isLoading) return <Shell title={title}><Loading /></Shell>;
  if (q.error || !q.data) return <Shell title={title}><ErrorBox error={q.error ?? new Error("FAULT_NOT_FOUND")} /></Shell>;
  const { fault: f, events, photos, repairs } = q.data;
  const st = stores.data?.find((s) => s.store_code === f.store_code);
  // built-in roles, or the permissions the admin gave (Settings → Users & access); the database checks the unit's section and scope
  const worker = staff?.role === "admin" || staff?.role === "refrigeration_tech" || staff?.role === "ac_tech" || can("faults.update") || can("faults.repair");
  const repairer = staff?.role === "admin" || staff?.role === "refrigeration_tech" || staff?.role === "ac_tech" || can("faults.repair");
  const isAdmin = staff?.role === "admin";
  const isManager = staff?.role === "maintenance_manager";
  // a maintenance manager's built-in "close / reopen" follow the settings; only a role given on top opens them regardless
  const byRole = (p: string) => can(p) && (!isManager || access.data?.dynamic === true);
  const canAssign = isAdmin || isManager || can("faults.assign");
  const lastAssign = [...events].reverse().find((e) => e.kind === "assigned");
  // the server decides; these only choose which buttons to show (Settings → fault closing policy)
  const policy = String(settings.data?.fault_close_policy ?? "manager");
  const approver = f.status === "pending_close" && f.close_requested_by !== staff?.id
    && (isAdmin || (policy === "manager" && ((isManager && settings.data?.mm_can_approve_fault_close !== false) || byRole("faults.close"))));
  const canReopen = isAdmin || (isManager && settings.data?.mm_can_reopen_faults === true) || byRole("faults.reopen");

  return (
    <Shell title={`${title} ${f.asset_label}`}>
      <div className="grid" style={{ maxWidth: 760 }}>
        <section className="card glass" style={{ padding: 16, display: "grid", gap: 8 }} data-testid="fault-card">
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <h2 style={{ margin: 0 }} className="num">{f.asset_label}</h2><FaultStatusPill s={f.status} />
            <span className="code num" style={{ marginInlineStart: "auto" }}>{f.fault_code}</span>
          </div>
          <div className="muted">{st?.name ?? f.store_code} <span className="code num">{f.store_code}</span></div>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{f.description}</p>
          <PhotoStrip paths={photos} label={t("faultPhoto")} />
          <div className="code">{t("reportedBy")}: {f.reporter_name} · {when(f.reported_at)}</div>
          {f.status === "resolved" && <div className="banner ok" style={{ margin: 0 }}>{t("resolvedAt")}: {when(f.resolved_at)} — {f.resolution_notes}
            {f.approver_name && <span className="code"> · {t("approvedClose")}: {f.approver_name} ({when(f.approved_at)})</span>}</div>}
          {f.status === "pending_close" && <div className="banner info" style={{ margin: 0 }} data-testid="close-pending">{t("closePending")} — {f.resolution_notes}
            <span className="code"> · {when(f.close_requested_at)}</span></div>}
          {f.assigned_to && <div className="banner info" style={{ margin: 0 }} data-testid="assigned-to">
            {f.assigned_to === staff?.id ? t("ac_assignedYou") : `${t("ac_assignedTo")}: ${lastAssign?.note?.replace(/^تعيين: /, "").split(" — ")[0] ?? "—"}`}
            {f.assigned_at && <span className="code"> · {when(f.assigned_at)}</span>}</div>}
          <Link to={`/asset/${f.asset_id}`} className="btn" style={{ justifySelf: "start" }}><Icon name="timeline" size={16} />{t("unitHistory")}</Link>
        </section>

        {(worker || isManager || canAssign || approver || (f.status === "resolved" && canReopen)) && (
          <section className="card glass" style={{ padding: 14 }}>
            <div className="chips" data-testid="fault-actions">
              {worker && f.status === "open" && <button className="chip" onClick={() => setAct("in_progress")}>{t("startWork")}</button>}
              {canAssign && f.status !== "resolved" && <button className="chip" onClick={() => setAct("assign")} data-testid="assign-open"><Icon name="staff" size={16} /> {t(f.assigned_to ? "ac_reassign" : "ac_assign")}</button>}
              {repairer && (f.status === "open" || f.status === "in_progress") && <button className="chip" onClick={() => setAct("repair")}><Icon name="wrench" size={16} /> {t("addRepair")}</button>}
              {worker && (f.status === "open" || f.status === "in_progress") && <button className="chip" onClick={() => setAct("resolved")} data-testid="resolve">
                <Icon name="check" size={16} /> {t(policy === "direct" ? "markResolved" : "requestClose")}</button>}
              {approver && <button className="chip c-ok" onClick={() => setAct("approve")} data-testid="approve-close"><Icon name="check" size={16} /> {t("approveClose")}</button>}
              {approver && <button className="chip c-bad" onClick={() => setAct("return")} data-testid="return-close">{t("returnClose")}</button>}
              {f.status === "pending_close" && f.close_requested_by === staff?.id && worker && <button className="chip" onClick={() => setAct("in_progress")} data-testid="withdraw-close">{t("withdrawClose")}</button>}
              {f.status === "resolved" && canReopen && <button className="chip" onClick={() => setAct("open")}>{t("reopen")}</button>}
              {(worker || isManager) && <button className="chip" onClick={() => setAct("note")}>{t("addNote")}</button>}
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
                <PhotoStrip paths={r.photos} label={t("repairPhotos")} />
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
                {e.note && <div style={{ whiteSpace: "pre-wrap" }}>{e.note}</div>}
                <div className="code">{e.actor_name} · {t(`role_${e.actor_role}` as TKey)} · {when(e.at)}</div>
              </li>
            ))}
          </ol>
        </section>
      </div>
      {act === "repair" && <RepairDialog fault={f} onClose={() => setAct(null)} />}
      {act === "assign" && <AssignDialog fault={f} onClose={() => setAct(null)} />}
      {(act === "approve" || act === "return") && <CloseReviewDialog fault={f} decision={act} onClose={() => setAct(null)} />}
      {act && act !== "repair" && act !== "approve" && act !== "return" && act !== "assign" && <StatusDialog fault={f} to={act === "note" ? null : act} onClose={() => setAct(null)} />}
    </Shell>
  );
}

function StatusDialog({ fault, to, onClose }: { fault: AssetFault; to: FaultStatus | null; onClose: () => void }) {
  const { t } = useI18n();
  const { update } = useFaultMutations();
  const toast = useToast(); const err = useErrorToast();
  const [note, setNote] = useState("");
  const needs = to === null || to === "resolved" || to === "open";
  const settings = useSettings();
  const title = to === null ? t("addNote") : to === "resolved" ? t(settings.data?.fault_close_policy === "direct" ? "markResolved" : "requestClose")
    : to === "open" ? t("reopen") : fault.status === "pending_close" ? t("withdrawClose") : t("startWork");
  const save = async () => {
    if (needs && !note.trim()) return;
    try { await update.mutateAsync({ id: fault.id, status: to, note: note.trim() || null }); toast(t("saved"), "ok"); onClose(); } catch (e) { err(e); }
  };
  return (
    <Modal title={`${title} — ${fault.asset_label}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={update.isPending || (needs && !note.trim())} onClick={save} data-testid="status-save">{t("save")}</button></>}>
      <Field label={to === "resolved" ? t("resolutionDetails") : t("notes")} hint={needs ? t("required") : undefined}>
        <textarea className="input" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="status-note" />
      </Field>
    </Modal>
  );
}

function RepairDialog({ fault, onClose }: { fault: AssetFault; onClose: () => void }) {
  const { t, nf } = useI18n();
  const { repair } = useFaultMutations();
  const toast = useToast(); const err = useErrorToast();
  const [notes, setNotes] = useState(""); const [files, setFiles] = useState<File[]>([]); const [before, setBefore] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const cid = useRef(newId());
  const save = async () => {
    if (!notes.trim() || busy) return;
    let paths: string[] = []; let bpaths: string[] = [];
    try {
      setBusy(t("uploading"));
      bpaths = await uploadPhotos(fault.store_code, fault.asset_id, before, (d, n) => setBusy(`${t("uploading")} ${nf(d)}/${nf(n + files.length)}`));
      paths = await uploadPhotos(fault.store_code, fault.asset_id, files, (d, n) => setBusy(`${t("uploading")} ${nf(d + before.length)}/${nf(n + before.length)}`));
      setBusy(t("sending"));
      await repair.mutateAsync({ client_id: cid.current, fault_id: fault.id, asset_id: fault.asset_id, notes: notes.trim(), photos: paths, before_photos: bpaths });
      toast(t("saved"), "ok"); onClose();
    } catch (e) {
      // no answer: the server may have saved it — keep the id and the photos so a retry is recognised, not duplicated
      if (errorCode(e) !== "NETWORK") { await discardPhotos([...bpaths, ...paths]); cid.current = newId(); }
      err(e);
    } finally { setBusy(null); }
  };
  return (
    <Modal title={`${t("addRepair")} — ${fault.asset_label}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={!!busy || !notes.trim()} onClick={save} data-testid="repair-save">{busy ?? t("save")}</button></>}>
      <div style={{ display: "grid", gap: 10 }}>
        <Field label={t("repairDone")} hint={t("required")}>
          <textarea className="input" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("repairPh")} data-testid="repair-notes" />
        </Field>
        <PhotoPicker files={before} onChange={setBefore} min={0} label={t("beforePhotos")} testId="repair-before-photos" />
        <PhotoPicker files={files} onChange={setFiles} min={0} label={t("afterPhotos")} testId="repair-photos" />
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
      {who.isLoading ? <Loading /> : who.error ? <ErrorBox error={who.error} /> : (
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
