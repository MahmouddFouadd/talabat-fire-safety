import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { TypeName } from "../../components/TypeName";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loading, Modal, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { PhotoStrip } from "../../components/Photos";
import { useAuth } from "../../lib/auth";
import { useCan } from "../../lib/access";
import { useStores } from "../../lib/api";
import { useAssetTransfers, useTransferAsset } from "../../lib/transfers";
import { useAssetHistory } from "../../lib/maint";
import { useDeptInfo } from "../../lib/filters";
import { useI18n, type TKey } from "../../lib/i18n";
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
function MoveDialog({ assetId, from, onClose }: { assetId: string; from: string; onClose: () => void }) {
  const { t } = useI18n(); const stores = useStores(); const mv = useTransferAsset(); const toast = useToast(); const toastErr = useErrorToast();
  const [to, setTo] = useState(""); const [num, setNum] = useState(""); const [reason, setReason] = useState("");
  const ok = !!to && reason.trim().length >= 3 && (num === "" || Number(num) >= 1);
  const save = async () => {
    try { const r = await mv.mutateAsync({ asset_id: assetId, to_store: to, number: num ? Number(num) : null, reason: reason.trim() }); toast(`${t("mv_done")}: ${r.label} · ${r.store_code}`, "ok"); onClose(); }
    catch (e) { toastErr(e); }
  };
  return (
    <Modal title={t("mv_title")} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>{t("cancel")}</button>
      <button className="btn pri" disabled={!ok || mv.isPending} onClick={save} data-testid="move-save">{t("mv_move")}</button></>}>
      <p className="code" style={{ marginTop: 0 }}>{t("mv_keeps")}</p>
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

/** Permanent record of one unit: every fault, every repair / maintenance, with analytics. */
export default function AssetHistory() {
  const { id } = useParams();
  const { t, nf, lang } = useI18n();
  const { staff } = useAuth(); const dinfo = useDeptInfo(); const can = useCan();
  const h = useAssetHistory(id); const moves = useAssetTransfers(id);
  const [moving, setMoving] = useState(false);
  const checks = useChecklistAudits({ asset: id ?? null });
  const when = useWhen();
  const title = t("unitHistory");
  if (h.isLoading) return <Shell title={title}><Loading /></Shell>;
  if (h.error || !h.data) return <Shell title={title}><ErrorBox error={h.error ?? new Error("ASSET_NOT_FOUND")} onRetry={() => h.refetch()} /></Shell>;
  const { asset: a, store, stats: s, faults, maintenance, technicians, audits, due } = h.data;
  // the admin, or the built-in technician of the unit's department (Settings → Departments)
  const canService = a.active && (staff?.role === "admin" || (!!staff?.role && dinfo.by(a.category)?.builtin_role === staff.role));
  const check = dinfo.check(a.category);
  const num = (v: number | null, suffix: string) => (v === null || v === undefined ? "—" : `${nf(Number(v))} ${suffix}`);
  const repairsOf = (fid: string) => maintenance.filter((m) => m.fault_id === fid);

  return (
    <Shell title={`${a.label} · ${store?.name ?? a.store_code}`}
      actions={<>
        {staff?.role === "branch_manager" && a.active && <Link className="btn pri" to={`/faults/new?asset=${a.id}`}><Icon name="bell" size={16} />{t("reportFault")}</Link>}
        {canService && <Link className="btn" to={`/audits/new?asset=${a.id}`} data-testid="start-audit"><Icon name="inspections" size={16} />{t("startAudit")}</Link>}
        {canService && check !== "none" && <Link className="btn pri" to={`/service/${a.id}`} data-testid="do-service"><Icon name="wrench" size={16} />{t(check === "periodic" ? "doPeriodic" : "doAudit")}</Link>}
        {canService && check === "both" && <Link className="btn" to={`/service/${a.id}?mode=periodic`} data-testid="do-periodic"><Icon name="wrench" size={16} />{t("doPeriodic")}</Link>}
        {/* the server decides (equipment.edit where the unit is and where it goes); the button only shows to who may try */}
        {moves.data?.available && a.active && can("equipment.edit") && <button className="btn" onClick={() => setMoving(true)} data-testid="move-unit"><Icon name="stores" size={16} />{t("mv_move")}</button>}
      </>}>
      {moving && <MoveDialog assetId={a.id} from={a.store_code} onClose={() => setMoving(false)} />}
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
              {due.due_date && <span className="code num">{t("nextDue")}: {due.due_date}{due.days_overdue ? ` (${nf(due.days_overdue)} ${t("daysLate")})` : ""}</span>}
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
                <Link key={c.id} to={`/audits/${c.id}`} className="rowitem">
                  <span style={{ minWidth: 0 }}><b>{lang === "ar" ? c.template_name_ar : c.template_name_en}</b><br />
                    <span className="code">{c.audit_code} · {c.performer_name} · {when(c.submitted_at ?? c.updated_at)}</span></span>
                  <span style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}><AuditResultPill r={c.result} /><AuditStatusPill s={c.status} /></span>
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
