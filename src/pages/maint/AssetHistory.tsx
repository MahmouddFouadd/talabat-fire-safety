import { useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { TypeName } from "../../components/TypeName";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loaded, Loading, Modal, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { PhotoStrip, RepairPhotos } from "../../components/Photos";
import { useAuth } from "../../lib/auth";
import { notDenied, useCan } from "../../lib/access";
import { useStores } from "../../lib/api";
import { useAssetTransfers, useTransferAsset } from "../../lib/transfers";
import { useAssetHistory } from "../../lib/maint";
import { isMissing, useAssetOverview, useAssetTimeline, type Overview, type TimelineEntry, type TimelineFilter } from "../../lib/history";
import { useDeptInfo } from "../../lib/filters";
import { useI18n, type TKey } from "../../lib/i18n";
import { useServerText } from "../../lib/useServerText";
import { FaultStatusPill, useWhen } from "./Faults";
import type { DueStatus } from "../../lib/types";
import { useChecklistAudits } from "../../lib/audits";
import { AuditResultPill, AuditStatusPill } from "../audits/Audits";

const DUE_PILL: Record<DueStatus, string> = { ok: "p-ok", due: "p-warn", overdue: "p-bad", no_plan: "p-none", unapproved: "p-info" };
export function DuePill({ s }: { s: DueStatus }) {
  const { t } = useI18n();
  return <span className={`pill ${DUE_PILL[s]}`} data-due={s}>{t(`due_${s}` as TKey)}</span>;
}

/** Move a unit to another branch: same id (QR keeps working), whole history kept; reason required. */
function MoveDialog({ assetId, from, onClose, onMoved }: { assetId: string; from: string; onClose: () => void; onMoved: () => void }) {
  const { t } = useI18n(); const stores = useStores(); const mv = useTransferAsset(); const toast = useToast(); const toastErr = useErrorToast();
  const [to, setTo] = useState(""); const [num, setNum] = useState(""); const [reason, setReason] = useState("");
  const ok = !!to && reason.trim().length >= 3 && (num === "" || Number(num) >= 1);
  const save = async () => {
    try { const r = await mv.mutateAsync({ asset_id: assetId, to_store: to, number: num ? Number(num) : null, reason: reason.trim() }); toast(`${t("mv_done")}: ${r.label} · ${r.store_code}`, "ok"); onMoved(); onClose(); }
    catch (e) { toastErr(e); }
  };
  return (
    <Modal title={t("mv_title")} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>{t("cancel")}</button>
      <button className="btn pri" disabled={!ok || mv.isPending} onClick={save} data-testid="move-save">{t("mv_move")}</button></>}>
      <p className="code" style={{ marginTop: 0 }}>{t("mv_keeps")} {t("mnt_reprintHint")}</p>
      <Field label={t("mv_to")}>
        <select className="input" value={to} onChange={(e) => setTo(e.target.value)} data-testid="move-to">
          <option value="">{t("chooseBranch")}</option>
          {stores.data?.filter((s) => s.active && s.store_code !== from).map((s) => <option key={s.store_code} value={s.store_code}>{s.name} · {s.store_code}</option>)}
        </select>
      </Field>
      <Field label={t("mv_number")} hint={t("mv_numberHint")}><input className="input num" inputMode="numeric" value={num} onChange={(e) => setNum(e.target.value.replace(/[^0-9]/g, ""))} data-testid="move-number" /></Field>
      <Field label={t("mv_reason")}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="move-reason" /></Field>
    </Modal>
  );
}

/** After a move: the printed branch code / number may be old. The link shows to who may print labels. */
function ReprintNote({ store }: { store: string }) {
  const { t } = useI18n(); const can = useCan();
  return (
    <div className="banner warn" role="status" data-testid="reprint-note"><span>{t("mnt_reprint")}</span>
      {can("labels.print") && <Link className="btn" to={`/admin/labels?store=${encodeURIComponent(store)}`}><Icon name="qr" size={16} />{t("mnt_printLabel")}</Link>}</div>
  );
}

/** Permanent record of one unit as one block (before migration 38): every fault, every repair / maintenance, with analytics. */
function LegacyAssetHistory() {
  const { id } = useParams();
  const { t, nf, lang, df } = useI18n();
  const { staff } = useAuth(); const dinfo = useDeptInfo(); const can = useCan();
  const h = useAssetHistory(id); const moves = useAssetTransfers(id);
  const [moving, setMoving] = useState(false); const [moved, setMoved] = useState(false);
  const checks = useChecklistAudits({ asset: id ?? null });
  const when = useWhen();
  const title = t("unitHistory");
  if (!h.data) return <Shell title={title}><Loaded of={[h]}>{() => null}</Loaded></Shell>;
  const { asset: a, store, stats: s, faults, maintenance, technicians, audits, due } = h.data;
  // the admin, or the built-in technician of the unit's department (Settings → Departments)
  const mine = staff?.role === "admin" || (!!staff?.role && dinfo.by(a.category)?.builtin_role === staff.role);
  // a role the admin built works through its permissions; the server checks the unit is in its scope
  const canAuditUnit = a.active && (mine ? notDenied(staff?.role, can, "audits.perform") : staff?.role === "custom" && can("audits.perform"));
  const canService = a.active && (mine ? notDenied(staff?.role, can, "maintenance.perform") : staff?.role === "custom" && can("maintenance.perform"));
  const check = dinfo.check(a.category);
  const num = (v: number | null, suffix: string) => (v === null || v === undefined ? "—" : `${nf(Number(v))} ${suffix}`);
  const repairsOf = (fid: string) => maintenance.filter((m) => m.fault_id === fid);

  return (
    <Shell title={`${a.label} · ${store?.name ?? a.store_code}`}
      actions={<>
        {staff?.role !== "admin" && can("faults.report") && a.active && <Link className="btn pri" to={`/faults/new?store=${encodeURIComponent(a.store_code)}&asset=${a.id}`} data-testid="report-unit"><Icon name="bell" size={16} />{t("reportFault")}</Link>}
        {canAuditUnit && <Link className="btn" to={`/audits/new?asset=${a.id}`} data-testid="start-audit"><Icon name="inspections" size={16} />{t("startAudit")}</Link>}
        {(check === "periodic" ? canService : check !== "none" && canAuditUnit) && <Link className="btn pri" to={`/service/${a.id}`} data-testid="do-service"><Icon name="wrench" size={16} />{t(check === "periodic" ? "doPeriodic" : "mnt_weekly")}</Link>}
        {canService && check === "both" && <Link className="btn" to={`/service/${a.id}?mode=periodic`} data-testid="do-periodic"><Icon name="wrench" size={16} />{t("doPeriodic")}</Link>}
        {/* the server decides (equipment.edit where the unit is and where it goes); the button only shows to who may try */}
        {moves.data?.available && can("equipment.edit") && <button className="btn" onClick={() => setMoving(true)} data-testid="move-unit"><Icon name="stores" size={16} />{t("mv_move")}</button>}
      </>}>
      {moving && <MoveDialog assetId={a.id} from={a.store_code} onClose={() => setMoving(false)} onMoved={() => setMoved(true)} />}
      {moved && <ReprintNote store={a.store_code} />}
      <div className="grid" style={{ maxWidth: 900 }}>
        <section className="card glass" style={{ padding: 16, display: "grid", gap: 6 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Icon name={dinfo.icon(a.category)} /><h2 style={{ margin: 0 }} className="num">{a.label}</h2>
            <span className="muted"><TypeName code={a.type_code} /></span>
            {!a.active && <span className="pill p-none">{t("inactive")}</span>}
          </div>
          <div className="muted">{store?.name} <span className="code num">{a.store_code}</span>{store?.zone_code && <> · {lang === "ar" ? store.zone_ar : store.zone_en} <span className="code">{store.zone_code}</span></>}</div>
          <div className="code">{a.category === "refrigeration" ? t("refrigerationTechs") : a.category === "ac" ? t("acTechs") : `${t("zoneTechsOf")} ${dinfo.name(a.category, lang)}`}: {technicians.length ? technicians.join("، ") : t("noTechs")}</div>
          {due && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }} data-testid="history-due">
              <DuePill s={due.status} />
              <span className="code">{t("lastService")}: {when(due.last_service)}</span>
              {due.due_date && <span className="code num">{t("nextDue")}: {df(due.due_date)}{due.days_overdue ? ` (${nf(due.days_overdue)} ${t("daysLate")})` : ""}</span>}
            </div>
          )}
        </section>

        <section className="stats" data-testid="history-stats">
          <div className="stat"><b className="num">{nf(s.faults)}</b><span>{t("hTotalFaults")}</span></div>
          <div className="stat"><b className="num" style={{ color: s.open ? "var(--alarm)" : undefined }}>{nf(s.open)}</b><span>{t("hOpen")}</span></div>
          <div className="stat"><b className="num">{nf(s.resolved)}</b><span>{t("hResolved")}</span></div>
          <div className="stat"><b className="num" style={{ color: s.repeats_30d ? "var(--caution-t)" : undefined }}>{nf(s.repeats_30d)}</b><span>{t("hRepeats")}</span></div>
          <div className="stat"><b className="num">{num(s.avg_days_between, t("days"))}</b><span>{t("hAvgBetween")}</span></div>
          <div className="stat"><b className="num">{num(s.avg_resolution_hours, t("hours"))}</b><span>{t("hAvgResolution")}</span></div>
          <div className="stat"><b className="num">{nf(s.repairs)}</b><span>{t("hRepairs")}</span></div>
          <div className="stat"><b className="num" style={{ fontSize: 14 }}>{when(s.last_fault_at)}</b><span>{t("hLastFault")}</span></div>
        </section>

        <section className="card glass" style={{ padding: 16 }}>
          <h3 style={{ marginTop: 0 }}>{t("faultHistory")}</h3>
          {faults.length === 0 ? <Empty text={t("noFaults")} /> : (
            <ol className="tl" data-testid="history-faults">
              {faults.map((f) => (
                <li key={f.id} className={`t-${f.status}`}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <Link to={`/faults/${f.id}`}><b className="num">{f.code}</b></Link><FaultStatusPill s={f.status} />
                    <span className="code">{when(f.reported_at)}</span>
                  </div>
                  <div style={{ whiteSpace: "pre-wrap" }}>{f.description}</div>
                  <div className="code">{t("reportedBy")}: {f.reporter}{f.store_code !== a.store_code ? ` · ${f.store_code}` : ""}</div>
                  <PhotoStrip paths={f.photos} label={t("faultPhoto")} />
                  {repairsOf(f.id).map((m) => (
                    <div key={m.id} className="banner info" style={{ margin: "6px 0 0", display: "block" }}>
                      <b><Icon name="wrench" size={14} /> {t("repairBy")} {m.by}</b> · <span className="code">{when(m.at)}</span>
                      <div style={{ whiteSpace: "pre-wrap" }}>{m.notes}</div>
                      <PhotoStrip paths={m.photos} label={t("repairPhotos")} />
                    </div>
                  ))}
                  {f.status === "resolved" && <div className="code">{t("resolvedAt")}: {when(f.resolved_at)} — {f.resolution_notes}</div>}
                </li>
              ))}
            </ol>
          )}
        </section>

        {(check === "weekly_audit" || check === "both" || audits.length > 0) && (
          <section className="card glass" style={{ padding: 16 }}>
            <h3 style={{ marginTop: 0 }}>{t("audits")}</h3>
            {audits.length === 0 ? <Empty /> : (
              <ol className="tl" data-testid="history-audits">
                {audits.map((x) => (
                  <li key={x.id} className={x.condition === "ok" ? "t-resolved" : "t-open"}>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <span className={`pill ${x.condition === "ok" ? "p-ok" : "p-bad"}`}>{t(x.condition === "ok" ? "condOk" : "condProblem")}</span>
                      <span className="code">{when(x.at)} · {x.by}</span>
                    </div>
                    {x.notes && <div style={{ whiteSpace: "pre-wrap" }}>{x.notes}</div>}
                    <div className="num">{t("auditTemp")}: <b>{x.temp}</b> · {t("auditDigital")}: <b>{x.digital}</b></div>
                    <PhotoStrip paths={[...(x.photos.temp ?? []), ...(x.photos.digital ?? [])]} label={`${t("auditTemp")} / ${t("auditDigital")}`} />
                    <div style={{ whiteSpace: "pre-wrap" }}>{t("auditCleaning")}: {x.cleaning}</div>
                    <PhotoStrip paths={x.photos.cleaning ?? []} label={t("cleaningPhotos")} />
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        <section className="card glass" style={{ padding: 16 }}>
          <h3 style={{ marginTop: 0 }}>{t("auditsOfUnit")}</h3>
          {checks.isLoading ? <Loading /> : checks.error ? <ErrorBox error={checks.error} onRetry={() => checks.refetch()} /> : !checks.data?.length ? <Empty text={t("noAudits")} /> : (
            <div className="rowlist" data-testid="history-checklists">
              {checks.data.map((c) => (
                <Link key={c.id} to={`/audits/${c.id}`} className="rowitem one">
                  <span className="rowhead"><b>{lang === "ar" ? c.template_name_ar : c.template_name_en}</b><span className="pills"><AuditResultPill r={c.result} /><AuditStatusPill s={c.status} /></span></span>
                  <span className="code">{c.audit_code} · {c.performer_name} · {when(c.submitted_at ?? c.updated_at)}</span>
                </Link>
              ))}
            </div>
          )}
        </section>

        {maintenance.some((m) => !m.fault_id) && (
          <section className="card glass" style={{ padding: 16 }}>
            <h3 style={{ marginTop: 0 }}>{t("maintHistory")}</h3>
            <ol className="tl" data-testid="history-maint">
              {maintenance.filter((m) => !m.fault_id).map((m) => (
                <li key={m.id} className="t-resolved">
                  <b>{t(m.kind === "periodic" ? "periodicMaint" : "addRepair")}</b> · <span className="code">{when(m.at)} · {m.by}</span>
                  {m.notes && <div style={{ whiteSpace: "pre-wrap" }}>{m.notes}</div>}
                  <PhotoStrip paths={m.photos} label={t("repairPhotos")} />
                </li>
              ))}
            </ol>
          </section>
        )}
        {moves.data?.available && (
          <section className="card glass" style={{ padding: 16 }} data-testid="move-history">
            <h3 style={{ marginTop: 0 }}>{t("mv_history")}</h3>
            {moves.data.list.length === 0 ? <p className="muted" style={{ margin: 0 }}>{t("mv_none")}</p> : (
              <ol className="tl">
                {moves.data.list.map((m) => (
                  <li key={m.id} data-testid="move-row">
                    <b className="num">{m.from_store} → {m.to_store}</b> <span className="code num">#{m.from_number} → #{m.to_number}</span> · <span className="code">{when(m.moved_at)}</span>
                    <div style={{ whiteSpace: "pre-wrap" }}>{m.reason}</div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </div>
    </Shell>
  );
}

const FILTERS: { f: TimelineFilter; key: TKey; count?: (o: Overview) => number }[] = [
  { f: "all", key: "h_all" }, { f: "faults", key: "h_faults", count: (o) => o.counts.fault }, { f: "open", key: "h_open", count: (o) => o.stats.open },
  { f: "resolved", key: "h_resolved", count: (o) => o.stats.resolved }, { f: "recurring", key: "h_recurring", count: (o) => o.stats.repeats_30d },
  { f: "maintenance", key: "h_maint", count: (o) => o.counts.maintenance }, { f: "audits", key: "h_audits", count: (o) => o.counts.audit + o.counts.checklist },
  { f: "moves", key: "h_moves", count: (o) => o.counts.transfer },
];
const EMPTY: Partial<Record<TimelineFilter, TKey>> = { all: "h_emptyAll", faults: "noFaults", open: "h_emptyOpen", recurring: "h_emptyRecurring" };

/** One record of the timeline. Faults open their own page (every comment, photo and repair, and the actions there). */
function Entry({ e, unitStore }: { e: TimelineEntry; unitStore: string }) {
  const { t, lang, nf } = useI18n(); const when = useWhen(); const txt = useServerText();
  const branch = (code: string) => code !== unitStore ? <span className="code num"> · {t("h_atBranch")} {code}</span> : null;
  const row = (label: TKey, v: ReactNode) => v ? <div className="code"><span className="muted">{t(label)}:</span> {v}</div> : null;
  if (e.kind === "fault") {
    const f = e.data;
    return (
      <li className={`t-${f.status}`} data-testid="tl-fault" data-kind="fault" data-recurring={f.recurring || undefined}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <Link to={`/faults/${f.id}`} data-testid="tl-open-fault"><b className="num">{f.code}</b></Link><FaultStatusPill s={f.status} />
          {f.recurring && <span className="pill p-warn" title={f.gap_days !== null ? `${t("h_gap")} ${nf(f.gap_days)} ${t("days")}` : undefined}>{t("h_recurringTag")}</span>}
          <span className="code">{when(f.reported_at)}</span>{branch(f.store_code)}
        </div>
        <div style={{ whiteSpace: "pre-wrap" }}>{txt.event(f.description)}</div>
        {row("reportedBy", f.reporter)}
        {row("h_assigned", f.assigned_to && <>{f.assigned_to}{f.assigned_at ? ` · ${when(f.assigned_at)}` : ""}</>)}
        {row("h_assignedBy", f.assigned_by)}
        {row("h_closeReq", f.close_requested_at && when(f.close_requested_at))}
        {row("h_approver", f.approver && <>{f.approver}{f.approved_at ? ` · ${when(f.approved_at)}` : ""}</>)}
        <PhotoStrip paths={f.photos} label={t("faultPhoto")} />
        {f.events.some((ev) => ev.note) && (
          <details>
            <summary className="code">{t("h_events")} ({nf(f.events.length)})</summary>
            <ol className="tl">
              {f.events.map((ev, i) => (
                <li key={i}><span className="code">{when(ev.at)} · {ev.actor} · {t(`h_ev_${ev.kind}` as TKey) || ev.kind}</span>
                  {ev.to && <> <FaultStatusPill s={ev.to} /></>}{ev.note && <div style={{ whiteSpace: "pre-wrap" }}>{txt.event(ev.note)}</div>}</li>
              ))}
            </ol>
          </details>
        )}
        {f.repairs.map((m) => (
          <div key={m.id} className="banner info" style={{ margin: "6px 0 0", display: "block" }}>
            <b><Icon name="wrench" size={14} /> {t("repairBy")} {m.by}</b> · <span className="code">{when(m.at)}</span>
            <div style={{ whiteSpace: "pre-wrap" }}>{m.notes}</div>
            <RepairPhotos photos={m.photos} before={m.before} />
          </div>
        ))}
        {f.status === "resolved" && <div className="code">{t("resolvedAt")}: {when(f.resolved_at)}{f.resolved_by ? ` · ${f.resolved_by}` : ""} — {f.resolution_notes}</div>}
        <Link className="btn" style={{ marginTop: 6 }} to={`/faults/${f.id}`}><Icon name="report" size={14} />{t("h_open_fault")}</Link>
      </li>
    );
  }
  if (e.kind === "maintenance") {
    const m = e.data;
    return (
      <li className="t-resolved" data-kind="maintenance">
        <b>{t(m.kind === "periodic" ? "periodicMaint" : "addRepair")}</b> · <span className="code">{when(m.at)} · {m.by}</span>{branch(m.store_code)}
        {m.notes && <div style={{ whiteSpace: "pre-wrap" }}>{m.notes}</div>}
        <RepairPhotos photos={m.photos} before={m.before} />
      </li>
    );
  }
  if (e.kind === "audit") {
    const x = e.data;
    return (
      <li className={x.condition === "ok" ? "t-resolved" : "t-open"} data-kind="audit">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <b>{t("mnt_weekly")}</b><span className={`pill ${x.condition === "ok" ? "p-ok" : "p-bad"}`}>{t(x.condition === "ok" ? "condOk" : "condProblem")}</span>
          <span className="code">{when(x.at)} · {x.by}</span>{branch(x.store_code)}
        </div>
        {x.notes && <div style={{ whiteSpace: "pre-wrap" }}>{x.notes}</div>}
        <div className="num">{t("auditTemp")}: <b>{x.temp}</b> · {t("auditDigital")}: <b>{x.digital}</b></div>
        <PhotoStrip paths={[...(x.photos.temp ?? []), ...(x.photos.digital ?? [])]} label={`${t("auditTemp")} / ${t("auditDigital")}`} />
        <div style={{ whiteSpace: "pre-wrap" }}>{t("auditCleaning")}: {x.cleaning}</div>
        <PhotoStrip paths={x.photos.cleaning ?? []} label={t("cleaningPhotos")} />
      </li>
    );
  }
  if (e.kind === "checklist") {
    const c = e.data;
    return (
      <li className={c.result === "fault" ? "t-open" : "t-resolved"} data-kind="checklist">
        <Link to={`/audits/${c.id}`} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <b>{t("h_checklist")}: {lang === "ar" ? c.template_ar : c.template_en}</b>
          <AuditResultPill r={c.result as never} /><AuditStatusPill s={c.status as never} />
        </Link>
        <span className="code">{c.code} · {when(c.at)} · {c.by}</span>{branch(c.store_code)}
        {row("h_reviewer", c.reviewer && <>{c.reviewer}{c.reviewed_at ? ` · ${when(c.reviewed_at)}` : ""}</>)}
      </li>
    );
  }
  const m = e.data;
  return (
    <li data-kind="transfer" data-testid="move-row">
      <b>{t("h_move")}</b> · <b className="num">{m.from_store} → {m.to_store}</b> <span className="code num">#{m.from_number} → #{m.to_number}</span> · <span className="code">{when(m.at)}{m.by ? ` · ${m.by}` : ""}</span>
      <div style={{ whiteSpace: "pre-wrap" }}>{m.reason}</div>
    </li>
  );
}

/** Complete record of one unit (migration 38): header and figures, then every record newest first, a page at a time. */
export default function AssetHistory() {
  const { id } = useParams();
  const o = useAssetOverview(id);
  if (o.error && isMissing(o.error)) return <LegacyAssetHistory />;
  return <UnitHistory id={id!} o={o} />;
}

function UnitHistory({ id, o }: { id: string; o: ReturnType<typeof useAssetOverview> }) {
  const { t, nf, lang, df } = useI18n();
  const { staff } = useAuth(); const dinfo = useDeptInfo(); const can = useCan();
  const moves = useAssetTransfers(id);
  const [moving, setMoving] = useState(false); const [moved, setMoved] = useState(false);
  // the chosen timeline filter lives in the URL (?f=), so a reload or "back" from a fault keeps it
  const [sp, setSp] = useSearchParams();
  const f = (FILTERS.some((x) => x.f === sp.get("f")) ? sp.get("f") : "all") as TimelineFilter;
  const setF = (v: TimelineFilter) => { const n = new URLSearchParams(sp); if (v === "all") n.delete("f"); else n.set("f", v); setSp(n, { replace: true }); };
  const tl = useAssetTimeline(id, f, !!o.data);
  const when = useWhen();
  const title = t("unitHistory");
  if (!o.data) return <Shell title={title}><Loaded of={[o]}>{() => null}</Loaded></Shell>;
  const { asset: a, store, stats: s, technicians, due } = o.data;
  const mine = staff?.role === "admin" || (!!staff?.role && dinfo.by(a.category)?.builtin_role === staff.role);
  // a role the admin built works through its permissions; the server checks the unit is in its scope
  const canAuditUnit = a.active && (mine ? notDenied(staff?.role, can, "audits.perform") : staff?.role === "custom" && can("audits.perform"));
  const canService = a.active && (mine ? notDenied(staff?.role, can, "maintenance.perform") : staff?.role === "custom" && can("maintenance.perform"));
  const check = dinfo.check(a.category);
  const num = (v: number | null, suffix: string) => (v === null || v === undefined ? "—" : `${nf(Number(v))} ${suffix}`);
  const entries = tl.data?.pages.flatMap((p) => p.entries) ?? [];
  const typeName = o.data.type ? (lang === "ar" ? o.data.type.name_ar : o.data.type.name_en) : a.type_code;

  return (
    <Shell title={`${a.label} · ${store?.name ?? a.store_code}`}
      actions={<>
        {staff?.role !== "admin" && can("faults.report") && a.active && <Link className="btn pri" to={`/faults/new?store=${encodeURIComponent(a.store_code)}&asset=${a.id}`} data-testid="report-unit"><Icon name="bell" size={16} />{t("reportFault")}</Link>}
        {canAuditUnit && <Link className="btn" to={`/audits/new?asset=${a.id}`} data-testid="start-audit"><Icon name="inspections" size={16} />{t("startAudit")}</Link>}
        {(check === "periodic" ? canService : check !== "none" && canAuditUnit) && <Link className="btn pri" to={`/service/${a.id}`} data-testid="do-service"><Icon name="wrench" size={16} />{t(check === "periodic" ? "doPeriodic" : "mnt_weekly")}</Link>}
        {canService && check === "both" && <Link className="btn" to={`/service/${a.id}?mode=periodic`} data-testid="do-periodic"><Icon name="wrench" size={16} />{t("doPeriodic")}</Link>}
        {moves.data?.available && can("equipment.edit") && <button className="btn" onClick={() => setMoving(true)} data-testid="move-unit"><Icon name="stores" size={16} />{t("mv_move")}</button>}
      </>}>
      {moving && <MoveDialog assetId={a.id} from={a.store_code} onClose={() => setMoving(false)} onMoved={() => setMoved(true)} />}
      {moved && <ReprintNote store={a.store_code} />}
      <div className="grid" style={{ maxWidth: 900 }}>
        <section className="card glass" style={{ padding: 16, display: "grid", gap: 6 }} data-testid="history-head">
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Icon name={dinfo.icon(a.category)} /><h2 style={{ margin: 0 }} className="num">{a.label}</h2>
            {a.name && <span>{a.name}</span>}
            <span className="muted">{typeName}</span>
            {!a.active && <span className="pill p-none">{t("inactive")}</span>}
          </div>
          <div className="muted">{store?.name} <span className="code num">{a.store_code}</span>{store?.zone_code && <> · {lang === "ar" ? store.zone_ar : store.zone_en} <span className="code">{store.zone_code}</span></>}</div>
          {a.serial_no && <div className="code num">{t("es_serial")}: {a.serial_no}</div>}
          <div className="code">{a.category === "refrigeration" ? t("refrigerationTechs") : a.category === "ac" ? t("acTechs") : `${t("zoneTechsOf")} ${dinfo.name(a.category, lang)}`}: {technicians.length ? technicians.join("، ") : t("noTechs")}</div>
          {due && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }} data-testid="history-due">
              <DuePill s={due.status} />
              <span className="code">{t("lastService")}: {when(due.last_service)}</span>
              {due.due_date && <span className="code num">{t("nextDue")}: {df(due.due_date)}{due.days_overdue ? ` (${nf(due.days_overdue)} ${t("daysLate")})` : ""}</span>}
            </div>
          )}
        </section>

        <section className="stats" data-testid="history-stats">
          <div className="stat"><b className="num">{nf(s.faults)}</b><span>{t("hTotalFaults")}</span></div>
          <div className="stat"><b className="num" style={{ color: s.open ? "var(--alarm)" : undefined }}>{nf(s.open)}</b><span>{t("hOpen")}</span></div>
          <div className="stat"><b className="num">{nf(s.resolved)}</b><span>{t("hResolved")}</span></div>
          <div className="stat"><b className="num" style={{ color: s.repeats_30d ? "var(--caution-t)" : undefined }}>{nf(s.repeats_30d)}</b><span>{t("hRepeats")}</span></div>
          <div className="stat"><b className="num">{num(s.avg_days_between, t("days"))}</b><span>{t("hAvgBetween")}</span></div>
          <div className="stat"><b className="num">{num(s.avg_resolution_hours, t("hours"))}</b><span>{t("hAvgResolution")}</span></div>
          <div className="stat"><b className="num">{nf(s.repairs)}</b><span>{t("hRepairs")}</span></div>
          <div className="stat"><b className="num" style={{ fontSize: 14 }}>{when(s.last_fault_at)}</b><span>{t("hLastFault")}</span></div>
        </section>

        <section className="card glass" style={{ padding: 16, display: "grid", gap: 10 }} data-testid="history-timeline">
          <h3 style={{ margin: 0 }}>{t("h_timeline")}</h3>
          <div className="chips small" role="group" aria-label={t("h_timeline")}>
            {FILTERS.map((x) => (
              <button key={x.f} type="button" className={`chip${x.f === "open" ? " c-bad" : x.f === "recurring" ? " c-warn" : ""}`}
                aria-pressed={f === x.f} onClick={() => setF(x.f)} data-testid={`tl-filter-${x.f}`}>
                {t(x.key)}{x.count ? ` (${nf(x.count(o.data!))})` : ""}
              </button>
            ))}
          </div>
          {!tl.data ? <Loaded of={[tl]}>{() => null}</Loaded>
            : entries.length === 0 ? <Empty text={t(EMPTY[f] ?? "h_emptyFilter")} />
            : (
              <>
                <ol className="tl" data-testid="history-entries">
                  {entries.map((e) => <Entry key={`${e.kind}-${e.rid}`} e={e} unitStore={a.store_code} />)}
                </ol>
                {tl.hasNextPage
                  ? <button className="btn" style={{ justifySelf: "center" }} disabled={tl.isFetchingNextPage} onClick={() => tl.fetchNextPage()} data-testid="tl-more">{tl.isFetchingNextPage ? t("loading") : t("h_more")}</button>
                  : f === "all" && <p className="code muted" style={{ textAlign: "center", margin: 0 }}>{t("h_end")}</p>}
              </>
            )}
        </section>
      </div>
    </Shell>
  );
}
